// Regras de licença, ativação offline, planos/recursos, telemetria, loja de integrações e
// curadoria da comunidade sem dados de cliente (backlog 489 a 499). Quase tudo aqui é cálculo
// puro, testado sem subir nada; a exceção é exigirAssentoLivre, que precisa consultar quantas
// pessoas estão ativas e por isso recebe a conexão de quem chama.
import type pg from 'pg';
import { documentoValido } from '../documento-br.js';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

export type PlanoLicenca = 'teste' | 'essencial' | 'profissional' | 'completo';

export const RECURSOS_PLANO = [
  'jurimetria',
  'ia',
  'empresa',
  'open_finance',
  'api_publica',
  'filiais',
  'assinatura_propria',
] as const;

export type RecursoPlano = (typeof RECURSOS_PLANO)[number];

/** Recursos habilitados por padrão em cada plano (494), sem inventar preços. */
export const RECURSOS_POR_PLANO: Record<PlanoLicenca, Record<RecursoPlano, boolean>> = {
  teste: {
    jurimetria: true, ia: true, empresa: true, open_finance: false, api_publica: false, filiais: false, assinatura_propria: true,
  },
  essencial: {
    jurimetria: false, ia: false, empresa: false, open_finance: false, api_publica: false, filiais: false, assinatura_propria: true,
  },
  profissional: {
    jurimetria: true, ia: true, empresa: false, open_finance: true, api_publica: true, filiais: false, assinatura_propria: true,
  },
  completo: {
    jurimetria: true, ia: true, empresa: true, open_finance: true, api_publica: true, filiais: true, assinatura_propria: true,
  },
};

export interface PayloadChaveOffline {
  plano: PlanoLicenca;
  assentos: number;
  validaAte: string; // YYYY-MM-DD
  /** Obrigatório: a chave vale para um escritório só, e não passa de uma instalação para outra. */
  escritorioId: string;
}

// Chave de ativação offline (backlog 490), formato SCIA2.<dados>.<assinatura Ed25519>.
//
// A versão anterior (SCIA1) assinava com HMAC, e HMAC é segredo compartilhado: quem confere é quem
// consegue emitir. Como a conferência roda no servidor do próprio escritório, o segredo ficava
// lá dentro, e quem administra o servidor emitia para si qualquer plano, com quantos assentos
// quisesse. Com Ed25519 o servidor só tem a chave pública, que confere e não emite. A chave privada
// fica com quem vende o SciAdv (scripts/licenca.mjs) e nunca vai para instalação nenhuma.
const PREFIXO = 'SCIA2';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Chave em base64 (DER) ou PEM, como vem da configuração. */
const lerPublica = (texto: string) => {
  const t = texto.trim();
  return t.includes('-----BEGIN')
    ? createPublicKey({ key: t, format: 'pem' })
    : createPublicKey({ key: Buffer.from(t, 'base64'), format: 'der', type: 'spki' });
};
const lerPrivada = (texto: string) => {
  const t = texto.trim();
  return t.includes('-----BEGIN')
    ? createPrivateKey({ key: t, format: 'pem' })
    : createPrivateKey({ key: Buffer.from(t, 'base64'), format: 'der', type: 'pkcs8' });
};

/** Emite uma chave de ativação offline (só no computador de quem vende, com a chave privada). */
export function emitirChaveOffline(payload: PayloadChaveOffline, chavePrivada: string): string {
  const corpo = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const assinatura = sign(null, Buffer.from(`${PREFIXO}.${corpo}`), lerPrivada(chavePrivada)).toString('base64url');
  return `${PREFIXO}.${corpo}.${assinatura}`;
}

/** Verifica uma chave offline sem depender de internet, só com a chave pública (backlog 490). */
export function verificarChaveOffline(chave: string, chavePublica: string): PayloadChaveOffline | null {
  const partes = chave.trim().split('.');
  if (partes.length !== 3 || partes[0] !== PREFIXO) return null;
  const [, corpo, assRecebida] = partes;
  if (!corpo || !assRecebida) return null;

  try {
    if (!verify(null, Buffer.from(`${PREFIXO}.${corpo}`), lerPublica(chavePublica), Buffer.from(assRecebida, 'base64url'))) return null;
    const bruto = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8')) as Partial<PayloadChaveOffline>;
    if (!bruto.plano || !(bruto.plano in RECURSOS_POR_PLANO)) return null;
    if (!Number.isInteger(bruto.assentos) || (bruto.assentos ?? 0) < 1 || (bruto.assentos ?? 0) > 10000) return null;
    if (typeof bruto.validaAte !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(bruto.validaAte)) return null;
    if (typeof bruto.escritorioId !== 'string' || !UUID.test(bruto.escritorioId)) return null;
    return { plano: bruto.plano, assentos: bruto.assentos!, validaAte: bruto.validaAte, escritorioId: bruto.escritorioId.toLowerCase() };
  } catch {
    return null;
  }
}

/**
 * Barra a entrada de mais uma pessoa quando os assentos contratados acabaram (backlog 489).
 *
 * A tela de licença já mostrava "novos convites bloqueados", mas quem mostra não é quem decide: sem
 * esta conferência no servidor, o cadastro entrava do mesmo jeito e o escritório passava do plano
 * sem perceber. Chamar antes de criar alguém ou de reativar quem estava desligado. Sem licença
 * gravada, não há limite a aplicar e a função deixa passar.
 */
export async function exigirAssentoLivre(c: pg.PoolClient): Promise<void> {
  // A trava vem antes da contagem, e não é zelo exagerado: contar e depois inserir é duas coisas,
  // e entre elas cabe outro pedido. Com um assento sobrando, dois cadastros ao mesmo tempo contavam
  // o mesmo número, os dois passavam, e o escritório terminava acima do plano — exatamente o engano
  // que a régua de cobrança já tinha ensinado (reservar antes, não conferir antes).
  //
  // A trava é por escritório e vale até o fim da transação, que é onde o cadastro acontece: o
  // segundo pedido espera o primeiro terminar e então conta já com ele. Escritórios diferentes não
  // se atrapalham, porque a chave inclui o escritório.
  await c.query(`select pg_advisory_xact_lock(hashtext('assentos:' || app.tenant_atual()::text))`);

  const lic = (await c.query<{
    plano: PlanoLicenca; assentos: number; valida_ate: string | null; situacao: string; recursos: Record<string, boolean> | null;
    chave_offline: string | null;
  }>('select plano, assentos, valida_ate::text valida_ate, situacao, recursos, chave_offline from app.licencas limit 1')).rows[0];
  // Linha sem chave não é licença: ela nasce quando o sócio liga a telemetria, ajusta um recurso ou
  // usa a indicação, e vem com os 10 assentos do valor padrão da tabela. Contar esses assentos
  // travava convites de um escritório maior que nunca ativou plano nenhum.
  if (!lic || !lic.chave_offline) return;
  const ativos = (await c.query<{ n: number }>('select count(*)::int n from app.usuarios where ativo')).rows[0]!.n;
  const hoje = (await c.query<{ d: string }>(
    'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = app.tenant_atual()')).rows[0]!.d;
  const av = avaliarLicenca(lic, ativos, hoje);
  if (!av.podeConvidar) {
    throw new ErroAssentos(
      av.situacao === 'expirada'
        ? 'A licença está vencida, então não dá para incluir mais ninguém na equipe. Renove em Licença e plano; os dados seguem acessíveis para consulta.'
        : `O plano contratado tem ${lic.assentos} assento(s) e o escritório já usa ${ativos}. `
          + 'Para incluir mais alguém, aumente o plano em Licença e plano ou desligue quem não usa mais o SciAdv.',
    );
  }
}

/**
 * O recurso do plano vale para este escritório? Para quem roda fora da requisição (serviços e
 * rotinas, que usam comoSistema e por isso filtram o escritório à mão). Sem licença gravada, vale.
 */
export async function recursoDoPlanoAtivo(c: pg.PoolClient, escritorioId: string, recurso: RecursoPlano): Promise<boolean> {
  const lic = (await c.query<{
    plano: PlanoLicenca; assentos: number; valida_ate: string | null; situacao: string; recursos: Record<string, boolean> | null;
  }>('select plano, assentos, valida_ate::text valida_ate, situacao, recursos from app.licencas where escritorio_id = $1', [escritorioId])).rows[0];
  if (!lic) return true;
  const ativos = (await c.query<{ n: number }>('select count(*)::int n from app.usuarios where ativo and escritorio_id = $1', [escritorioId])).rows[0]!.n;
  const hoje = (await c.query<{ d: string }>(
    'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = $1', [escritorioId])).rows[0]?.d
    ?? new Date().toISOString().slice(0, 10);
  return avaliarLicenca(lic, ativos, hoje).recursosAtivos[recurso] === true;
}

/** Assentos esgotados: quem chama transforma em resposta para a tela. */
export class ErroAssentos extends Error {}

/** Avalia licença, assentos, validade e recursos efetivos do plano (backlog 489 e 494). */
export function avaliarLicenca(
  licenca: {
    plano: PlanoLicenca;
    assentos: number;
    valida_ate: string | null;
    situacao: string;
    recursos: Record<string, boolean> | null;
  },
  usuariosAtivos: number,
  hojeIso: string,
) {
  const diasRestantes = licenca.valida_ate
    ? Math.floor((Date.parse(`${licenca.valida_ate}T12:00:00Z`) - Date.parse(`${hojeIso}T12:00:00Z`)) / 86_400_000)
    : null;
  const expirada = diasRestantes !== null && diasRestantes < 0;
  const excedeuAssentos = usuariosAtivos > licenca.assentos;
  const situacaoEfetiva = expirada ? 'expirada' : licenca.situacao;

  // O ajuste do escritório só desliga o que o plano inclui; ligar o que o plano não tem não passa
  // por aqui. Antes, o sócio do plano essencial mandava { ia: true } e o RecursoGuard liberava.
  const base = { ...RECURSOS_POR_PLANO[licenca.plano] };
  if (licenca.recursos) {
    for (const r of RECURSOS_PLANO) {
      if (licenca.recursos[r] === false) base[r] = false;
    }
  }

  let aviso: string | null = null;
  if (expirada) {
    aviso = 'A licença está vencida. Renove com uma nova chave de ativação; seus dados continuam seguros e acessíveis para consulta.';
  } else if (diasRestantes !== null && diasRestantes <= 15) {
    aviso = `A licença vence em ${diasRestantes} dia(s). Providencie a renovação para evitar interrupção de convites.`;
  } else if (excedeuAssentos) {
    aviso = `O escritório tem ${usuariosAtivos} usuário(s) ativo(s) para ${licenca.assentos} assento(s) contratado(s). Novos convites ficam bloqueados até ajustar o plano.`;
  }

  return {
    plano: licenca.plano,
    situacao: situacaoEfetiva,
    assentosContratados: licenca.assentos,
    assentosUsados: usuariosAtivos,
    excedeuAssentos,
    podeConvidar: !expirada && usuariosAtivos < licenca.assentos && situacaoEfetiva !== 'suspensa',
    validaAte: licenca.valida_ate,
    diasRestantes,
    aviso,
    recursosAtivos: base,
  };
}

export const EXPLICACAO_TELEMETRIA = {
  enviado: [
    'Versão do SciAdv e sistema operacional do servidor',
    'Contagens agregadas (número de rotinas executadas e taxa de erro técnico)',
    'Tempo médio de resposta de rotinas de captura (sem conteúdo)',
  ],
  nuncaEnviado: [
    'Nomes, CPFs, CNPJs, e-mails ou telefones de clientes e partes',
    'Números CNJ, teor de intimações, peças, documentos ou anotações',
    'Valores financeiros, honorários, senhas ou chaves de API',
  ],
} as const;

export interface ItemLojaIntegracao {
  id: string;
  nome: string;
  categoria: string;
  descricao: string;
  precisaContaTerceiro: boolean;
  ondeConfigurar: string;
}

export const CATALOGO_INTEGRACOES: readonly ItemLojaIntegracao[] = [
  { id: 'djen', nome: 'DJEN / CNJ (Intimações)', categoria: 'Tribunais', descricao: 'Captura automática de publicações pelas OABs monitoradas.', precisaContaTerceiro: false, ondeConfigurar: '/configuracoes' },
  { id: 'datajud', nome: 'DataJud / CNJ (Andamentos)', categoria: 'Tribunais', descricao: 'Atualização de andamentos e data de ajuizamento dos processos.', precisaContaTerceiro: false, ondeConfigurar: '/processos' },
  { id: 'email', nome: 'E-mail do escritório (SMTP)', categoria: 'Comunicação', descricao: 'Resumo diário, avisos e cobranças com a marca do escritório.', precisaContaTerceiro: true, ondeConfigurar: '/configuracoes' },
  { id: 'asaas', nome: 'Asaas (Boletos e PIX)', categoria: 'Financeiro', descricao: 'Emissão de boletos/PIX e baixa automática ao receber.', precisaContaTerceiro: true, ondeConfigurar: '/configuracoes' },
  { id: 'zapsign', nome: 'ZapSign (Assinatura externa)', categoria: 'Documentos', descricao: 'Envio de contratos para assinatura via ZapSign (alternativa à assinatura própria).', precisaContaTerceiro: true, ondeConfigurar: '/configuracoes' },
  { id: 'whatsapp', nome: 'WhatsApp Business (Meta)', categoria: 'Atendimento', descricao: 'Recebimento de mensagens de clientes e avisos pelo WhatsApp oficial.', precisaContaTerceiro: true, ondeConfigurar: '/configuracoes' },
  { id: 'chat_equipe', nome: 'Slack e Microsoft Teams', categoria: 'Equipe', descricao: 'Envio de alertas críticos e altos diretamente para canais da equipe.', precisaContaTerceiro: true, ondeConfigurar: '/equipe?aba=integracoes' },
  { id: 'webhooks', nome: 'Webhooks e API pública (Zapier / Make)', categoria: 'Automação', descricao: 'Eventos assinados e documentação OpenAPI para automações.', precisaContaTerceiro: false, ondeConfigurar: '/integracoes/api' },
] as const;

/**
 * Detecta dados pessoais/processuais no texto antes de publicar modelo ou tese na comunidade (499):
 * impede vazamento acidental de CPF, CNPJ, número CNJ ou e-mail de cliente.
 */
export function detectarDadosPessoaisNoTexto(conteudo: string): string[] {
  const achados: string[] = [];
  if (/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.test(conteudo)) achados.push('CPF');
  if (/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/.test(conteudo)) achados.push('CNPJ');
  if (/\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/.test(conteudo)) achados.push('número CNJ');
  if (/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(conteudo)) achados.push('e-mail');

  // Sem pontuação também é dado de cliente. Quem copia de um sistema antigo, de um PDF ou de uma
  // planilha traz "12345678909" em vez de "123.456.789-09", e as buscas acima deixavam passar — um
  // modelo publicado assim ia para todos os escritórios depois da curadoria.
  //
  // Aqui o dígito verificador é obrigatório, e não enfeite: 11 dígitos seguidos também é um celular
  // com DDD, e barrar todo número de 11 dígitos impediria a publicação de modelos que falam de
  // telefone. Um telefone quase nunca passa no dígito de CPF.
  for (const seq of conteudo.match(/\b\d{11}\b|\b\d{14}\b/g) ?? []) {
    if (!documentoValido(seq)) continue;
    const qual = seq.length === 11 ? 'CPF' : 'CNPJ';
    if (!achados.includes(qual)) achados.push(qual);
  }
  // O CNJ sem pontuação tem 20 dígitos e dígito verificador próprio (módulo 97).
  for (const seq of conteudo.match(/\b\d{20}\b/g) ?? []) {
    const corpo = `${seq.slice(0, 7)}${seq.slice(9)}00`;
    if (98n - (BigInt(corpo) % 97n) !== BigInt(seq.slice(7, 9))) continue;
    if (!achados.includes('número CNJ')) achados.push('número CNJ');
  }
  return achados;
}
