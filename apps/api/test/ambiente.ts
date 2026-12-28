// Ambiente de teste de ponta a ponta: banco PGlite em memória, API compilada (dist/main.js)
// e DJEN e DataJud falsos, cada um em porta livre. Mesma forma como o app de desktop roda a API.
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer, connect } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assinarV4 } from '../src/s3.js';

const raizApi = join(dirname(fileURLToPath(import.meta.url)), '..');
const raizDb = join(raizApi, '..', '..', 'db');

// Par de chaves só de teste para a ativação offline (Ed25519). A API recebe a pública, como uma
// instalação de verdade; os testes emitem com a privada, como faria quem vende o SciAdv.
export const LICENCA_TESTE = {
  publica: 'MCowBQYDK2VwAyEAaSfeaVCCRGPH5iR+eGkE2P5h5C3bz8TGerOhU9qfCkU=',
  privada: 'MC4CAQAwBQYDK2VwBCIEIJ1dbChQS/9KNMSfLDDYl6xckOgkd8mFCOwTdThb/hnU',
};

export const DEMO = {
  escritorio: '5c1ad000-0000-4000-8000-000000000001',
  helena: '5c1ad000-0000-4000-8000-0000000000a1',
  rafael: '5c1ad000-0000-4000-8000-0000000000a2',
  luisa: '5c1ad000-0000-4000-8000-0000000000a3',
  pedro: '5c1ad000-0000-4000-8000-0000000000a4',
  procMarcos: '5c1ad000-0000-4000-8000-00000000f002',
  procHorizonte: '5c1ad000-0000-4000-8000-00000000f001',
  procAnaClara: '5c1ad000-0000-4000-8000-00000000f003',
  procCumprimento: '5c1ad000-0000-4000-8000-00000000f004',
};

// Portas dos testes (backlog 212): os arquivos rodam em paralelo, cada um num processo. Pedir ao
// sistema "qualquer porta livre" deixa dois processos escolherem a mesma entre o teste e o uso. Cada
// processo usa então uma faixa só dele, abaixo das portas que o sistema dá para conexões de saída.
const FAIXA = 400;
// VITEST_POOL_ID é único entre os processos de teste que rodam ao mesmo tempo (1, 2, 3...).
const idProcesso = process.env.VITEST_POOL_ID ? Number(process.env.VITEST_POOL_ID) : process.pid;
const inicioFaixa = 10_000 + (idProcesso % 40) * FAIXA;
let proximaPorta = 0;

function portaDisponivel(porta: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createNetServer();
    s.once('error', () => resolve(false));
    s.listen(porta, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

async function portaLivre(): Promise<number> {
  for (let t = 0; t < FAIXA; t++) {
    const porta = inicioFaixa + (proximaPorta++ % FAIXA);
    if (await portaDisponivel(porta)) return porta;
  }
  throw new Error('Nenhuma porta livre na faixa deste processo de teste');
}

async function esperar(cond: () => Promise<boolean>, limiteMs: number, oQue: string) {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim) {
    if (await cond().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`tempo esgotado esperando ${oQue}`);
}

const portaAberta = (porta: number) => new Promise<boolean>((resolve) => {
  const s = connect(porta, '127.0.0.1');
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => { s.destroy(); resolve(false); });
});

export interface ItemDjenFalso { id: number; numero_processo: string; texto: string; data_disponibilizacao: string; link?: string; ativo?: boolean; data_cancelamento?: string | null; motivo_cancelamento?: string | null }

export class Ambiente {
  api = '';
  private processos: ChildProcess[] = [];
  private djen?: Server;
  private datajud?: Server;
  /** Instâncias que o DataJud falso devolve por número CNJ (20 dígitos). */
  datajudProcessos = new Map<string, Record<string, unknown>[]>();
  /** Quantas das próximas consultas o DataJud falso recusa com 429 (fila cheia). */
  datajudRecusar = 0;
  datajudConsultas: string[] = [];
  /** Pasta de backups vista pela API (os backups em si são feitos pelo processo do banco). */
  pastaBackups = mkdtempSync(join(tmpdir(), 'sciadv-e2e-backups-'));
  /** Registro da API (backlog 221), segredo interno (226 e 228) e token das métricas (227). */
  pastaLogs = mkdtempSync(join(tmpdir(), 'sciadv-e2e-logs-'));
  /**
   * Pasta dos anexos cifrados, a mesma que a API usa (SCIADV_ARQUIVOS_DIR). Exposta só porque a
   * conferência de integridade (427) precisa provar que detecta arquivo corrompido, e corromper um
   * byte não tem como ser feito por HTTP. Não use para espiar dado: o resto dos testes fala com a
   * API, e é assim que deve continuar.
   */
  pastaArquivos = join(raizApi, 'test', '.arquivos');
  segredoInterno = 'segredo-interno-dos-testes';
  tokenMetricas = 'token-das-metricas-dos-testes';
  private logs: string[] = [];
  /** Publicações que o DJEN falso devolve para qualquer OAB. */
  djenItens: ItemDjenFalso[] = [];
  djenConsultas = 0;
  /** Quando verdadeiro, o DJEN falso responde 500 (para testar falhas seguidas da captura). */
  djenFalhar = false;
  /** Demora de cada resposta do DJEN falso (para derrubar a API no meio da captura). */
  djenAtrasoMs = 0;
  djenUltimaUrl = '';
  /** Pedidos recebidos pela API da Anthropic falsa (cabeçalhos e corpo). */
  anthropic: { beta: string; chave: string; corpo: Record<string, unknown> }[] = [];
  /** Resposta da IA falsa ao pedido de sugestão de prazo (JSON, como o assistente devolve). */
  anthropicRevisao = '{"pontos": [{"ponto": "Objeto claro e delimitado", "situacao": "ok", "trecho": "prestação de serviços", "comentario": "Bem definido."}, {"ponto": "Multa por atraso ou descumprimento (percentual e limite legal)", "situacao": "atencao", "trecho": "multa de 20%", "comentario": "Acima do usual."}], "resumo": "Multa alta."}';
  /** O copiloto manda a pergunta e o catálogo; o servidor falso escolhe pela palavra-chave. */
  copilotoEscolha(pergunta: string): string {
    const p = pergunta.toLowerCase();
    // "consulta:<nome>" força a escolha: é assim que o teste roda todas as consultas do catálogo.
    const forcada = /consulta:([a-z_]+)/.exec(p)?.[1];
    if (forcada) return JSON.stringify({ consulta: forcada, argumentos: { texto: 'a', dias: 30, mes: 0, pessoa: '' } });
    if (p.includes('receber') || p.includes('inadimpl')) return '{"consulta": "a_receber", "argumentos": {}}';
    if (p.includes('parado')) return '{"consulta": "processos_parados", "argumentos": {"dias": 60}}';
    if (p.includes('equipe') || p.includes('carteira')) return '{"consulta": "carteira_por_pessoa", "argumentos": {}}';
    if (p.includes('prazo')) return '{"consulta": "prazos_que_vencem", "argumentos": {"dias": 30}}';
    return '{"consulta": null}';
  }

  anthropicTriagem ='{"area": "trabalhista", "urgencia": "alta", "comarca": "Contagem", "juridico": true, "resumo": "Demitido sem justa causa, quer saber os direitos."}';
  anthropicSugestao ='Aqui está:\n{"tipo": "contestacao", "dias": 15, "unidade": "dias_uteis", "motivo": "Citação para contestar.", "trecho": "apresentar contestação no prazo de 15 dias", "tarefa": {"titulo": "Elaborar contestação", "descricao": "Reunir documentos com o cliente e redigir a defesa."}, "audiencia": null}';
  /** Consulta pública do eSAJ falsa: página HTML por número formatado. */
  esajPaginas = new Map<string, string>();
  esajConsultas: string[] = [];
  portaEsaj = 0;
  private esajServidor?: Server;
  /** Banco Central falso (SGS): variação mensal por código da série. */
  bcbValores: Record<number, number> = { 433: 0.5, 188: 0.4, 10764: 0.45, 189: 0.3, 4390: 1 };
  bcbConsultas: string[] = [];
  portaBcb = 0;
  private bcbServidor?: Server;

  private criarEsaj() {
    return createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      const numero = url.searchParams.get('dadosConsulta.valorConsultaNuUnificado') ?? '';
      this.esajConsultas.push(numero);
      const html = this.esajPaginas.get(numero) ?? '<html><body>Não existem informações disponíveis para os parâmetros informados.</body></html>';
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    });
  }

  private criarBcb() {
    return createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      const m = /bcdata\.sgs\.(\d+)\/dados$/.exec(url.pathname);
      this.bcbConsultas.push(url.pathname + url.search);
      const valor = m ? this.bcbValores[Number(m[1])] : undefined;
      const dt = (s: string | null) => { const x = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s ?? ''); return x ? new Date(Date.UTC(+x[3]!, +x[2]! - 1, 1)) : null; };
      const de = dt(url.searchParams.get('dataInicial'));
      const ate = dt(url.searchParams.get('dataFinal'));
      if (valor === undefined || !de || !ate) { res.writeHead(404); res.end('[]'); return; }
      const dados: { data: string; valor: string }[] = [];
      for (const d = de; d <= ate; d.setUTCMonth(d.getUTCMonth() + 1)) {
        dados.push({ data: `01/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`, valor: String(valor) });
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(dados));
    });
  }

  /** WhatsApp falso (API da Meta): mensagens recebidas. */
  whatsappMensagens: { telefoneId: string; token: string; corpo: Record<string, unknown> }[] = [];
  portaWhatsapp = 0;
  private whatsappServidor?: Server;
  /** Caixa IMAP falsa: mensagens (UID crescente) e a senha aceita. */
  imapMensagens: { uid: number; bruto: string }[] = [];
  imapSenha = 'senha-imap-teste';
  imapComandos: string[] = [];
  portaImap = 0;
  private imapServidor?: ReturnType<typeof createNetServer>;

  /** IMAP mínimo (sem TLS): LOGIN, LIST, EXAMINE/SELECT, UID FETCH do corpo inteiro e LOGOUT. */
  private criarImap() {
    return createNetServer((sock) => {
      sock.write('* OK [CAPABILITY IMAP4rev1] servidor IMAP falso pronto\r\n');
      let buffer = '';
      let autenticado = false;
      sock.on('data', (d) => {
        buffer += d.toString('utf8');
        let i: number;
        while ((i = buffer.indexOf('\r\n')) >= 0) {
          const linha = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const [tag = '*', cmd = '', ...resto] = linha.split(' ');
          const c = cmd.toUpperCase();
          this.imapComandos.push(`${c} ${c === 'LOGIN' ? resto[0] : resto.join(' ')}`.trim());
          const ok = (t = 'concluído') => sock.write(`${tag} OK ${t}\r\n`);
          if (c === 'CAPABILITY') { sock.write('* CAPABILITY IMAP4rev1\r\n'); ok(); }
          else if (c === 'LOGIN') {
            const senha = (resto[1] ?? '').replace(/^"|"$/g, '');
            if (senha === this.imapSenha) { autenticado = true; ok('[CAPABILITY IMAP4rev1] LOGIN concluído'); }
            else sock.write(`${tag} NO [AUTHENTICATIONFAILED] senha incorreta\r\n`);
          } else if (!autenticado && c !== 'LOGOUT' && c !== 'NOOP') sock.write(`${tag} NO entre primeiro\r\n`);
          else if (c === 'LIST') { sock.write('* LIST (\\HasNoChildren) "/" INBOX\r\n'); ok(); }
          else if (c === 'EXAMINE' || c === 'SELECT') {
            const maior = this.imapMensagens.at(-1)?.uid ?? 0;
            sock.write(`* FLAGS (\\Seen)\r\n* ${this.imapMensagens.length} EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY 7] ok\r\n* OK [UIDNEXT ${maior + 1}] ok\r\n`);
            ok(`[${c === 'EXAMINE' ? 'READ-ONLY' : 'READ-WRITE'}] ${c} concluído`);
          } else if (c === 'UID' && (resto[0] ?? '').toUpperCase() === 'FETCH') {
            const [de, ate] = (resto[1] ?? '1:*').split(':');
            const ini = Number(de);
            const maior = this.imapMensagens.at(-1)?.uid ?? 0;
            const fim = ate === '*' || ate === undefined ? Math.max(maior, ini) : Number(ate);
            let lista = this.imapMensagens.filter((m) => m.uid >= ini && m.uid <= fim);
            if (!lista.length && ate === '*' && this.imapMensagens.length) lista = [this.imapMensagens.at(-1)!];
            for (const m of lista) {
              const seq = this.imapMensagens.indexOf(m) + 1;
              const bytes = Buffer.from(m.bruto, 'utf8');
              sock.write(`* ${seq} FETCH (UID ${m.uid} BODY[] {${bytes.length}}\r\n`);
              sock.write(bytes);
              sock.write(')\r\n');
            }
            ok('UID FETCH concluído');
          } else if (c === 'LOGOUT') { sock.write('* BYE até logo\r\n'); ok(); sock.end(); }
          else ok();
        }
      });
      sock.on('error', () => {});
    });
  }

  private criarWhatsapp() {
    return createServer((req, res) => {
      let bruto = '';
      req.on('data', (d) => { bruto += d; });
      req.on('end', () => {
        const m = /^\/([0-9]+)\/messages$/.exec(req.url ?? '');
        const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
        res.writeHead(m && token === 'token-whatsapp-teste' ? 200 : 401, { 'content-type': 'application/json' });
        if (!m || token !== 'token-whatsapp-teste') return res.end(JSON.stringify({ error: { message: 'Invalid OAuth access token.' } }));
        this.whatsappMensagens.push({ telefoneId: m[1]!, token, corpo: JSON.parse(bruto) as Record<string, unknown> });
        res.end(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: `wamid.${this.whatsappMensagens.length}` }] }));
      });
    });
  }

  /** Resposta da API falsa: 'ok' (texto conforme o pedido), 'recusa' ou 'chave_invalida'. */
  anthropicModo: 'ok' | 'recusa' | 'chave_invalida' = 'ok';
  private anthropicServidor?: Server;
  /** Asaas falso: chave aceita, clientes, cobranças e notas (o teste muda o status para simular o pagamento). */
  asaasChave = '$aact_teste_0123456789abcdefghijklmnop';
  asaasClientes: { id: string; cpfCnpj: string; name: string }[] = [];
  asaasCobrancas = new Map<string, Record<string, unknown>>();
  asaasNotas = new Map<string, Record<string, unknown>>();
  asaasAssinaturas = new Map<string, Record<string, unknown>>();
  asaasPedidos: string[] = [];
  private asaasServidor?: Server;
  portaAsaas = 0;

  // Open Finance falso (backlog 401): devolve transações no formato da API de Dados do Open Finance
  // Brasil. O token e o consentimento são conferidos, porque é o que o caminho real confere.
  openFinanceToken = 'token-de-teste-open-finance';
  openFinanceTransacoes: Record<string, { transactionId: string; transactionDate: string; transactionAmount: string; creditDebitType: string; transactionName: string }[]> = {};
  openFinanceSaldo: number | null = null;
  openFinancePedidos: string[] = [];
  private openFinanceServidor?: Server;
  portaOpenFinance = 0;
  /** S3 falso (cópia externa e anexos): objetos por "bucket/chave"; confere a assinatura V4 de cada pedido. */
  s3Chave = 'AKIATESTESCIADV00001';
  s3Segredo = 'segredo/de+teste/0123456789abcdefghijk';
  s3Objetos = new Map<string, Buffer>();
  s3Pedidos: string[] = [];
  portaS3 = 0;
  private s3Servidor?: Server;

  private criarS3() {
    return createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on('data', (d: Buffer) => partes.push(d));
      req.on('end', () => {
        const corpo = Buffer.concat(partes);
        const [caminho = '/', qs = ''] = (req.url ?? '/').split('?');
        const query = Object.fromEntries(new URLSearchParams(qs));
        const responder = (status: number, conteudo: string | Buffer = '', tipo = 'application/xml') => { res.writeHead(status, { 'content-type': tipo }); res.end(conteudo); };
        const erro = (status: number, codigo: string) => responder(status, `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${codigo}</Code></Error>`);
        const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(String(req.headers.authorization ?? ''));
        if (!m || m[1] !== this.s3Chave) return erro(403, 'InvalidAccessKeyId');
        // Recalcula a assinatura com o que chegou de fato (caminho, consulta e cabeçalhos assinados).
        const assinados = m[4]!.split(';');
        const cab = Object.fromEntries(assinados.filter((n) => n !== 'host' && n !== 'x-amz-date').map((n) => [n, String(req.headers[n] ?? '')]));
        const d = String(req.headers['x-amz-date'] ?? '');
        const data = new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(9, 11)}:${d.slice(11, 13)}:${d.slice(13, 15)}Z`);
        const { assinatura } = assinarV4({ metodo: req.method ?? 'GET', host: String(req.headers.host), caminho, query, cabecalhos: cab, hashCorpo: String(req.headers['x-amz-content-sha256']) },
          { chaveAcesso: this.s3Chave, segredo: this.s3Segredo, regiao: m[3]! }, data);
        if (assinatura !== m[5]) return erro(403, 'SignatureDoesNotMatch');
        const [bucket = '', ...resto] = caminho.split('/').slice(1).map(decodeURIComponent);
        if (bucket === 'nao-existe') return erro(404, 'NoSuchBucket');
        const chave = resto.join('/');
        this.s3Pedidos.push(`${req.method} ${bucket}/${chave}${query['list-type'] ? `?prefix=${query.prefix}` : ''}`);
        if (req.method === 'PUT') { this.s3Objetos.set(`${bucket}/${chave}`, corpo); return responder(200); }
        if (req.method === 'DELETE') { this.s3Objetos.delete(`${bucket}/${chave}`); return responder(204); }
        if (req.method === 'GET' && !chave && query['list-type'] === '2') {
          // Lista de 3 em 3, para exercitar a continuação.
          const todas = [...this.s3Objetos.keys()].filter((k) => k.startsWith(`${bucket}/${query.prefix ?? ''}`)).sort();
          const inicio = Number(query['continuation-token'] ?? 0);
          const pagina = todas.slice(inicio, inicio + 3);
          const mais = inicio + 3 < todas.length;
          const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
          return responder(200, `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>${mais}</IsTruncated>${
            pagina.map((k) => `<Contents><Key>${esc(k.slice(bucket.length + 1))}</Key><LastModified>2026-12-03T10:00:00.000Z</LastModified><Size>${this.s3Objetos.get(k)!.length}</Size></Contents>`).join('')
          }${mais ? `<NextContinuationToken>${inicio + 3}</NextContinuationToken>` : ''}</ListBucketResult>`);
        }
        if (req.method === 'GET') {
          const o = this.s3Objetos.get(`${bucket}/${chave}`);
          return o ? responder(200, o, 'application/octet-stream') : erro(404, 'NoSuchKey');
        }
        return erro(400, 'NotImplemented');
      });
    });
  }

  private criarOpenFinance() {
    return createServer((req, res) => {
      req.on('data', () => { /* a API de dados não recebe corpo */ });
      req.on('end', () => {
        const url = new URL(req.url ?? '/', 'http://x');
        this.openFinancePedidos.push(`${req.method} ${url.pathname}`);
        const responder = (status: number, corpo: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(corpo));
        };
        if (req.headers.authorization !== `Bearer ${this.openFinanceToken}`) {
          return responder(401, { errors: [{ code: 'UNAUTHORISED', title: 'token inválido' }] });
        }
        if (!req.headers['x-fapi-interaction-id']) {
          return responder(400, { errors: [{ code: 'PARAMETRO_INVALIDO', title: 'falta o consentimento' }] });
        }
        const transacoes = /^\/accounts\/v2\/accounts\/([^/]+)\/transactions$/.exec(url.pathname);
        if (transacoes) {
          const conta = decodeURIComponent(transacoes[1]!);
          const de = url.searchParams.get('fromBookingDate') ?? '0000-00-00';
          const todas = this.openFinanceTransacoes[conta] ?? [];
          return responder(200, { data: todas.filter((t) => t.transactionDate >= de) });
        }
        const saldos = /^\/accounts\/v2\/accounts\/([^/]+)\/balances$/.exec(url.pathname);
        if (saldos) {
          if (this.openFinanceSaldo === null) return responder(404, { errors: [{ code: 'NAO_ENCONTRADO', title: 'sem saldo' }] });
          return responder(200, { data: { availableAmount: { amount: this.openFinanceSaldo.toFixed(2), currency: 'BRL' } } });
        }
        return responder(404, { errors: [{ code: 'NAO_ENCONTRADO', title: 'rota desconhecida' }] });
      });
    });
  }

  private criarAsaas() {
    return createServer((req, res) => {
      let bruto = '';
      req.on('data', (d) => { bruto += d; });
      req.on('end', () => {
        const url = new URL(req.url ?? '/', 'http://x');
        const caminho = url.pathname.replace(/^\/v3/, '');
        this.asaasPedidos.push(`${req.method} ${caminho}`);
        const responder = (status: number, corpo: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(corpo));
        };
        if (req.headers.access_token !== this.asaasChave) return responder(401, { errors: [{ code: 'invalid_access_token', description: 'chave inválida' }] });
        const corpo = (bruto ? JSON.parse(bruto) : {}) as Record<string, unknown>;
        const partes = caminho.split('/').filter(Boolean);
        if (partes[0] === 'customers') {
          if (req.method === 'POST') {
            const c = { id: `cus_${this.asaasClientes.length + 1}`, cpfCnpj: String(corpo.cpfCnpj), name: String(corpo.name) };
            this.asaasClientes.push(c);
            return responder(200, c);
          }
          const doc = url.searchParams.get('cpfCnpj');
          return responder(200, { data: this.asaasClientes.filter((c) => !doc || c.cpfCnpj === doc) });
        }
        if (partes[0] === 'payments') {
          if (req.method === 'POST') {
            if (!this.asaasClientes.some((c) => c.id === corpo.customer)) return responder(400, { errors: [{ description: 'Cliente inexistente.' }] });
            const id = `pay_${this.asaasCobrancas.size + 1}`;
            const cb = { ...corpo, id, status: 'PENDING', invoiceUrl: `https://asaas.teste/i/${id}`, bankSlipUrl: `https://asaas.teste/b/${id}` };
            this.asaasCobrancas.set(id, cb);
            return responder(200, cb);
          }
          const cb = this.asaasCobrancas.get(partes[1] ?? '');
          if (!cb) return responder(404, { errors: [{ description: 'Cobrança não encontrada.' }] });
          if (req.method === 'DELETE') { cb.status = 'DELETED'; return responder(200, { deleted: true, id: cb.id }); }
          if (partes[2] === 'identificationField') return responder(200, { identificationField: '23793381286000000000000000000000100000000123450' });
          if (partes[2] === 'pixQrCode') return responder(200, { payload: `00020126PIX-ASAAS-${cb.id}`, encodedImage: '' });
          return responder(200, cb);
        }
        if (partes[0] === 'subscriptions') {
          if (req.method === 'POST') {
            const id = `sub_${this.asaasAssinaturas.size + 1}`;
            const sub = { ...corpo, id, status: 'ACTIVE' };
            this.asaasAssinaturas.set(id, sub);
            // O Asaas já cria a primeira cobrança da assinatura.
            const pid = `pay_${this.asaasCobrancas.size + 1}`;
            this.asaasCobrancas.set(pid, { id: pid, subscription: id, customer: corpo.customer, billingType: corpo.billingType, value: corpo.value,
              dueDate: corpo.nextDueDate, status: 'PENDING', invoiceUrl: `https://asaas.teste/i/${pid}`, description: corpo.description });
            return responder(200, sub);
          }
          const sub = this.asaasAssinaturas.get(partes[1] ?? '');
          if (!sub) return responder(404, { errors: [{ description: 'Assinatura não encontrada.' }] });
          if (req.method === 'DELETE') { sub.status = 'INACTIVE'; return responder(200, { deleted: true, id: sub.id }); }
          if (partes[2] === 'payments') return responder(200, { data: [...this.asaasCobrancas.values()].filter((c) => c.subscription === sub.id) });
          return responder(200, sub);
        }
        if (partes[0] === 'invoices') {
          if (req.method === 'POST' && !partes[1]) {
            const id = `inv_${this.asaasNotas.size + 1}`;
            const n = { ...corpo, id, status: 'SCHEDULED' };
            this.asaasNotas.set(id, n);
            return responder(200, n);
          }
          const n = this.asaasNotas.get(partes[1] ?? '');
          if (!n) return responder(404, { errors: [{ description: 'Nota não encontrada.' }] });
          if (partes[2] === 'authorize') n.status = 'SYNCHRONIZED';
          if (partes[2] === 'cancel') n.status = 'PROCESSING_CANCELLATION';
          return responder(200, n);
        }
        return responder(404, { errors: [{ description: 'rota desconhecida' }] });
      });
    });
  }

  /** Arquivos servidos por um site falso (PDF de diários, agendas iCal): caminho → conteúdo. */
  arquivos = new Map<string, { tipo: string; corpo: Buffer | string }>();
  /** Mensagens recebidas pelos webhooks falsos de Slack/Teams (caminho /chat/...). */
  chatRecebidos: { caminho: string; corpo: Record<string, unknown> }[] = [];
  /** Respostas do suporte falso, pelo código do pedido de ajuda. */
  respostasSuporte = new Map<string, string>();
  /** Notificações recebidas pelo "serviço de push" falso (POST em /push/...); /push/morto responde 410. */
  pushRecebidos: { caminho: string; cabecalhos: Record<string, unknown>; tamanho: number }[] = [];
  private arquivosServidor?: Server;
  portaArquivos = 0;
  get siteFalso() { return `http://127.0.0.1:${this.portaArquivos}`; }

  /**
   * Google e Microsoft falsos (OpenID Connect). O teste registra o código que o "provedor" devolveu,
   * com o desafio PKCE e as declarações da conta; o servidor confere o verificador e assina o id_token.
   */
  oidcCodigos = new Map<string, { desafio: string; clientId: string; declaracoes: Record<string, unknown> }>();
  private oidcChaves = generateKeyPairSync('rsa', { modulusLength: 2048 });
  private oidcServidor?: Server;
  portaOidc = 0;
  get oidc() { return `http://127.0.0.1:${this.portaOidc}`; }

  private criarOidc() {
    return createServer((req, res) => {
      let bruto = '';
      req.on('data', (d) => { bruto += d; });
      req.on('end', () => {
        const url = new URL(req.url ?? '/', 'http://x');
        const responder = (status: number, corpo: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(corpo)); };
        const [, prov, ...resto] = url.pathname.split('/');
        const base = `${this.oidc}/${prov}`;
        const emissor = prov === 'ms' ? `${base}/{tenantid}/v2.0` : base;
        const caminho = resto.join('/');
        if (caminho.endsWith('.well-known/openid-configuration')) {
          const pref = prov === 'ms' ? `${base}/${resto[0]}/v2.0` : base;
          return responder(200, { issuer: emissor, authorization_endpoint: `${pref}/auth`, token_endpoint: `${pref}/token`, jwks_uri: `${pref}/jwks` });
        }
        if (caminho.endsWith('jwks')) {
          return responder(200, { keys: [{ ...this.oidcChaves.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] });
        }
        if (caminho.endsWith('token') && req.method === 'POST') {
          const f = new URLSearchParams(bruto);
          const c = this.oidcCodigos.get(f.get('code') ?? '');
          this.oidcCodigos.delete(f.get('code') ?? '');
          const desafio = createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url');
          if (!c || c.desafio !== desafio || f.get('client_secret') !== 'segredo-de-teste' || f.get('client_id') !== c.clientId) {
            return responder(400, { error: 'invalid_grant', error_description: 'Código inválido' });
          }
          const tid = String(c.declaracoes.tid ?? '');
          const dec = { iss: prov === 'ms' ? `${base}/${tid}/v2.0` : base, aud: c.clientId, exp: Math.floor(Date.now() / 1000) + 600, iat: Math.floor(Date.now() / 1000), sub: 'x', ...c.declaracoes };
          const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })).toString('base64url');
          const p = Buffer.from(JSON.stringify(dec)).toString('base64url');
          const assinatura = sign('RSA-SHA256', Buffer.from(`${h}.${p}`), this.oidcChaves.privateKey).toString('base64url');
          return responder(200, { access_token: 'x', token_type: 'Bearer', id_token: `${h}.${p}.${assinatura}` });
        }
        return responder(404, { error: 'not_found' });
      });
    });
  }

  /** ZapSign falsa: documentos enviados para assinatura (o teste muda o status para simular a assinatura). */
  zapsignToken = 'zapsign-token-de-teste-0123456789';
  zapsignDocs = new Map<string, Record<string, any>>();
  private zapsignServidor?: Server;
  portaZapsign = 0;

  private criarZapsign() {
    return createServer((req, res) => {
      let bruto = '';
      req.on('data', (d) => { bruto += d; });
      req.on('end', () => {
        const responder = (status: number, corpo: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(corpo)); };
        if (req.headers.authorization !== `Bearer ${this.zapsignToken}`) return responder(401, { detail: 'token inválido' });
        const partes = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean); // api v1 docs <token>
        if (partes[2] !== 'docs') return responder(404, { detail: 'rota' });
        if (req.method === 'POST' && !partes[3]) {
          const corpo = JSON.parse(bruto || '{}') as { name: string; base64_pdf: string; signers: { name: string; email: string; phone_number?: string }[]; external_id: string };
          if (!Buffer.from(corpo.base64_pdf ?? '', 'base64').subarray(0, 5).equals(Buffer.from('%PDF-'))) return responder(400, { detail: 'PDF inválido' });
          const token = `doc_${this.zapsignDocs.size + 1}`;
          const doc = { token, name: corpo.name, status: 'pending', external_id: corpo.external_id, signed_file: null,
            signers: corpo.signers.map((s, i) => ({ token: `${token}_s${i}`, name: s.name, email: s.email, phone_number: s.phone_number ?? null, status: 'new', sign_url: `https://app.zapsign.teste/verificar/${token}_s${i}`, signed_at: null })) };
          this.zapsignDocs.set(token, doc);
          return responder(200, doc);
        }
        if (req.method === 'GET' && !partes[3]) return responder(200, { results: [...this.zapsignDocs.values()] });
        const doc = this.zapsignDocs.get(partes[3] ?? '');
        if (!doc) return responder(404, { detail: 'Documento não encontrado' });
        if (req.method === 'DELETE') { doc.status = 'deleted'; return responder(200, {}); }
        return responder(200, doc);
      });
    });
  }

  /** Mensagens recebidas pelo SMTP falso (texto bruto de cada DATA). */
  emails: { de: string; para: string[]; dados: string }[] = [];
  private smtp?: import('node:net').Server;

  /** SQL extra aplicado no banco antes da API subir (medições de desempenho, backlog 106 e 107). */
  sqlExtra?: string;

  async iniciar() {
    const [portaDb, portaApi, portaDjen, portaDatajud, portaSmtp] = [await portaLivre(), await portaLivre(), await portaLivre(), await portaLivre(), await portaLivre()];
    this.smtp = this.criarSmtp();
    await new Promise<void>((r) => this.smtp!.listen(portaSmtp, '127.0.0.1', () => r()));
    this.portaSmtp = portaSmtp;
    const portaAnthropic = await portaLivre();
    this.anthropicServidor = createServer((req, res) => {
      let bruto = '';
      req.on('data', (d) => { bruto += d; });
      req.on('end', () => {
        const corpo = JSON.parse(bruto || '{}') as { system?: string; messages?: { content: string }[]; model?: string };
        this.anthropic.push({ beta: String(req.headers['anthropic-beta'] ?? ''), chave: String(req.headers['x-api-key'] ?? String(req.headers.authorization ?? '').replace(/^Bearer /, '')), corpo });
        if (this.anthropicModo === 'chave_invalida') {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }));
          return;
        }
        const sistema = String(corpo.system ?? '');
        const pergunta = String(corpo.messages?.[0]?.content ?? '');
        const texto = sistema.includes('Escolha UMA consulta') ? this.copilotoEscolha(pergunta)
          : sistema.includes('usando SOMENTE a tabela de dados') ? `Pelos dados do escritório: ${pergunta.split('\n').at(-1) ?? ''}`.slice(0, 300)
            : sistema.includes('Reescreva o texto') ? 'Em palavras simples: o juiz decidiu o seu caso e o escritório vai explicar os próximos passos.'
              : sistema.includes('advogado da outra parte') ? '- A tese depende de prova documental que não foi juntada.\n- [CONFERIR: entendimento do TST sobre o tema]\nO ponto mais frágil é: a falta de prova do dano.'
                : sistema.includes('confere cálculos judiciais') ? '- A outra parte não incluiu o FGTS.\n- A diferença em reais é de R$ 1.200,00.\nA maior divergência é o índice de correção.'
                  : sistema.includes('resume, para um advogado brasileiro, a transcrição') ? 'A audiência terminou sem acordo.\n- Juntar o laudo em 10 dias'
                    : sistema.includes('compara duas versões') ? '- A cláusula de multa subiu de 10% para 20%, o que piora a posição do cliente.'
                      : sistema.includes('UM documento') ? 'O prazo de pagamento é de 30 dias [bloco 1].'
                        : sistema.includes('resumo da semana') ? 'Você baixou prazos e concluiu tarefas nesta semana. Dois prazos seguem atrasados.'
                          : sistema.includes('atendimento de um escritório') ? this.anthropicTriagem
          : sistema.includes('triar intimações') ? this.anthropicSugestao
          : sistema.startsWith('Classifique') ? 'decisao'
          : sistema.includes('apenas com a palavra OK') ? 'OK'
          : sistema.includes('revisa contratos') ? this.anthropicRevisao
          : sistema.includes('revisa peças processuais') ? '{"pontos": [{"ponto": "Prazo citado", "situacao": "atencao", "trecho": "15 dias", "comentario": "Confira o prazo."}]}'
          : sistema.includes('redige RASCUNHOS') ? 'Segue o rascunho:\n# CONTESTAÇÃO\n\n**EXCELENTÍSSIMO JUIZ**\n\nO réu apresenta defesa. [COMPLETAR: fatos]\n\n_____\nAdvogado'
          : sistema.includes('perguntas de advogados sobre os documentos') ? 'O contrato com multa de 20% é o [1]. O [9] não existe.'
            : `Resumo de teste: ${String(corpo.messages?.[0]?.content ?? '').split('\n')[0]}`;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'msg_teste', type: 'message', role: 'assistant', model: corpo.model,
          content: this.anthropicModo === 'recusa' ? [] : [{ type: 'text', text: texto }],
          stop_reason: this.anthropicModo === 'recusa' ? 'refusal' : 'end_turn', stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5 },
        }));
      });
    });
    await new Promise<void>((r) => this.anthropicServidor!.listen(portaAnthropic, '127.0.0.1', () => r()));
    this.portaAnthropic = portaAnthropic;

    this.portaEsaj = await portaLivre();
    this.esajServidor = this.criarEsaj();
    await new Promise<void>((r) => this.esajServidor!.listen(this.portaEsaj, '127.0.0.1', () => r()));
    this.portaBcb = await portaLivre();
    this.bcbServidor = this.criarBcb();
    await new Promise<void>((r) => this.bcbServidor!.listen(this.portaBcb, '127.0.0.1', () => r()));
    this.portaImap = await portaLivre();
    this.imapServidor = this.criarImap();
    await new Promise<void>((r) => this.imapServidor!.listen(this.portaImap, '127.0.0.1', () => r()));
    this.portaWhatsapp = await portaLivre();
    this.whatsappServidor = this.criarWhatsapp();
    await new Promise<void>((r) => this.whatsappServidor!.listen(this.portaWhatsapp, '127.0.0.1', () => r()));
    this.portaS3 = await portaLivre();
    this.s3Servidor = this.criarS3();
    await new Promise<void>((r) => this.s3Servidor!.listen(this.portaS3, '127.0.0.1', () => r()));
    this.portaZapsign = await portaLivre();
    this.zapsignServidor = this.criarZapsign();
    await new Promise<void>((r) => this.zapsignServidor!.listen(this.portaZapsign, '127.0.0.1', () => r()));

    this.portaOidc = await portaLivre();
    this.oidcServidor = this.criarOidc();
    await new Promise<void>((r) => this.oidcServidor!.listen(this.portaOidc, '127.0.0.1', () => r()));

    this.portaArquivos = await portaLivre();
    this.arquivosServidor = createServer((req, res) => {
      const caminho = new URL(req.url ?? '/', 'http://x').pathname;
      // Suporte falso (backlog 208): a resposta ao pedido de ajuda, pelo código do caso.
      if (req.method === 'GET' && caminho.startsWith('/chat/feedback/')) {
        const resposta = this.respostasSuporte.get(decodeURIComponent(caminho.slice('/chat/feedback/'.length)));
        res.writeHead(resposta ? 200 : 404, { 'content-type': 'application/json' });
        res.end(JSON.stringify(resposta ? { resposta } : { erro: 'sem resposta' }));
        return;
      }
      if (req.method === 'POST' && caminho.startsWith('/chat/')) {
        let bruto = '';
        req.on('data', (d: Buffer) => { bruto += d.toString('utf8'); });
        req.on('end', () => {
          if (caminho === '/chat/quebrado') { res.writeHead(500); res.end(); return; }
          this.chatRecebidos.push({ caminho, corpo: JSON.parse(bruto || '{}') as Record<string, unknown> });
          res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok');
        });
        return;
      }
      if (req.method === 'POST' && caminho.startsWith('/push/')) {
        let tamanho = 0;
        req.on('data', (d: Buffer) => { tamanho += d.length; });
        req.on('end', () => {
          if (caminho === '/push/morto') { res.writeHead(410); res.end(); return; }
          this.pushRecebidos.push({ caminho, cabecalhos: req.headers, tamanho });
          res.writeHead(201); res.end();
        });
        return;
      }
      const a = this.arquivos.get(caminho);
      if (!a) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('não encontrado'); return; }
      res.writeHead(200, { 'content-type': a.tipo });
      res.end(a.corpo);
    });
    await new Promise<void>((r) => this.arquivosServidor!.listen(this.portaArquivos, '127.0.0.1', () => r()));

    this.portaAsaas = await portaLivre();
    this.asaasServidor = this.criarAsaas();
    this.portaOpenFinance = await portaLivre();
    this.openFinanceServidor = this.criarOpenFinance();
    await new Promise<void>((r) => this.asaasServidor!.listen(this.portaAsaas, '127.0.0.1', () => r()));
    await new Promise<void>((r) => this.openFinanceServidor!.listen(this.portaOpenFinance, '127.0.0.1', () => r()));

    this.datajud = createServer((req, res) => {
      let corpo = '';
      req.on('data', (d) => { corpo += d; });
      req.on('end', () => {
        this.datajudConsultas.push(req.url ?? '');
        if (this.datajudRecusar > 0) {
          this.datajudRecusar--;
          res.writeHead(429, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { type: 'es_rejected_execution_exception' }, status: 429 }));
          return;
        }
        const numero = (JSON.parse(corpo || '{}') as { query?: { match?: { numeroProcesso?: string } } }).query?.match?.numeroProcesso ?? '';
        const hits = (this.datajudProcessos.get(numero) ?? []).map((s) => ({ _source: { numeroProcesso: numero, ...s } }));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ hits: { total: { value: hits.length }, hits } }));
      });
    });
    await new Promise<void>((r) => this.datajud!.listen(portaDatajud, '127.0.0.1', () => r()));

    this.djen = createServer((req, res) => {
      this.djenConsultas++;
      this.djenUltimaUrl = req.url ?? '';
      if (this.djenFalhar) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end('{"erro":"indisponivel"}');
        return;
      }
      const url = new URL(req.url ?? '/', 'http://x');
      const pagina = Number(url.searchParams.get('pagina') ?? 1);
      const pausa = this.djenAtrasoMs;
      const itens = pagina === 1 ? this.djenItens.map((i) => ({
        ...i, siglaTribunal: 'TJMG', tipoComunicacao: 'Intimação', nomeOrgao: '1ª Vara Cível de Teste',
        destinatarioadvogados: [{ advogado: { nome: 'Teste', numero_oab: url.searchParams.get('numeroOab'), uf_oab: url.searchParams.get('ufOab') } }],
        destinatarios: [{ nome: 'Parte de Teste' }],
      })) : [];
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'success', count: itens.length, items: itens }));
      }, pausa);
    });
    await new Promise<void>((r) => this.djen!.listen(portaDjen, '127.0.0.1', () => r()));

    const iniciarProcesso = (script: string, cwd: string, env: Record<string, string>, ipc = false) => {
      const p = spawn(process.execPath, [script], { cwd, env: { ...process.env, ...env }, stdio: ipc ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'] });
      p.stdout!.on('data', (d) => this.logs.push(String(d)));
      p.stderr!.on('data', (d) => this.logs.push(String(d)));
      this.processos.push(p);
      return p;
    };

    // SCIADV_TESTE_POSTGRES_URL: roda tudo contra um PostgreSQL de verdade (CI, backlog 123).
    const postgres = process.env.SCIADV_TESTE_POSTGRES_URL;
    iniciarProcesso(join(raizDb, 'scripts', 'servidor-dev.mjs'), raizDb, { DB_PORTA: String(portaDb), ...(postgres ? { SCIADV_POSTGRES_URL: postgres } : {}),
      ...(this.sqlExtra ? { SCIADV_SQL_EXTRA: this.sqlExtra } : {}) });
    await esperar(() => portaAberta(portaDb), this.sqlExtra ? 900_000 : 60_000, 'o banco');

    // SCIADV_COBERTURA (pasta): a API grava a cobertura do V8 ali (scripts/cobertura.mjs).
    const cobertura = process.env.SCIADV_COBERTURA;
    // SCIADV_TESTE_API_SCRIPT: roda os testes contra outro arquivo da API — o arquivo único que vai
    // no instalador (scripts/empacotar-api.mjs), para provar que juntar a API não quebrou nada.
    const scriptApi = process.env.SCIADV_TESTE_API_SCRIPT ?? join(raizApi, 'dist', 'main.js');
    this.subirApi = () => iniciarProcesso(scriptApi, join(raizApi, 'test'), {
      ...(cobertura ? { NODE_V8_COVERAGE: cobertura } : {}),
      DATABASE_URL: postgres ?? `postgres://postgres:postgres@127.0.0.1:${portaDb}/postgres`,
      DB_ROLE: 'sciadv_app', PG_POOL_MAX: postgres ? '5' : '1', API_PORT: String(portaApi), AUTH_MODE: 'token',
      SCIADV_SEGREDO_SESSAO: 'segredo-de-teste', SCIADV_ARQUIVOS_DIR: join(raizApi, 'test', '.arquivos'),
      SCIADV_DJEN_URL: `http://127.0.0.1:${portaDjen}/comunicacao`, SCIADV_VIGIA_INTERVALO_MS: '1500', SCIADV_INTEGRACOES_TESTE: 'sim', SCIADV_LGPD_INTERVALO_MS: '1000', SCIADV_CAIXA_SEM_TLS: 'sim', SCIADV_WHATSAPP_URL: `http://127.0.0.1:${this.portaWhatsapp}`, SCIADV_ESAJ_URL: `http://127.0.0.1:${this.portaEsaj}`, SCIADV_BCB_URL: `http://127.0.0.1:${this.portaBcb}`, SCIADV_FEEDBACK_URL: `http://127.0.0.1:${this.portaArquivos}/chat/feedback`, SCIADV_CONFERENCIA: 'desligada', SCIADV_ATENDIMENTO_TESTE: 'sim',
      SCIADV_CAPTURA: 'desligada', NODE_ENV: 'test', SCIADV_LICENCA_CHAVE_PUBLICA: LICENCA_TESTE.publica,
      SCIADV_DATAJUD_URL: `http://127.0.0.1:${portaDatajud}`, SCIADV_DATAJUD_PAUSA_MS: '50',
      SCIADV_ANDAMENTOS_AUTOMATICO: 'desligado', SCIADV_DJEN_PAUSA_MS: '10', SCIADV_DJEN_PAUSA_429_MS: '10', SCIADV_EMAIL_FIM_DE_SEMANA: 'sim',
      SCIADV_BACKUP_DIR: this.pastaBackups,
      SCIADV_LOG_DIR: this.pastaLogs, SCIADV_SEGREDO_INTERNO: this.segredoInterno, SCIADV_METRICAS_TOKEN: this.tokenMetricas,
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${this.portaAnthropic}`, ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '',
      SCIADV_ASAAS_URL: `http://127.0.0.1:${this.portaAsaas}/v3`,
      SCIADV_OPENFINANCE_URL: `http://127.0.0.1:${this.portaOpenFinance}`,
      SCIADV_ZAPSIGN_URL: `http://127.0.0.1:${this.portaZapsign}/api/v1`, SCIADV_INTEIRO_TEOR: 'desligado', SCIADV_INTEIRO_TEOR_LOCAL: 'sim',
      SCIADV_OIDC_GOOGLE: `${this.oidc}/google/.well-known/openid-configuration`,
      SCIADV_OIDC_MICROSOFT: `${this.oidc}/ms/{tenant}/v2.0/.well-known/openid-configuration`,
    }, Boolean(cobertura));
    this.processoApi = this.subirApi();
    this.api = `http://127.0.0.1:${portaApi}`;
    await esperar(async () => (await fetch(`${this.api}/saude`)).ok, 60_000, 'a API');
  }

  private subirApi?: () => import('node:child_process').ChildProcess;
  private processoApi?: import('node:child_process').ChildProcess;

  /** Queda da API (backlog 225): derruba o processo sem aviso, como falta de energia, e sobe de novo. */
  async derrubarApi() {
    const p = this.processoApi!;
    await new Promise<void>((r) => { p.once('exit', () => r()); p.kill('SIGKILL'); });
  }

  async subirApiDeNovo() {
    this.processoApi = this.subirApi!();
    await esperar(async () => (await fetch(`${this.api}/saude`).catch(() => null))?.ok ?? false, 60_000, 'a API');
  }

  portaSmtp = 0;
  portaAnthropic = 0;

  /** SMTP mínimo: aceita tudo e guarda a mensagem (sem TLS nem autenticação). */
  private criarSmtp() {
    return createNetServer((sock) => {
      let de = ''; let para: string[] = []; let dados = ''; let emDados = false; let buffer = '';
      sock.write('220 smtp-falso\r\n');
      sock.on('data', (d) => {
        buffer += d.toString('utf8');
        let i: number;
        while ((i = buffer.indexOf('\r\n')) >= 0) {
          const linha = buffer.slice(0, i); buffer = buffer.slice(i + 2);
          if (emDados) {
            if (linha === '.') { emDados = false; this.emails.push({ de, para, dados }); de = ''; para = []; dados = ''; sock.write('250 OK\r\n'); }
            else dados += (linha.startsWith('..') ? linha.slice(1) : linha) + '\n';
            continue;
          }
          const cmd = linha.toUpperCase();
          if (cmd.startsWith('EHLO')) sock.write('250-smtp-falso\r\n250 8BITMIME\r\n');
          else if (cmd.startsWith('HELO')) sock.write('250 smtp-falso\r\n');
          else if (cmd.startsWith('MAIL FROM')) { de = linha.slice(10).trim(); sock.write('250 OK\r\n'); }
          else if (cmd.startsWith('RCPT TO')) { para.push(linha.slice(8).trim()); sock.write('250 OK\r\n'); }
          else if (cmd === 'DATA') { emDados = true; sock.write('354 envie\r\n'); }
          else if (cmd === 'QUIT') { sock.end('221 tchau\r\n'); }
          else sock.write('250 OK\r\n');
        }
      });
      sock.on('error', () => {});
    });
  }

  async parar() {
    await new Promise<void>((r) => (this.smtp ? this.smtp.close(() => r()) : r()));
    // Com cobertura ligada, a API grava o que rodou antes de ser encerrada.
    for (const p of this.processos.filter((x) => x.connected)) {
      await new Promise<void>((r) => {
        const t = setTimeout(r, 10_000);
        p.once('message', () => { clearTimeout(t); r(); });
        p.send('gravar-cobertura');
      });
    }
    for (const p of this.processos) p.kill();
    await new Promise<void>((r) => (this.djen ? this.djen.close(() => r()) : r()));
    await new Promise<void>((r) => (this.datajud ? this.datajud.close(() => r()) : r()));
    await new Promise<void>((r) => (this.anthropicServidor ? this.anthropicServidor.close(() => r()) : r()));
    await new Promise<void>((r) => (this.asaasServidor ? this.asaasServidor.close(() => r()) : r()));
    await new Promise<void>((r) => (this.openFinanceServidor ? this.openFinanceServidor.close(() => r()) : r()));
    await new Promise<void>((r) => (this.arquivosServidor ? this.arquivosServidor.close(() => r()) : r()));
    await new Promise<void>((r) => (this.oidcServidor ? this.oidcServidor.close(() => r()) : r()));
    await new Promise<void>((r) => (this.zapsignServidor ? this.zapsignServidor.close(() => r()) : r()));
    await new Promise<void>((r) => (this.s3Servidor ? this.s3Servidor.close(() => r()) : r()));
    await new Promise<void>((r) => (this.whatsappServidor ? this.whatsappServidor.close(() => r()) : r()));
    await new Promise<void>((r) => (this.esajServidor ? this.esajServidor.close(() => r()) : r()));
    await new Promise<void>((r) => (this.bcbServidor ? this.bcbServidor.close(() => r()) : r()));
    this.imapServidor?.close();
  }

  registros() {
    return this.logs.join('').slice(-4000);
  }

  // --- Chamadas ------------------------------------------------------------------

  async entrar(email: string, senha = 'sciadv123'): Promise<string> {
    const r = await this.req('POST', '/auth/entrar', { email, senha });
    if (r.status !== 200) throw new Error(`login falhou: ${JSON.stringify(r.corpo)}`);
    return (r.corpo as { token: string }).token;
  }

  async req(metodo: string, caminho: string, corpo?: unknown, token?: string, cabecalhos: Record<string, string> = {}): Promise<{ status: number; corpo: any }> {
    const resp = await fetch(`${this.api}${caminho}`, {
      method: metodo,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}), ...cabecalhos },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    return { status: resp.status, corpo: await resp.json().catch(() => null) };
  }
}

/** Número CNJ válido a partir de uma sequência. */
export function cnj(seq: number, ano = '2026', j = '8', tr = '13', orgao = '0024'): string {
  const n = String(seq).padStart(7, '0');
  const dv = 98n - (BigInt(n + ano + j + tr + orgao + '00') % 97n);
  return n + String(dv).padStart(2, '0') + ano + j + tr + orgao;
}

/** PDF simples com texto (Helvetica), uma lista de linhas por página. Para testar a leitura de diários. */
export function pdfComTexto(paginas: string[][]): Buffer {
  const objs: string[] = [];
  const fonte = 3 + paginas.length * 2;
  const kids = paginas.map((_, i) => `${3 + i * 2} 0 R`).join(' ');
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${paginas.length} >>`);
  const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  for (const [i, linhas] of paginas.entries()) {
    const stream = `BT /F1 9 Tf 30 800 Td 12 TL ${linhas.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fonte} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  }
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  let pdf = '%PDF-1.4\n';
  const posicoes: number[] = [];
  for (const [i, o] of objs.entries()) {
    posicoes.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${posicoes.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/** PDF "escaneado": uma página só com a imagem JPEG (como sai de um scanner). */
export function pdfComImagem(jpeg: Buffer, largura: number, altura: number): Buffer {
  const partes: Buffer[] = [];
  const posicoes: number[] = [];
  let tamanho = 0;
  const add = (b: Buffer | string) => { const x = typeof b === 'string' ? Buffer.from(b, 'latin1') : b; partes.push(x); tamanho += x.length; };
  const conteudo = `q ${largura} 0 0 ${altura} 0 0 cm /Im1 Do Q`;
  add('%PDF-1.4\n');
  const objetos: (string | Buffer[])[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${largura} ${altura}] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`,
    [Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${largura} /Height ${altura} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, 'latin1'), jpeg, Buffer.from('\nendstream', 'latin1')],
  ];
  objetos.forEach((o, i) => {
    posicoes.push(tamanho);
    add(`${i + 1} 0 obj\n`);
    if (typeof o === 'string') add(o); else o.forEach(add);
    add('\nendobj\n');
  });
  const xref = tamanho;
  add(`xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${posicoes.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(partes);
}
