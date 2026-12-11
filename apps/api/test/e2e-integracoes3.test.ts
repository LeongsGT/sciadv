// Testes de ponta a ponta da API (integrações, terceira rodada): e-mail no processo, webhooks, OpenAPI,
// Zapier/Make pela API, telefonia, Correios e boletim (backlog 281, 283, 284, 286, 288, 289 e 290).
import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente } from './apoio.js';

prepararAmbiente('integracoes3');

const marcos = '5c1ad000-0000-4000-8000-00000000c002';
const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000) => {
  const fim = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < fim) { await new Promise((r) => setTimeout(r, 300)); v = await fn(); }
  return v;
};

// Servidor que faz o papel do Zapier e dos Correios.
const recebidos: { caminho: string; cabecalhos: IncomingMessage['headers']; corpo: string }[] = [];
let respostaWebhook = 200;
const servidor: Server = createServer((req, res) => {
  let corpo = '';
  req.on('data', (d) => { corpo += d; }).on('end', () => {
    recebidos.push({ caminho: req.url ?? '', cabecalhos: req.headers, corpo });
    if (req.url?.startsWith('/token/v1/autentica/cartaopostagem')) {
      const ok = req.headers.authorization === `Basic ${Buffer.from('escritorio:codigo-api').toString('base64')}`;
      res.writeHead(ok ? 201 : 401, { 'content-type': 'application/json' });
      res.end(JSON.stringify(ok ? { token: 'tk-correios', expiraEm: new Date(Date.now() + 3_600_000).toISOString() } : { msgs: ['não autorizado'] }));
      return;
    }
    if (req.url?.startsWith('/srorastro/v1/objetos/')) {
      res.writeHead(req.headers.authorization === 'Bearer tk-correios' ? 200 : 401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ objetos: [{ codObjeto: 'AA123456785BR', eventos: [
        { descricao: 'Objeto entregue ao destinatário', dtHrCriado: '2026-12-03T14:20:00', unidade: { endereco: { cidade: 'BELO HORIZONTE', uf: 'MG' } } },
        { descricao: 'Objeto saiu para entrega ao destinatário', dtHrCriado: '2026-12-03T08:10:00', unidade: { endereco: { cidade: 'BELO HORIZONTE', uf: 'MG' } } },
      ] }] }));
      return;
    }
    res.writeHead(req.url === '/falha' ? 500 : respostaWebhook);
    res.end('ok');
  });
});
const base = await new Promise<string>((ok) => servidor.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(servidor.address() as AddressInfo).port}`)));
afterAll(() => new Promise<void>((ok) => servidor.close(() => ok())));

describe('e-mail no processo (281)', () => {
  it('o e-mail para o endereço do processo vai para os documentos dele, com os anexos', async () => {
    await amb.req('PUT', '/caixa-intimacoes', { host: '127.0.0.1', porta: amb.portaImap, tls: false, usuario: 'intimacoes@escritorio.test', senha: amb.imapSenha, remetentes: '@tjmg.jus.br' }, helena);
    const e = (await amb.req('GET', `/processos/${DEMO.procMarcos}/email`, undefined, luisa)).corpo;
    expect(e.endereco).toMatch(/^intimacoes\+p-[a-z2-9]{6}@escritorio\.test$/);
    expect((await amb.req('GET', `/processos/${DEMO.procMarcos}/email`, undefined, helena)).corpo.codigo).toBe(e.codigo);
    const fronteira = 'fronteira-e2e';
    const comAnexo = [
      'From: Cliente <cliente@exemplo.com>', `To: ${e.endereco}`, 'Subject: Comprovante de residência', 'Date: Fri, 04 Dec 2026 10:00:00 -0300',
      'Message-ID: <anexo-1@exemplo>', 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${fronteira}"`, '',
      `--${fronteira}`, 'Content-Type: text/plain; charset=utf-8', '', 'Segue o comprovante.', '',
      `--${fronteira}`, 'Content-Type: application/pdf; name="comprovante.pdf"', 'Content-Disposition: attachment; filename="comprovante.pdf"', 'Content-Transfer-Encoding: base64', '',
      Buffer.from('%PDF-1.4 teste').toString('base64'), `--${fronteira}--`, ''].join('\r\n');
    const peloAssunto = ['From: Perito <perito@exemplo.com>', 'To: outra@escritorio.test', `Subject: Laudo ${e.assunto}`, 'Date: Fri, 04 Dec 2026 11:00:00 -0300',
      'Message-ID: <assunto-1@exemplo>', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', 'Laudo em anexo amanhã.', ''].join('\r\n');
    amb.imapMensagens = [{ uid: 1, bruto: comAnexo }, { uid: 2, bruto: peloAssunto }];
    const lido = (await amb.req('POST', '/caixa-intimacoes/ler', {}, helena)).corpo;
    expect(lido, JSON.stringify(lido)).toEqual({ importadas: 0 });
    const docs = (await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, helena)).corpo.documentos as { nome_arquivo: string; tipo: string; descricao: string }[];
    expect(docs.find((d) => d.nome_arquivo === 'Comprovante de residência.eml')).toMatchObject({ tipo: 'email', descricao: 'E-mail de Cliente <cliente@exemplo.com>: Comprovante de residência' });
    expect(docs.find((d) => d.nome_arquivo === 'comprovante.pdf')).toMatchObject({ descricao: 'Anexo do e-mail "Comprovante de residência"' });
    expect(docs.some((d) => d.nome_arquivo.startsWith('Laudo'))).toBe(true);
    expect((await amb.req('GET', '/caixa-intimacoes', undefined, helena)).corpo.emails_arquivados).toBe(2);
    expect((await alertasDe(helena)).some((a) => a.tipo === 'email_processo')).toBe(true);
  });
});

describe('webhooks, OpenAPI e API (283, 284 e 286)', () => {
  it('assinado, entregue e com novas tentativas', async () => {
    expect((await amb.req('POST', '/integracoes/webhooks', { nome: 'X', url: `${base}/hook`, eventos: ['pagamento.recebido'] }, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/integracoes/webhooks', { nome: 'X', url: 'https://10.0.0.5/hook', eventos: ['pagamento.recebido'] }, helena)).corpo.message).toMatch(/rede interna/);
    expect((await amb.req('POST', '/integracoes/webhooks', { nome: 'X', url: 'http://exemplo.com/hook', eventos: ['pagamento.recebido'] }, helena)).corpo.message).toMatch(/https/);
    expect((await amb.req('POST', '/integracoes/webhooks', { nome: 'X', url: `${base}/hook`, eventos: ['nada'] }, helena)).status).toBe(400);
    const w = (await amb.req('POST', '/integracoes/webhooks', { nome: 'Sistema do cliente', url: `${base}/hook`, eventos: ['pagamento.recebido', 'intimacao.nova'] }, helena)).corpo;
    expect(w.segredo).toMatch(/^whsec_/);
    expect((await amb.req('POST', `/integracoes/webhooks/${w.id}/testar`, {}, helena)).corpo).toMatchObject({ situacao: 'entregue', resposta_status: 200 });

    const r = await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'honorarios', descricao: 'Honorários webhook', valor: '1500', vencimento: '2026-12-01', jaPago: true, formaPagamento: 'pix', pessoaId: marcos }, helena);
    expect(r.status).toBe(201);
    const pago = await esperarAte(async () => recebidos.find((x) => x.cabecalhos['x-sciadv-evento'] === 'pagamento.recebido'), (x) => !!x);
    const corpo = JSON.parse(pago!.corpo);
    expect(corpo).toMatchObject({ evento: 'pagamento.recebido', dados: { descricao: 'Honorários webhook', valor: 1500, cliente: 'Marcos Pereira' } });
    expect(pago!.cabecalhos['x-sciadv-assinatura']).toBe(`sha256=${createHmac('sha256', w.segredo).update(pago!.corpo).digest('hex')}`);

    const ruim = (await amb.req('POST', '/integracoes/webhooks', { nome: 'Fora do ar', url: `${base}/falha`, eventos: ['pagamento.recebido'] }, helena)).corpo;
    expect((await amb.req('POST', `/integracoes/webhooks/${ruim.id}/testar`, {}, helena)).corpo).toMatchObject({ situacao: 'pendente', resposta_status: 500, erro: 'Resposta 500' });
    const entregas = (await amb.req('GET', `/integracoes/webhooks/${ruim.id}/entregas`, undefined, helena)).corpo;
    expect(entregas[0]).toMatchObject({ evento: 'ping', tentativas: 1, situacao: 'pendente' });
    const lista = (await amb.req('GET', '/integracoes/webhooks', undefined, helena)).corpo;
    expect(lista.webhooks.find((x: { id: string }) => x.id === w.id)).toMatchObject({ entregues: expect.any(Number), ativo: true });
    expect(JSON.stringify(lista)).not.toContain(w.segredo);
  });

  it('OpenAPI aberta e assinatura pela chave da API (Zapier, Make)', async () => {
    const doc = await (await fetch(`${amb.api}/v1/openapi.json`)).json() as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(['/v1/processos', '/v1/webhooks', '/v1/ligacoes', '/v1/bi/{conjunto}.csv', '/v1/bi/dicionario']));
    const k = (await amb.req('POST', '/integracoes/chaves', { nome: 'Zapier', escrita: true }, helena)).corpo.chave as string;
    const api = (metodo: string, caminho: string, corpo?: unknown) => fetch(`${amb.api}${caminho}`, { method: metodo, headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
    expect(((await (await api('GET', '/v1/eventos')).json()) as { evento: string }[]).map((e) => e.evento)).toEqual(['intimacao.nova', 'prazo.vencendo', 'pagamento.recebido']);
    const z = await (await api('POST', '/v1/webhooks', { url: `${base}/zapier`, eventos: ['intimacao.nova'] })).json() as { id: string; segredo: string };
    expect(z.segredo).toMatch(/^whsec_/);
    expect((await amb.req('GET', '/integracoes/webhooks', undefined, helena)).corpo.webhooks.find((x: { id: string }) => x.id === z.id)).toMatchObject({ origem: 'api', nome: 'Zapier/Make' });
    expect((await api('DELETE', `/v1/webhooks/${z.id}`)).status).toBe(200);
    const daTela = (await amb.req('GET', '/integracoes/webhooks', undefined, helena)).corpo.webhooks.find((x: { origem: string }) => x.origem === 'tela');
    expect((await api('DELETE', `/v1/webhooks/${daTela.id}`)).status).toBe(404);
  });
});

describe('telefonia, Correios e boletim (288 a 290)', () => {
  it('ligação da central vira atendimento do cliente pelo telefone', async () => {
    expect((await amb.req('PATCH', `/clientes/${marcos}`, { telefone: '(31) 98888-7777', email: 'marcos@cliente.test' }, helena)).status).toBe(200);
    const k = (await amb.req('POST', '/integracoes/chaves', { nome: 'Central', escrita: true }, helena)).corpo.chave as string;
    const ligar = (corpo: unknown) => fetch(`${amb.api}/v1/ligacoes`, { method: 'POST', headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
    const r = await (await ligar({ telefone: '+55 31 98888-7777', direcao: 'entrada', duracaoSegundos: 125, id: 'ch-1', atendenteEmail: 'luisa@demo.sciadv.test', resumo: 'Pediu notícias.' })).json();
    expect(r).toMatchObject({ cliente: 'Marcos Pereira', repetida: false, atendimentoId: expect.any(String) });
    expect(await (await ligar({ telefone: '31988887777', id: 'ch-1' })).json()).toMatchObject({ repetida: true, atendimentoId: null });
    expect((await ligar({ telefone: '11 91111-2222', id: 'ch-2' })).status).toBe(404);
    const ficha = (await amb.req('GET', `/clientes/${marcos}`, undefined, helena)).corpo;
    expect(ficha.atendimentos.find((a: { resumo: string }) => a.resumo.startsWith('Ligação recebida'))).toMatchObject({ resumo: 'Ligação recebida (2min05s). Pediu notícias.', canal: 'telefone', atendido_por: 'Luísa Martins' });
  });

  it('Correios: rastreio do objeto do processo e aviso na entrega', async () => {
    expect((await amb.req('PUT', '/integracoes/correios', { usuario: 'escritorio', codigoAcesso: 'codigo-api', cartao: '0074512345', url: base }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/integracoes/correios', { usuario: 'escritorio', codigoAcesso: 'codigo-api', cartao: '0074512345', url: base }, helena)).corpo).toEqual({ configurado: true });
    expect((await amb.req('POST', `/processos/${DEMO.procMarcos}/objetos`, { codigo: 'AA123456789BR', descricao: 'Carta' }, luisa)).status).toBe(400);
    const o = (await amb.req('POST', `/processos/${DEMO.procMarcos}/objetos`, { codigo: 'aa 123456785 br', descricao: 'Notificação extrajudicial' }, luisa)).corpo;
    expect(o.configurado).toBe(true);
    const lista = (await amb.req('GET', `/processos/${DEMO.procMarcos}/objetos`, undefined, luisa)).corpo;
    expect(lista[0]).toMatchObject({ codigo: 'AA123456785BR', situacao: 'Objeto entregue ao destinatário', erro: null });
    expect(lista[0].eventos[1]).toMatchObject({ descricao: 'Objeto saiu para entrega ao destinatário', local: 'BELO HORIZONTE/MG' });
    expect(lista[0].entregue_em).toBeTruthy();
    expect((await alertasDe(helena)).find((a) => a.tipo === 'correios')?.titulo).toBe('Entregue: Notificação extrajudicial');
    expect(JSON.stringify((await amb.req('GET', '/integracoes/correios', undefined, helena)).corpo)).not.toContain('codigo-api');
  });

  it('boletim só para quem consentiu, com saída pelo link', async () => {
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'Escritório <boletim@demo.sciadv.test>', ativo: true }, helena);
    expect((await amb.req('PUT', `/clientes/${marcos}/boletim`, { consentido: true }, luisa)).corpo).toEqual({ consentido: true });
    expect((await amb.req('GET', '/boletins', undefined, helena)).corpo.inscritos).toBe(1);
    amb.emails.length = 0;
    expect((await amb.req('POST', '/boletins', { assunto: 'Novidades de dezembro', corpo: 'Mudou a regra do prazo X. Fale com a gente.' }, helena)).corpo).toMatchObject({ enviados: 1, falhas: 0 });
    const email = await esperarAte(async () => amb.emails.find((e) => e.para.includes('<marcos@cliente.test>')), (e) => !!e);
    const token = /boletim\/sair\/([0-9a-f]{36})/.exec(email!.dados.replace(/=\r?\n/g, ''))?.[1];
    expect(token).toBeTruthy();
    expect((await amb.req('GET', `/publico/boletim/${token}`)).corpo).toEqual({ nome: 'Marcos', escritorio: expect.any(String), recebe: true });
    expect((await amb.req('POST', `/publico/boletim/${token}/sair`, {})).status).toBe(200);
    expect((await amb.req('GET', `/publico/boletim/${token}`)).corpo.recebe).toBe(false);
    expect((await amb.req('GET', '/boletins', undefined, helena)).corpo.inscritos).toBe(0);
    const portal = (await amb.req('POST', `/clientes/${marcos}/portal`, { validadeDias: 30 }, helena)).corpo.token as string;
    expect((await amb.req('POST', `/portal/${portal}/boletim`, { receber: true })).corpo).toEqual({ receber: true });
    expect((await amb.req('GET', `/publico/boletim/${token}`)).corpo.recebe).toBe(true);
    expect((await amb.req('POST', '/publico/boletim/naoexiste/sair', {})).status).toBe(404);
  });
});
