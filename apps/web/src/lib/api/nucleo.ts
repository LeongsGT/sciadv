import 'server-only';
import type { DadosPortal } from './tipos';
import { cookies, headers } from 'next/headers';
import { acessoExterno, aparelho } from '../origem';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';

// Cliente da API, usado só no servidor (Server Components e Server Actions).
// A sessão de login fica no cookie httpOnly COOKIE_SESSAO e vai para a API como Bearer.

export const COOKIE_SESSAO = 'sciadv_sessao';
/** Passe curto entre o Google/Microsoft e o código de verificação em duas etapas. */
export const COOKIE_PASSE = 'sciadv_passe';

// Lido a cada chamada: no app de desktop a porta da API muda a cada abertura.
const apiUrl = () => process.env.SCIADV_API_URL ?? 'http://127.0.0.1:3001';

/** Marca o pedido como "de fora do escritório" para a API (ver lib/origem.ts). */
async function origem(): Promise<Record<string, string>> {
  try {
    const h = await headers();
    return { ...aparelho(h), ...(acessoExterno(h) ? { 'x-sciadv-externo': '1' } : {}) };
  } catch {
    return {}; // fora de um pedido (não acontece nas telas)
  }
}

export class ErroApi extends Error {
  constructor(mensagem: string, readonly status: number) {
    super(mensagem);
  }
}

export async function chamar<T>(metodo: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', caminho: string, corpo?: unknown): Promise<T> {
  // Leituras são sempre do momento da requisição. Sem isto, o build pré-renderiza a
  // página e grava no HTML o resultado (ou o erro) da chamada feita durante o build.
  if (metodo === 'GET') await connection();
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) redirect('/entrar');

  let resposta: Response;
  try {
    resposta = await fetch(`${apiUrl()}${caminho}`, {
      method: metodo,
      headers: { authorization: `Bearer ${token}`, ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}), ...(await origem()) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new ErroApi('O serviço de dados do SciAdv não respondeu. Feche e abra o SciAdv de novo.', 0);
  }
  if (resposta.status === 401) {
    const motivo = ((await resposta.json().catch(() => null)) as { message?: string } | null)?.message ?? '';
    redirect(/fora do escritório/.test(motivo) ? `/entrar?fora=${encodeURIComponent(motivo)}` : '/entrar?expirou=1');
  }
  const json = (await resposta.json().catch(() => null)) as { message?: string | string[] } | null;
  if (!resposta.ok) {
    const msg = Array.isArray(json?.message) ? json.message.join(' ') : json?.message;
    throw new ErroApi(msg ?? `Erro ${resposta.status}`, resposta.status);
  }
  return json as T;
}

/** Arquivo de documento, repassado da API com a sessão do usuário (rota /documentos/[id]). */
/** Arquivo de uma versão anterior do documento (backlog 163). */
export async function baixarVersao(id: string, versao: string): Promise<Response> {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return new Response('Sessão expirada. Entre de novo no SciAdv.', { status: 401 });
  try {
    return await fetch(`${apiUrl()}/documento/${encodeURIComponent(id)}/versoes/${encodeURIComponent(versao)}/arquivo`, { headers: { authorization: `Bearer ${token}`, ...(await origem()) }, cache: 'no-store' });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Página endireitada e CSV de tabela do OCR (backlog 426): só os caminhos conhecidos passam. */
export async function baixarOcr(id: string, parte: string): Promise<Response> {
  if (!/^(pagina\/\d{1,3}|tabelas\/\d{1,3}\/csv)$/.test(parte)) return new Response('Caminho inválido.', { status: 404 });
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return new Response('Sessão expirada. Entre de novo no SciAdv.', { status: 401 });
  try {
    return await fetch(`${apiUrl()}/documento/${encodeURIComponent(id)}/ocr/${parte}`, { headers: { authorization: `Bearer ${token}`, ...(await origem()) }, cache: 'no-store' });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

export async function baixarDocumento(id: string): Promise<Response> {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return new Response('Sessão expirada. Entre de novo no SciAdv.', { status: 401 });
  try {
    return await fetch(`${apiUrl()}/documentos/${encodeURIComponent(id)}/arquivo`, { headers: { authorization: `Bearer ${token}`, ...(await origem()) }, cache: 'no-store' });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Fatura no formato do cliente corporativo: LEDES ou planilha (backlog 388). */
export async function baixarFatura(consulta: string): Promise<Response> {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return new Response('Sessão expirada. Entre de novo no SciAdv.', { status: 401 });
  try {
    return await fetch(`${apiUrl()}/faturas/arquivo?${consulta}`, { headers: { authorization: `Bearer ${token}`, ...(await origem()) }, cache: 'no-store' });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Exportação da auditoria com os hashes (backlog 273). */
export async function baixarAuditoria(consulta: string): Promise<Response> {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return new Response('Sessão expirada. Entre de novo no SciAdv.', { status: 401 });
  try {
    return await fetch(`${apiUrl()}/auditoria/exportar?${consulta}`, { headers: { authorization: `Bearer ${token}`, ...(await origem()) }, cache: 'no-store' });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Boleto anexado a uma conta a pagar (backlog 251). */
export async function baixarBoleto(id: string): Promise<Response> {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return new Response('Sessão expirada. Entre de novo no SciAdv.', { status: 401 });
  try {
    return await fetch(`${apiUrl()}/financeiro/lancamentos/${encodeURIComponent(id)}/boleto`, { headers: { authorization: `Bearer ${token}`, ...(await origem()) }, cache: 'no-store' });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Planilha do relatório de processos (binário, repassado como download). */
export async function baixarPlanilhaProcessos(consultaUrl: string): Promise<Response> {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return new Response('Sessão expirada. Entre de novo no SciAdv.', { status: 401 });
  try {
    return await fetch(`${apiUrl()}/relatorios/processos.xlsx?${consultaUrl}`, { headers: { authorization: `Bearer ${token}`, ...(await origem()) }, cache: 'no-store' });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Repassa um download da API (zip, planilha) para o navegador, ou a mensagem de erro em texto. */
export async function repassarDownload(r: Response): Promise<Response> {
  if (!r.ok) {
    const json = (await r.json().catch(() => null)) as { message?: string } | null;
    return new Response(json?.message ?? `Não foi possível gerar o arquivo (erro ${r.status}).`, { status: r.status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  const cabecalhos = new Headers({ 'cache-control': 'private, no-store' });
  for (const h of ['content-type', 'content-length', 'content-disposition']) {
    const v = r.headers.get(h);
    if (v) cabecalhos.set(h, v);
  }
  return new Response(r.body, { status: 200, headers: cabecalhos });
}

/** Erro de tela para o registro da API (sem sessão: pode acontecer na tela de entrada). */
export async function registrarErroNaApi(corpo: object): Promise<void> {
  await fetch(`${apiUrl()}/diagnostico/erro`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo), cache: 'no-store',
    signal: AbortSignal.timeout(3000),
  });
}

/** Arquivo binário da API com a sessão (planilhas). */
export async function baixarDaApi(caminho: string): Promise<Response> {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return new Response('Sessão expirada. Entre de novo no SciAdv.', { status: 401 });
  try {
    return await fetch(`${apiUrl()}${caminho}`, { headers: { authorization: `Bearer ${token}`, ...(await origem()) }, cache: 'no-store' });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Envia JSON para a API com a sessão e devolve a resposta como veio (modo offline do desktop). */
export async function postarNaApi(caminho: string, corpo: unknown): Promise<Response> {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return Response.json({ message: 'Sessão expirada. Entre de novo no SciAdv.' }, { status: 401 });
  try {
    const r = await fetch(`${apiUrl()}${caminho}`, {
      method: 'POST', cache: 'no-store', body: JSON.stringify(corpo),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(await origem()) },
    });
    const cabecalhos: Record<string, string> = { 'content-type': r.headers.get('content-type') ?? 'application/json' };
    const disposicao = r.headers.get('content-disposition');
    if (disposicao) cabecalhos['content-disposition'] = disposicao;
    return new Response(r.body, { status: r.status, headers: cabecalhos });
  } catch {
    return Response.json({ message: 'O serviço de dados do SciAdv não respondeu.' }, { status: 503 });
  }
}

/** Documento compartilhado no portal do cliente (sem sessão: vale o link). */
export async function documentoDoPortal(token: string, id: string): Promise<Response> {
  try {
    return await fetch(`${apiUrl()}/portal/${encodeURIComponent(token)}/documentos/${encodeURIComponent(id)}`, { cache: 'no-store' });
  } catch {
    return new Response('O serviço do escritório não respondeu.', { status: 503 });
  }
}

/** Logo do escritório no portal do cliente (backlog 455, sem sessão: vale o link). */
export async function logoDoPortal(token: string): Promise<Response> {
  try {
    return await fetch(`${apiUrl()}/portal/${encodeURIComponent(token)}/logo`, { cache: 'no-store' });
  } catch {
    return new Response('O serviço do escritório não respondeu.', { status: 503 });
  }
}

/** Agenda iCal pelo token do link (sem sessão). */
export async function buscarIcal(token: string): Promise<Response> {
  try {
    return await fetch(`${apiUrl()}/ical/${encodeURIComponent(token)}`, { cache: 'no-store' });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Chamadas sem sessão (primeiro acesso e convite). */
async function publico<T>(metodo: 'GET' | 'POST', caminho: string, corpo?: unknown): Promise<T> {
  if (metodo === 'GET') await connection();
  let resposta: Response;
  try {
    resposta = await fetch(`${apiUrl()}${caminho}`, {
      method: metodo, cache: 'no-store',
      headers: { ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}), ...(await origem()) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
  } catch {
    throw new ErroApi('O serviço de dados do SciAdv não respondeu. Feche e abra o SciAdv de novo.', 0);
  }
  const json = (await resposta.json().catch(() => null)) as { message?: string | string[] } | null;
  if (!resposta.ok) {
    const msg = Array.isArray(json?.message) ? json.message.join(' ') : json?.message;
    throw new ErroApi(msg ?? `Erro ${resposta.status}`, resposta.status);
  }
  return json as T;
}

export const apiPublica = {
  situacao: () => publico<{ podeCriarEscritorio: boolean; podePedirAcesso?: boolean; demonstracaoAtiva: boolean }>('GET', '/onboarding/situacao'),
  pedirAcesso: (corpo: { nome?: string; email?: string; senha: string }) => publico<{ ok: true; mensagem: string }>('POST', '/onboarding/pedido-acesso', corpo),
  criarEscritorio: (corpo: object) => publico<{ token: string }>('POST', '/onboarding/escritorio', corpo),
  copiasNovas: (corpo: object) => publico<{ destino: string; copias: { nome: string; tamanho: number; em: string }[] }>('POST', '/onboarding/copias', corpo),
  trazerNova: (corpo: object) => publico<{ ok: true }>('POST', '/onboarding/trazer', corpo),
  trazerNovaSituacao: () => publico<{ etapa: string; ok: boolean | null; erro: string | null; documentos: number | null; concluidoEm: string | null } | null>('GET', '/onboarding/trazer'),
  aceitarConvite: (corpo: object) => publico<{ token: string }>('POST', '/auth/convite', corpo),
  portal: (token: string) => publico<DadosPortal>('GET', `/portal/${encodeURIComponent(token)}`),
  conversaPortal: (token: string) => publico<{ mensagens: { id: string; direcao: 'entrada' | 'saida'; texto: string; criado_em: string; numero_cnj: string | null; autor: string | null }[]; enviados: { id: string; nome: string; criado_em: string }[] }>('GET', `/portal/${encodeURIComponent(token)}/conversa`),
  mensagemPortal: (token: string, corpo: { texto: string; processoId?: string }) => publico<{ id: string }>('POST', `/portal/${encodeURIComponent(token)}/mensagens`, corpo),
  documentoPortal: (token: string, corpo: object) => publico<{ id: string; pedidoConcluido: boolean }>('POST', `/portal/${encodeURIComponent(token)}/documentos`, corpo),
  pedidosPortal: (token: string) => publico<{ id: string; titulo: string; prazo: string | null; numero_cnj: string | null; itens: { id: string; descricao: string; recebido: boolean }[] }[]>('GET', `/portal/${encodeURIComponent(token)}/pedidos`),
  // Cliente empresa (backlog 389, 394 e 398): o portal da empresa e o canal de denúncia.
  portalEmpresa: (token: string) =>
    publico<{
      empresa: boolean;
      prazoCombinado?: { tipo: string; horasResposta: number; horasEntrega: number | null; demandas: number; respondidas: number; respondidasNoPrazo: number; entregues: number; entreguesNoPrazo: number }[];
      demandas?: { id: string; tipo: string; titulo: string; estado: string; prazo: string | null; solicitante: string | null; criado_em: string; primeira_resposta_em: string | null; entregue_em: string | null; responsavel: string | null }[];
      aprovacoes?: { id: string; tipo: string; titulo: string; justificativa: string | null; valor: number | null; prazo: string | null; estado: string; pedida_em: string; decidida_em: string | null; resposta: string | null; numero_cnj: string | null }[];
      orcamentos?: { id: string; titulo: string; estado: string; horasPrevistas: number | null; valorPrevisto: number | null; avisoPct: number; horasFeitas: number; numero_cnj: string | null }[];
      contingencia?: { mapa: Record<string, string>; provisiona: string[]; faixas: { risco: string; rotulo: string; provisiona: boolean; processos: number; valor: number }[] };
    }>('GET', `/portal/${encodeURIComponent(token)}/empresa`),
  decidirAprovacaoPortal: (token: string, id: string, corpo: object) =>
    publico<{ ok: true; recado: string }>('POST', `/portal/${encodeURIComponent(token)}/aprovacoes/${encodeURIComponent(id)}`, corpo),
  canalDenuncia: (token: string) =>
    publico<{ nome: string; aceitaAnonima: boolean; texto: string | null; escritorio: string }>('GET', `/publico/denuncia/${encodeURIComponent(token)}`),
  denunciar: (token: string, corpo: object) =>
    publico<{ protocolo: string; recado: string }>('POST', `/publico/denuncia/${encodeURIComponent(token)}`, corpo),
  acompanharDenuncia: (token: string, protocolo: string) =>
    publico<{ estado: string; recebida_em: string; retorno: string | null }>('POST', `/publico/denuncia/${encodeURIComponent(token)}/acompanhar`, { protocolo }),
  especificacaoApi: () => publico<import('./integracoes3').EspecificacaoApi>('GET', '/v1/openapi.json'),
  boletim: (token: string) => publico<{ nome: string; escritorio: string; recebe: boolean }>('GET', `/publico/boletim/${encodeURIComponent(token)}`),
  sairDoBoletim: (token: string) => publico<{ ok: true }>('POST', `/publico/boletim/${encodeURIComponent(token)}/sair`, {}),
  boletimPortal: (token: string, receber: boolean) => publico<{ receber: boolean }>('POST', `/portal/${encodeURIComponent(token)}/boletim`, { receber }),
  preCadastro: (token: string) => publico<{ escritorio: string; nome: string | null; enviado: boolean }>('GET', `/publico/pre-cadastro/${encodeURIComponent(token)}`),
  enviarPreCadastro: (token: string, corpo: object) => publico<{ ok: true; escritorio: string }>('POST', `/publico/pre-cadastro/${encodeURIComponent(token)}`, corpo),
  proposta: (token: string) => publico<{
    id: string; escritorio: string; titulo: string; pessoa: string; opcoes: import('./atendimento').OpcaoProposta[];
    validade: string; estado: string; opcao_aceita: number | null; vencida: boolean;
  }>('GET', `/publico/proposta/${encodeURIComponent(token)}`),
  responderProposta: (token: string, corpo: { aceita: boolean; opcao?: number; motivo?: string }) =>
    publico<{ ok: true; aceita: boolean }>('POST', `/publico/proposta/${encodeURIComponent(token)}`, corpo),
  notaAtendimento: (token: string) => publico<{ escritorio: string; respondida: boolean }>('GET', `/publico/avaliar/${encodeURIComponent(token)}`),
  darNotaAtendimento: (token: string, corpo: { nota: number; comentario?: string }) =>
    publico<{ ok: true }>('POST', `/publico/avaliar/${encodeURIComponent(token)}`, corpo),
  avaliacao: (token: string) => publico<{ escritorio: string; respondida: boolean }>('GET', `/publico/avaliacao/${encodeURIComponent(token)}`),
  avaliar: (token: string, corpo: { nota: number; comentario?: string }) => publico<{ ok: true }>('POST', `/publico/avaliacao/${encodeURIComponent(token)}`, corpo),
  paginaEscritorio: (slug: string) => publico<{ nome: string; cidade: string | null; uf: string | null; apresentacao: string | null; areas: string | null; advogados: { id: string; nome: string; titulo: string; duracao_min: number; modalidade: string }[] }>('GET', `/publico/escritorio/${encodeURIComponent(slug)}`),
  horariosEscritorio: (slug: string, usuario: string) => publico<{ advogado: string; titulo: string; duracao: number; modalidade: string; horarios: string[] }>('GET', `/publico/escritorio/${encodeURIComponent(slug)}/horarios?usuario=${encodeURIComponent(usuario)}`),
  contatoEscritorio: (slug: string, corpo: object) => publico<{ ok: true }>('POST', `/publico/escritorio/${encodeURIComponent(slug)}/contato`, corpo),
  agendarEscritorio: (slug: string, corpo: object) => publico<{ ok: true; horario: string; advogado: string }>('POST', `/publico/escritorio/${encodeURIComponent(slug)}/agendar`, corpo),
  provedoresLogin: () => publico<{ escritorio_id: string; escritorio: string; provedor: 'google' | 'microsoft' }[]>('GET', '/auth/externo/provedores'),
  loginExternoInicio: (corpo: object) => publico<{ url: string }>('POST', '/auth/externo/inicio', corpo),
  loginExternoRetorno: (corpo: object) => publico<{ token?: string; precisaCodigo?: boolean; passe?: string }>('POST', '/auth/externo/retorno', corpo),
  loginExternoCodigo: (corpo: object) => publico<{ token: string }>('POST', '/auth/externo/codigo', corpo),
  loginExternoChave: (corpo: object) => publico<object>('POST', '/auth/externo/chave', corpo),
  // Assinatura própria do SciAdv e validação pública (backlog 420).
  abrirAssinatura: (token: string) => publico<{
    escritorio: { nome: string; cidade: string | null; uf: string | null };
    documento: { id: string; nome: string; descricao: string | null; sha256: string };
    assinatura: { id: string; status: string; assinado_em: string | null; criado_em: string; codigo_validacao: string | null };
    signatario: {
      id: string; nome: string; ordem: number; estado: string; exige_documento: boolean;
      expira_em: string; vencido: boolean; assinado_em: string | null; recusado_em: string | null; recusa_motivo: string | null;
    };
    signatarios: { nome: string; ordem: number; estado: string; assinado_em: string | null }[];
  }>('GET', `/assinar/${encodeURIComponent(token)}`),
  aceitarAssinatura: (token: string, corpo: { documento?: string; rubrica?: string }) =>
    publico<{ ok: true; concluida: boolean; codigoValidacao: string | null }>('POST', `/assinar/${encodeURIComponent(token)}/aceitar`, corpo),
  recusarAssinatura: (token: string, corpo: { motivo: string }) =>
    publico<{ ok: true }>('POST', `/assinar/${encodeURIComponent(token)}/recusar`, corpo),
  validarDocumento: (codigo: string) => publico<{
    codigo: string; emitido_em: string; sha256: string; conferencias: number;
    revogado_em: string | null; revogado_motivo: string | null; integro: boolean | null;
    mostrar_signatarios: boolean;
    escritorio: { nome: string; cidade: string | null; uf: string | null };
    signatarios: { nome: string; assinado_em: string }[] | null;
  }>('GET', `/validar/${encodeURIComponent(codigo)}`),
  conferirValidacaoDocumento: (codigo: string, corpo: { sha256?: string; arquivoBase64?: string }) => publico<{
    codigo: string; emitido_em: string; sha256: string; conferencias: number;
    revogado_em: string | null; revogado_motivo: string | null; integro: boolean | null;
    mostrar_signatarios: boolean;
    escritorio: { nome: string; cidade: string | null; uf: string | null };
    signatarios: { nome: string; assinado_em: string }[] | null;
  }>('POST', `/validar/${encodeURIComponent(codigo)}/conferir`, corpo),
  docLinkInfo: (token: string) => publico<{
    id: string; destinatario: string | null; exige_senha: boolean; expira_em: string; vencido: boolean; revogado: boolean;
    escritorio: { nome: string; cidade: string | null; uf: string | null };
    documento: { nome: string; descricao: string | null; mime_type: string; tamanho_bytes: number };
  }>('GET', `/doc-link/${encodeURIComponent(token)}`),
};

/** Abre o arquivo de um link público de documento com prazo e senha (backlog 434). */
export async function abrirDocLink(token: string, corpo: { senha?: string; quem?: string }): Promise<Response> {
  try {
    return await fetch(`${apiUrl()}/doc-link/${encodeURIComponent(token)}/abrir`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await origem()) },
      body: JSON.stringify(corpo),
      cache: 'no-store',
    });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Exportação organizada de um processo em ZIP (backlog 433). */
export async function baixarExportacaoProcesso(id: string): Promise<Response> {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return new Response('Sessão expirada. Entre de novo no SciAdv.', { status: 401 });
  try {
    return await fetch(`${apiUrl()}/exportacao/processos/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${token}`, ...(await origem()) },
      cache: 'no-store',
    });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Arquivo PDF da página aberta de assinatura (sem sessão; vale o token do link). */
export async function baixarArquivoAssinatura(token: string): Promise<Response> {
  try {
    return await fetch(`${apiUrl()}/assinar/${encodeURIComponent(token)}/arquivo`, { headers: await origem(), cache: 'no-store' });
  } catch {
    return new Response('O serviço de dados do SciAdv não respondeu.', { status: 503 });
  }
}

/** Login: não usa sessão. Devolve o token ou lança ErroApi com a mensagem para a tela. */
export async function entrarNaApi(email: string, senha: string, codigo?: string, extra: { assercao?: unknown; origem?: string } = {}): Promise<{ token?: string; precisaCodigo?: boolean; codigo?: boolean; passkey?: object | null }> {
  let resposta: Response;
  try {
    resposta = await fetch(`${apiUrl()}/auth/entrar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(await origem()) },
      body: JSON.stringify({ email, senha, codigo, ...extra }),
      cache: 'no-store',
    });
  } catch {
    throw new ErroApi('O serviço de dados do SciAdv não respondeu. Feche e abra o SciAdv de novo.', 0);
  }
  const json = (await resposta.json().catch(() => null)) as { token?: string; precisaCodigo?: boolean; codigo?: boolean; passkey?: object | null; message?: string } | null;
  if (resposta.ok && json?.precisaCodigo) return { precisaCodigo: true, codigo: json.codigo ?? true, passkey: json.passkey ?? null };
  if (!resposta.ok || !json?.token) throw new ErroApi(json?.message ?? 'Não foi possível entrar.', resposta.status);
  return { token: json.token };
}


export const consulta = (f: Record<string, string | undefined>) => new URLSearchParams(Object.entries(f).filter((x): x is [string, string] => !!x[1])).toString();
