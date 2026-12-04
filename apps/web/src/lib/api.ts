import 'server-only';
import { cookies, headers } from 'next/headers';
import { acessoExterno, aparelho } from './origem';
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

async function chamar<T>(metodo: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', caminho: string, corpo?: unknown): Promise<T> {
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

export async function baixarDocumento(id: string): Promise<Response> {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  if (!token) return new Response('Sessão expirada. Entre de novo no SciAdv.', { status: 401 });
  try {
    return await fetch(`${apiUrl()}/documentos/${encodeURIComponent(id)}/arquivo`, { headers: { authorization: `Bearer ${token}`, ...(await origem()) }, cache: 'no-store' });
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
  situacao: () => publico<{ podeCriarEscritorio: boolean; demonstracaoAtiva: boolean }>('GET', '/onboarding/situacao'),
  criarEscritorio: (corpo: object) => publico<{ token: string }>('POST', '/onboarding/escritorio', corpo),
  copiasNovas: (corpo: object) => publico<{ destino: string; copias: { nome: string; tamanho: number; em: string }[] }>('POST', '/onboarding/copias', corpo),
  trazerNova: (corpo: object) => publico<{ ok: true }>('POST', '/onboarding/trazer', corpo),
  trazerNovaSituacao: () => publico<{ etapa: string; ok: boolean | null; erro: string | null; documentos: number | null; concluidoEm: string | null } | null>('GET', '/onboarding/trazer'),
  aceitarConvite: (corpo: object) => publico<{ token: string }>('POST', '/auth/convite', corpo),
  portal: (token: string) => publico<DadosPortal>('GET', `/portal/${encodeURIComponent(token)}`),
  conversaPortal: (token: string) => publico<{ mensagens: { id: string; direcao: 'entrada' | 'saida'; texto: string; criado_em: string; numero_cnj: string | null; autor: string | null }[]; enviados: { id: string; nome: string; criado_em: string }[] }>('GET', `/portal/${encodeURIComponent(token)}/conversa`),
  mensagemPortal: (token: string, corpo: { texto: string; processoId?: string }) => publico<{ id: string }>('POST', `/portal/${encodeURIComponent(token)}/mensagens`, corpo),
  documentoPortal: (token: string, corpo: object) => publico<{ id: string }>('POST', `/portal/${encodeURIComponent(token)}/documentos`, corpo),
  preCadastro: (token: string) => publico<{ escritorio: string; nome: string | null; enviado: boolean }>('GET', `/publico/pre-cadastro/${encodeURIComponent(token)}`),
  enviarPreCadastro: (token: string, corpo: object) => publico<{ ok: true; escritorio: string }>('POST', `/publico/pre-cadastro/${encodeURIComponent(token)}`, corpo),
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
};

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

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------

export type Papel = 'socio_admin' | 'coordenador' | 'associado' | 'estagiario';

export type Permissao = 'financeiro' | 'dar_baixa' | 'triar_intimacoes' | 'excluir' | 'sigilo' | 'auditoria' | 'relatorios';
export interface PainelPessoa {
  id: string; nome: string; papel: Papel; cumpridos: number; no_prazo: number; abertos: number; vencidos: number;
  tarefas_concluidas: number; tarefas_atrasadas: number; processos: number;
}
export interface Painel {
  hoje: string; de: string; ate: string; intimacoes: number; pessoas: PainelPessoa[];
  areas: { area: string; ativos: number; valor_causa: string; provisionado: string; novos: number; encerrados: number }[];
  risco: { risco: string; processos: number; provisionado: string }[];
}
export interface LinhaExito { nome: string; favoravel: number; parcial: number; desfavoravel: number; acordo: number; outros: number; total: number; taxa: number | null }
export interface Exito { de: string | null; ate: string | null; area: LinhaExito[]; vara: LinhaExito[]; juiz: LinhaExito[] }
export interface RelatorioProcessos {
  escritorio: string; hoje: string; cliente: { nome: string; documento: string | null } | null;
  linhas: {
    id: string; cliente: string; numero_cnj: string; classe: string | null; assunto: string | null; area: string | null; tribunal: string | null;
    orgao_julgador: string | null; juiz: string | null; fase: string | null; status: string; responsavel: string | null; valor_causa: string | null;
    risco: string | null; valor_provisionado: string | null; parte_contraria: string | null; ultimo_andamento: string | null;
    ultimo_andamento_em: string | null; proximo_prazo: string | null; proximo_prazo_em: string | null; resultado: string | null;
    encerrado_em: string | null; criado_em: string; chance_exito?: number | null;
  }[];
  resumo?: ResumoCarteira;
}
export interface ResumoCarteira {
  total: number; emAndamento: number; encerrados: number; valorCausas: number; provisaoTotal: number;
  porRisco: { risco: string | null; processos: number; provisao: number }[];
  porArea: { nome: string | null; processos: number }[];
  porTribunal: { nome: string | null; processos: number }[];
  maioresProvisoes: { cliente: string; numero_cnj: string; valor: number }[];
  periodo: { de: string; ate: string; novos: number; encerrados: number } | null;
}
const consulta = (f: Record<string, string | undefined>) => new URLSearchParams(Object.entries(f).filter((x): x is [string, string] => !!x[1])).toString();
export interface MarcaImplantacao { situacao: 'feito' | 'testado' | 'dispensado'; observacao: string | null; marcado_em: string; por: string }
export interface Implantacao {
  passos: { id: string; titulo: string; descricao: string; automatico: boolean; feito: boolean; marca: MarcaImplantacao | null }[];
  validacoes: { chave: string; item: number; titulo: string; descricao: string; automatico: 'nao_configurado' | 'configurado' | 'testado' | null;
    marca: MarcaImplantacao | null; situacao: 'pendente' | 'configurado' | 'testado' | 'dispensado'; diasSemFalta?: number }[];
  progresso: { passos: number; totalPassos: number; validacoes: number; totalValidacoes: number };
  primeirosPassosConcluidos: boolean;
  demonstracao: { existe: boolean; ativa: boolean; ehEsta: boolean };
}
export interface Eu {
  id: string; nome: string; email: string; papel: Papel; escritorio: string;
  permissoes: Permissao[]; totpAtivo: boolean; senhaVencida: boolean; precisa2fa: boolean; inatividadeMinutos: number | null;
  tourConcluido: boolean;
  /** Termos de uso da versão atual ainda não aceitos (backlog 207). */
  termosPendentes?: boolean;
  /** Chaves de segurança cadastradas; somente leitura e fim do acesso temporário (backlog 139 e 140). */
  passkeys?: number; somenteLeitura?: boolean; acessoAte?: string | null; whatsapp?: string | null;
}
export interface RelatorioTitular {
  pessoa: { id: string; nome: string; eliminada: boolean };
  campos: { campo: string; rotulo: string; valor: string }[];
  processos: { id: string; numero: string; status: string; papel: string; encerrado_em: string | null }[];
  quantidades: Record<string, number>;
  guarda: { motivo: string; ate: string | null }[];
  solicitacoes: { id: string; tipo: string; status: string; recebida_em: string; prazo: string }[];
  podeEliminar: boolean;
}
export interface SolicitacaoTitular {
  id: string; pessoa_id: string | null; titular: string; tipo: string; descricao: string | null; canal: string | null;
  recebida_em: string; prazo: string; status: 'aberta' | 'atendida' | 'negada'; resposta: string | null; respondida_em: string | null;
  respondida_por_nome: string | null; atrasada: boolean;
}
export interface GuardaLgpd { anos: number | null; marcaDagua: boolean; processos: { id: string; numero: string; classe: string | null; encerrado: string; guarda_ate: string; documentos: number }[] }
export interface Ripd {
  escritorio: { nome: string; cnpj: string | null; cidade: string | null; uf: string | null; guarda_anos: number | null; marca_dagua: boolean; acesso_externo: string;
    exigir_2fa: boolean; senha_minima: number; senha_validade_dias: number | null; inatividade_minutos: number | null };
  volumes: Record<string, number>;
  servicos: { ia: boolean; email: boolean; asaas: boolean; zapsign: boolean; google: boolean; microsoft: boolean; push: boolean; copiaExterna: string | null; anexosS3: boolean };
  hospedado: boolean; geradoEm: string;
}
export interface ConsultaNumero {
  numero: string; tribunal: string | null; jaCadastrado: string | null; classe: string | null; assunto: string | null; orgao: string | null;
  juiz: string | null; valor: number | null; partes: { nome: string; tipo: string; polo: 'ativo' | 'passivo' | 'terceiro'; advogados: string[] }[];
  fontes: string[]; avisos: string[];
}
export interface ItemLinhaDoTempo { quando: string; tipo: string; titulo: string; detalhe: string | null; ref: string | null; destaque: boolean }
export interface NoArvore {
  id: string; pai: string | null; tipo: string | null; nivel: number; atual: boolean; numero_cnj: string; classe: string | null; status: string;
  orgao_julgador: string | null; prazos_abertos: number; proximo_prazo: { descricao: string; vencimento: string } | null;
}
export interface Julgado { id: string; tribunal: string; numero: string | null; julgado_em: string | null; ementa: string; link: string | null; observacao: string | null; criado_em: string; criado_por: string }
export interface ResultadoCalculo {
  linhas: { descricao: string; data: string; valor: number; fatorCorrecao: number; corrigido: number; jurosPercentual: number; juros: number; total: number }[];
  subtotal: number; multa: number; honorariosCumprimento: number; honorarios: number; total: number; avisos: string[]; memoria: string[];
}
export interface CaixaIntimacoes { host: string; porta: number; tls: boolean; usuario: string; pasta: string; remetentes: string[]; ativo: boolean; ultima_leitura_em: string | null; ultimo_erro: string | null; importadas: number }
export interface Plantao { id: string; usuario_id: string; nome: string; inicio: string; fim: string; agora: boolean }
export interface SessaoAparelho { id: string; meio: string; navegador: string | null; sistema: string | null; ip: string | null; externo: boolean; criada_em: string; ultimo_uso_em: string }
export interface ChaveSeguranca { id: string; nome: string; criada_em: string; ultimo_uso_em: string | null }
export interface PoliticaSeguranca { senha_minima: number; senha_variada: boolean; senha_validade_dias: number | null; exigir_2fa: boolean; inatividade_minutos: number | null; acesso_externo: 'bloqueado' | 'com_2fa' | 'liberado' }
export interface ConfigLoginExterno { googleClientId: string | null; google: boolean; microsoftClientId: string | null; microsoft: boolean; microsoftTenant: string }
export interface PermissaoPapel { papel: 'coordenador' | 'associado' | 'estagiario'; permissao: Permissao; permitido: boolean }
export interface SegurancaPessoa { usuario_id: string; totp_ativo: boolean; senha_definida_em: string | null }
export interface RegistroAuditoria {
  id: string; criado_em: string; usuario_id: string | null; usuario: string | null; ip: string | null; tabela: string; registro_id: string;
  operacao: 'INSERT' | 'UPDATE' | 'DELETE' | 'EVENTO'; campos_alterados: string[] | null; detalhe: Record<string, unknown> | null;
  rotulo: string | null; processo_id: string | null;
}
export interface PaginaAuditoria { pagina: number; temMais: boolean; registros: RegistroAuditoria[] }
export interface Usuario { id: string; nome: string; papel: Papel; eu: boolean }
export interface TipoPrazo { id: string; codigo: string; nome: string; quantidade: number; unidade: string; area: string | null; base_legal: string | null; esteira_modelo_codigo: string | null }
export interface Marco { tipo: string; limite_em: string; concluido: boolean }

export interface PrazoCockpit {
  id: string; descricao: string; data_vencimento: string; numero_cnj: string; classe: string | null;
  responsavel: string; meu: boolean; marcos: Marco[] | null; processo_id?: string;
}

export interface Cockpit {
  usuario: { nome: string; papel: string; escritorio: string };
  hoje: string;
  limitePrazos: string;
  alertasCriticos: { id: string; tipo: string; titulo: string; corpo: string; criado_em: string }[];
  prazos: PrazoCockpit[];
  audienciasHoje: { id: string; titulo: string; inicio: string; fim: string; modalidade: string | null; link_sala: string | null; endereco: string | null; numero_cnj: string | null }[];
  aguardandoRevisao: { id: string; titulo: string; data_interna: string | null; responsavel: string | null; numero_cnj: string | null }[];
  intimacoes: { pendentes: number; verificar: number };
  aniversariantes: { id: string; nome: string; dia: string; d: number; idade: number; whatsapp: string | null; telefone: string | null; email: string | null }[];
}

export interface ProcessoResumo {
  id: string; numero_cnj: string; classe: string | null; area: string | null; fase: string | null; status: string;
  sigiloso_interno: boolean; tribunal: string | null; responsavel: string | null; clientes: string | null;
  prazos_abertos: number; proximo_vencimento: string | null; tags: string[]; risco: string | null; resultado: string | null; comarca: string | null;
}

export interface PrazoFicha {
  id: string; descricao: string; quantidade: number; unidade: string; em_dobro: boolean; data_publicacao: string | null;
  data_inicio_contagem: string; data_vencimento: string; status: string; justificativa_baixa: string | null;
  baixado_em: string | null; responsavel: string; baixado_por: string | null; comprovante: string | null; marcos: Marco[] | null;
  hora_vencimento?: string | null;
}

export interface TarefaResumo {
  id: string; titulo: string; status: string; prioridade: number; data_interna: string | null; etapa_ordem: number | null;
  responsavel: string | null; revisor: string | null;
}

export interface ProcessoFicha {
  id: string; numero_cnj: string; classe: string | null; assunto: string | null; area: string | null; fase: string | null;
  valor_causa: string | null; status: string; sigiloso_interno: boolean; responsavel_id: string | null; tribunal: string | null;
  responsavel: string | null; origem: string; criado_em: string; orgao_julgador: string | null; juiz: string | null; comarca: string | null;
  rito: string; tipo_caso: string; resumo_ia: string | null; resumo_ia_em: string | null; ia_ligada: boolean;
  tags: string[]; resultado: string | null; encerrado_em: string | null; motivo_encerramento: string | null; risco: string | null;
  valor_provisionado: string | null; chance_exito?: number | null; vinculo?: 'carteira' | 'acompanhamento'; motivo_acompanhamento?: string | null;
  consulta_publica_em?: string | null; consulta_publica_resultado?: string | null;
  notas: { id: string; corpo: string; criado_em: string; autor: string }[];
  eventos: { id: string; tipo: string; titulo: string; inicio: string; cancelado_em: string | null }[];
  relacionados: { tipo: string; id: string; numero_cnj: string; classe: string | null; status: string; direto: boolean }[];
  acessos: { id: string; nome: string }[];
  origem_campos: Record<string, string>; ultima_movimentacao_em: string | null;
  andamentos_consultados_em: string | null; andamentos_resultado: string | null; andamentos_compactados?: number | null;
  partes: { id: string; nome: string; polo: string; eh_cliente: boolean; pessoa_id: string | null; whatsapp?: string | null }[];
  envolvidos: { id: string; nome: string; papel: string; observacao: string | null; oab: string | null; telefone: string | null; email: string | null }[];
  conflito: { parte: string; clientes: { id: string; nome: string }[] }[];
  documentos: Documento[];
  prazos: PrazoFicha[];
  tarefas: TarefaResumo[];
  andamentos: { id: string; data_hora: string; descricao: string; complemento: string | null; eh_decisao: boolean }[];
  intimacoes: { id: string; data_disponibilizacao: string; tipo_comunicacao: string | null; status: string; resumo: string }[];
}

export interface Documento {
  id: string; tipo: string; nome_arquivo: string; descricao: string | null; mime_type: string; tamanho_bytes: string | number;
  criado_em: string; enviado_por: string; processo_id?: string | null; numero_cnj?: string | null;
  assinatura?: AssinaturaResumo | null;
  compartilhar_cliente?: boolean;
}
export interface LinkPortal { id: string; criado_em: string; expira_em: string; revogado_em: string | null; ultimo_acesso_em: string | null; acessos: number; criado_por: string; valido: boolean }
export interface DadosPortal {
  escritorio: { nome: string; cidade: string | null; uf: string | null }; cliente: string;
  processos: { id: string; numero_cnj: string; classe: string | null; assunto: string | null; orgao: string | null; situacao: string;
    andamentos: { data: string; descricao: string }[]; audiencias: { inicio: string; titulo: string; modalidade: string | null; endereco: string | null }[] }[];
  documentos: { id: string; nome: string; descricao: string | null; criado_em: string; numero_cnj: string | null }[];
}
export interface AparelhoPush { id: string; aparelho: string | null; criado_em: string; usado_em: string | null }
export interface SignatarioAssinatura { nome: string; email: string | null; telefone: string | null; status: string; link: string | null; assinado_em: string | null }
export interface AssinaturaResumo {
  id: string; status: 'pendente' | 'assinado' | 'recusado'; provedor: 'zapsign' | 'manual'; signatarios: SignatarioAssinatura[]; documento_assinado_id: string | null;
}
export interface Assinatura extends AssinaturaResumo {
  documento_id: string; documento: string; descricao: string | null; assinado_em: string | null; criado_em: string; criado_por: string;
  processo_id: string | null; numero_cnj: string | null; pessoa_id: string | null; cliente: string | null;
}
export interface ConfigAssinatura { zapsign: boolean; final: string | null; ambiente: 'producao' | 'sandbox'; ligada: boolean }

export interface ClienteResumo {
  id: string; tipo: 'fisica' | 'juridica'; nome: string; documento: string | null; email: string | null; telefone: string | null;
  whatsapp: string | null; cidade: string | null; uf: string | null; ativo: boolean; processos_ativos: number; prazos_abertos: number;
}

export interface ClienteFicha {
  id: string; tipo: 'fisica' | 'juridica'; nome: string; documento: string | null; email: string | null; telefone: string | null;
  whatsapp: string | null; rg: string | null; nascimento: string | null; nacionalidade: string | null; estado_civil: string | null;
  profissao: string | null; representante: string | null; cep: string | null; logradouro: string | null; numero: string | null;
  complemento: string | null; bairro: string | null; cidade: string | null; uf: string | null; observacoes: string | null;
  ativo: boolean; criado_em: string; criado_por_nome: string | null;
  processos: { id: string; numero_cnj: string; classe: string | null; status: string; area: string | null; polo: string; tribunal: string | null; responsavel: string | null; parte_contraria: string | null }[];
  prazos: { id: string; descricao: string; data_vencimento: string; processo_id: string; numero_cnj: string; responsavel: string }[];
  documentos: Documento[];
  atendimentos: { id: string; canal: string; data_hora: string; resumo: string; processo_id: string | null; numero_cnj: string | null; atendido_por: string }[];
  conflito: { processo_id: string; numero_cnj: string; nome: string; status: string }[];
}
export interface ContatoResumo { id: string; nome: string; documento: string | null; categorias: string[]; oab: string | null; email: string | null; telefone: string | null; processos: number }
export interface ContatoFicha {
  id: string; nome: string; documento: string | null; tipo: string; categorias: string[]; oab: string | null; email: string | null; telefone: string | null;
  observacoes: string | null; eh_cliente: boolean; criado_em: string;
  processos: { id: string; numero_cnj: string; classe: string | null; status: string; papel: string; clientes: string | null }[];
  conflito: { clientes: { id: string; nome: string; ativo: boolean }[]; contrarias: { processo_id: string; numero_cnj: string; nome: string; status: string }[] };
}
export interface PreviaImportacao {
  colunas: { titulo: string; campo: string | null; rotulo: string | null }[]; total: number; validas: number; importados: number;
  linhas: { linha: number; nome: string; documento: string | null; erro: string | null }[];
}
export interface Oportunidade {
  id: string; titulo: string; area: string | null; origem: string | null; etapa: 'lead' | 'proposta' | 'fechado' | 'perdido'; valor_estimado: string | null;
  proximo_contato: string | null; observacoes: string | null; motivo_perda: string | null; criado_em: string; atualizado_em: string; fechado_em: string | null;
  pessoa_id: string; pessoa: string; telefone: string | null; whatsapp: string | null; email: string | null; eh_cliente: boolean;
  responsavel_id: string | null; responsavel: string | null;
}
export interface Funil { janela: number; itens: Oportunidade[]; fechados: number; perdidos: number; valor_fechado: string; porOrigem: { origem: string; total: number; fechados: number }[] }

// --- Servidor e dados (backlog 121 a 130) ------------------------------------------------------

export interface Rotina { nome: string; rotulo: string; iniciada_em: string | null; terminada_em: string | null; ok: boolean | null; erro: string | null; duracao_ms: number | null; execucoes: number; falhas_seguidas: number; emExecucao: boolean }
export interface TesteRestauracao { em: string; arquivo: string | null; ok: boolean; erro?: string; contagens?: Record<string, number>; documentosConferidos?: number; documentosFaltando?: number; ms?: number }
export interface SaudeServidor {
  agora: string;
  disco: { pasta: string; livre: number; total: number } | null;
  banco: { tamanho: number; tipo: string; maioresTabelas: { tabela: string; bytes: number }[] };
  arquivos: { bytes: number; arquivos: number } | null;
  filas: Record<string, number>;
  rotinas: Rotina[];
  backup: { situacao: { em: string; arquivo?: string; tamanho?: number; erro?: string } | null; teste: TesteRestauracao | null; testePendente: boolean; pasta: { bytes: number; arquivos: number } | null } | null;
  compactados: { processos: number; andamentos: number; aposAnos: number | null };
  api: { memoriaMb: number; noArDesde: string; node: string };
}
export interface DestinoS3 { endpoint: string; regiao: string; bucket: string; prefixo?: string; chaveAcesso: string }
export interface CopiaExterna {
  disponivel: boolean; configurada: boolean; ativo: boolean; manter: number;
  destino: ({ tipo: 'pasta'; pasta: string } | ({ tipo: 's3'; temSegredo?: boolean } & DestinoS3)) | null;
  situacao: { em: string; ok: boolean; erro?: string; destino?: string; ultimoBanco?: string; ultimoSucessoEm?: string; documentosEnviados?: number; pendentes?: number;
    verificacao?: { em: string; ok: boolean; arquivo?: string; erro?: string } } | null;
  trazer: { em: string; etapa: string; ok?: boolean; erro?: string; arquivo?: string; documentos?: number; chaveImportada?: boolean; concluidoEm?: string } | null;
}
export interface AnexosNuvem {
  disponivel: boolean; configurada: boolean;
  config: (DestinoS3 & { ativo: boolean; manterLocalDias: number | null }) | null;
  situacao: { em: string; ok: boolean; erro?: string; enviados: number; naNuvem: number; soNaNuvem: number; trazidos?: number; pendentes: number } | null;
}

export interface SituacaoBackups {
  disponivel: boolean; pasta: string | null; pedidoPendente: boolean; intervaloHoras?: number; banco?: 'embutido' | 'postgres';
  backups: { nome: string; tamanho: number; em: string; manual: boolean; externo?: boolean }[];
  situacao: { em: string; arquivo?: string; tamanho?: number; erro?: string; manual?: boolean } | null;
  ultimaRestauracao?: { em: string; arquivo: string } | null;
  restauracaoPendente: { arquivo: string; pedidoEm: string } | null;
}

export interface Lancamento {
  id: string; natureza: 'receita' | 'despesa'; categoria: string; descricao: string; valor: string; vencimento: string;
  pago_em: string | null; valor_pago: string | null; forma_pagamento: string | null; pessoa_id: string | null; pessoa: string | null;
  processo_id: string | null; numero_cnj: string | null; contrato_id: string | null; parcela: number | null; parcelas: number | null;
  reembolsavel: boolean; reembolso_de_id: string | null; observacoes: string | null;
  situacao: 'aberto' | 'vencido' | 'pago' | 'cancelado'; criado_por: string;
  cobranca: CobrancaResumo | null; nota: NotaResumo | null; eh_repasse: boolean;
  eh_fatura_horas?: boolean;
}
export interface CobrancaResumo {
  id: string; forma: 'boleto' | 'pix' | 'boleto_pix'; status: 'pendente' | 'vencida' | 'paga' | 'estornada'; link: string | null;
  link_boleto: string | null; linha_digitavel: string | null; pix_copia_cola: string | null; vencimento: string;
}
export interface NotaResumo { id: string; status: 'processando' | 'emitida' | 'erro'; numero: string | null; link_pdf: string | null; mensagem: string | null }
export interface NotaFiscal {
  id: string; lancamento_id: string; provedor: string | null; numero: string | null; status: string; valor: string; descricao_servico: string;
  link_pdf: string | null; link_xml: string | null; mensagem: string | null; emitida_em: string | null; criado_em: string;
  cliente: string | null; cliente_documento: string | null; lancamento: string;
}
export interface ParticipanteRateio { usuario_id: string | null; pessoa_id: string | null; nome: string; percentual: string }
export interface Repasse {
  id: string; valor: string; percentual: string; pago_em: string | null; usuario_id: string | null; pessoa_id: string | null;
  beneficiario: string; tipo: 'escritorio' | 'correspondente'; lancamento_id: string; descricao: string; recebido: string;
  recebido_em: string; cliente: string | null; numero_cnj: string | null;
}
export interface Repasses { itens: Repasse[]; totais: { beneficiario: string; tipo: string; pendente: number; pago: number }[] }
export interface ConfigCobranca {
  asaas: boolean; asaasFinal: string | null; ambiente: 'producao' | 'sandbox'; pixChave: string | null; pixNome: string | null;
  pixCidade: string | null; nfseServicoCodigo: string | null; nfseServicoNome: string | null; nfseIss: string | null;
  nfseObservacoes: string | null; atualizadoEm: string | null;
}
export interface PaginaCobranca {
  id: string; descricao: string; valor: string; vencimento: string; pago_em: string | null; cliente: string | null;
  cliente_documento: string | null; escritorio: string; escritorio_cnpj: string | null; numero_cnj: string | null;
  cobranca: (CobrancaResumo & { valor: string }) | null;
}
export interface PixCopiaECola { copiaECola: string; valor: number; descricao: string; cliente: string | null }
interface Totais { previsto: string; realizado: string; pendente: string }
export interface ResumoFinanceiro {
  periodo: { de: string; ate: string; hoje: string };
  receitas: Totais; despesas: Totais; saldo: number;
  atrasado: { receber: { total: string; quantidade: number }; pagar: { total: string; quantidade: number } };
  categorias: { natureza: string; categoria: string; previsto: string; realizado: string }[];
  devedores: { pessoa_id: string; nome: string; total: string; quantidade: number; mais_antigo: string }[];
  proximos: Lancamento[];
}
export interface ContratoHonorarios {
  id: string; tipo: string; descricao: string; valor: string | null; percentual_exito: string | null; assinado_em: string | null;
  status: string; observacoes: string | null; pessoa_id: string; pessoa: string; processo_id: string | null; numero_cnj: string | null;
  lancado: string; recebido: string; parcelas_abertas: number; rateio: ParticipanteRateio[];
  assinatura?: string | null; assinatura_forma?: string | null; valor_hora?: string | null;
}
export interface Recibo {
  id: string; descricao: string; valor_pago: string; pago_em: string; forma_pagamento: string | null; pagador: string | null;
  pagador_documento: string | null; numero_cnj: string | null; escritorio: string; escritorio_cnpj: string | null;
  emitido_por: string | null; valor_extenso: string;
}
export interface PrestacaoContas {
  pessoa: { id: string; nome: string; documento: string | null; escritorio: string; escritorio_cnpj: string | null };
  de: string | null; ate: string | null; itens: Lancamento[];
  totais: { despesasCobradas: number; cobradoCliente: number; pagoCliente: number; emAberto: number };
}

export interface PrazoLista {
  id: string; descricao: string; quantidade: number; unidade: string; em_dobro: boolean; data_publicacao: string | null;
  data_vencimento: string; vencimento_calculado: string; status: string; processo_id: string; numero_cnj: string;
  tribunal: string | null; comarca: string | null; responsavel_id: string; responsavel: string; criado_por: string; criado_por_id: string;
  conferido_em: string | null; conferido_por: string | null; baixado_em: string | null; baixado_por: string | null;
  conferencias_exigidas?: number; conferido2_em?: string | null; conferido2_por?: string | null;
  reaberto_em: string | null; justificativa_reabertura: string | null; recalculado_em: string | null; clientes: string | null;
}
export interface EventoCalendarioEscritorio {
  id: string; descricao: string; efeito: string; data_inicio: string; data_fim: string; abrangencia: string; uf: string | null;
  tribunal: string | null; comarca?: string | null; fonte: string | null; criado_por?: string;
}
export interface PrazoAfetado { id: string; descricao: string; data_vencimento: string; numero_cnj: string; processo_id: string }
export interface PrazoRecalculado { id: string; descricao: string; numero_cnj: string; antes?: string; depois?: string; mudou?: boolean; erro?: string }
export interface HistoricoPrazo { em: string; quem: string; operacao: string; mudancas: { campo: string; rotulo: string; antes: string | null; depois: string | null }[]; justificativa: string | null }
export interface PainelPrazos {
  dias: number;
  pessoas: { id: string; nome: string; papel: string; semana: number; tarefas: number }[];
  prazos: { id: string; descricao: string; data_vencimento: string; responsavel_id: string; processo_id: string; numero_cnj: string; conferido: boolean; vencido: boolean }[];
}
export interface ItemCatalogoFeriado {
  id: number; abrangencia: 'estadual' | 'municipal' | 'movel'; uf: string | null; municipio: string | null; regra: string | null; descricao: string; fonte: string;
  datas: { ano: number; data: string; importado: boolean }[];
}
export interface ModeloEsteira {
  id: string; codigo: string; nome: string; ativo: boolean; tipos_prazo: string | null;
  etapas: { ordem: number; titulo: string; papel: string | null; dias: number }[];
}
export interface TarefaDetalhe {
  id: string; titulo: string; descricao: string | null; status: string; prioridade: number; data_interna: string | null;
  checklist: { texto: string; feito: boolean }[]; recorrencia: string | null; recorrencia_ate: string | null;
  responsavel_id: string | null; revisor_id: string | null; responsavel: string | null; revisor: string | null;
  processo_id: string | null; numero_cnj: string | null; devolucoes: number; criado_em: string; criado_por: string;
  comentarios: { id: string; corpo: string; criado_em: string; autor: string; meu: boolean }[];
}

export interface NomeMonitorado {
  id: string; tipo: 'advogado' | 'parte'; nome: string; monitorar: boolean; ultima_captura_em: string | null;
  ultima_captura_resultado: string | null; falhas_seguidas: number; intimacoes: number;
}
export interface CarteiraOab {
  oab: string; de: string; ate: string; publicacoes: number;
  processos: { numeroCnj: string; tribunal: string | null; orgao: string | null; publicacoes: number; ultima: string; partes: string[]; jaCadastrado: boolean }[];
}
export interface ResultadoImportacao {
  simulado: boolean; importados: number; erros: number;
  resultados: { linha: number; numeroCnj: string; ok: boolean; erro?: string; id?: string }[];
}
export interface EstatisticasIntimacoes {
  dias: { dia: string; recebidas: number }[];
  fontes: { tipo: 'oab' | 'nome'; rotulo: string; monitorar: boolean; ultima_captura_em: string | null; ultima_captura_resultado: string | null; falhas_seguidas: number }[];
}
export interface SugestaoIntimacao {
  prazo: { tipoCodigo: string; tipoPrazoId: string; tipoNome: string; quantidade: number; unidade: string; diasDoTexto: boolean; trecho: string; doInteiroTeor?: boolean } | null;
  audiencia: { data: string; hora: string | null; titulo: string; virtual: boolean; trecho: string } | null;
  /** Sugestão da IA (backlog 141): prazo e tarefa preenchidos, ou o erro da última tentativa. */
  ia?: { erro: string } | SugestaoIaOk | null;
}
export interface SugestaoIaOk {
  erro?: undefined; tipoCodigo: string | null; tipoPrazoId: string | null; tipoNome: string | null; quantidade: number | null; unidade: string;
  motivo: string | null; trecho: string | null; tarefa: { titulo: string; descricao: string | null } | null; usouInteiroTeor: boolean;
}

export interface PreferenciasNotificacao {
  notificar_windows: boolean; som: boolean; nivel_minimo: string; silencio_inicio: string | null; silencio_fim: string | null;
  email_diario: boolean; email_hora: string; email_enviado_em: string | null; email: string; emailConfigurado: boolean;
}
export interface ConfigEmail {
  host: string; porta: number; seguro: boolean; usuario: string | null; tem_senha: boolean; remetente: string; ativo: boolean;
  ultimo_teste_em: string | null; ultimo_teste_resultado: string | null;
}

export interface TarefaQuadro extends TarefaResumo {
  descricao: string | null; responsavel_id: string | null; revisor_id: string | null; processo_id: string | null;
  numero_cnj: string | null; prazo: string | null; data_vencimento: string | null;
}

export interface IntimacaoResumo {
  id: string; data_disponibilizacao: string; data_publicacao: string | null; orgao: string | null; tipo_comunicacao: string | null;
  status: string; criterio_match: string; acao: string | null; resumo: string; processo_id: string | null; numero_cnj: string | null;
  triada_por: string | null; triada_em: string | null; nome_monitorado?: string | null;
  classificacao?: string | null; classificacao_origem?: string | null;
}

export interface Intimacao extends Omit<IntimacaoResumo, 'resumo'> {
  teor: string; classe: string | null; sugestao: SugestaoIntimacao; responsavel_id: string | null;
  inteiro_teor: string | null; inteiro_teor_status: 'obtido' | 'indisponivel' | 'erro' | null; inteiro_teor_mensagem: string | null;
  inteiro_teor_em: string | null; inteiro_teor_documento_id: string | null; link_teor: string | null;
}

export interface CalculoPrazo {
  dataDisponibilizacao: string | null; dataPublicacao: string; inicioContagem: string; vencimento: string;
  quantidadeEfetiva: number; unidade: string; rito?: string; avisos?: string[]; horaVencimento?: string;
  diasExcluidos: { data: string; motivo: string; descricao?: string }[];
  prorrogacoes: { de: string; para: string; motivo: string; descricao?: string }[];
  marcos: { tipo: string; data: string; horaLimite?: string }[];
}

export interface PessoaEquipe {
  id: string; nome: string; email: string; papel: Papel; ativo: boolean; ultimo_acesso_em: string | null; eu: boolean;
  tem_senha: boolean; convite_expira_em: string | null; somente_leitura?: boolean; acesso_ate?: string | null;
  areas?: string[] | null; so_atribuidos?: boolean; externo?: boolean;
}
export interface Escritorio { id: string; nome: string; cnpj: string | null; cidade: string | null; uf: string | null; plano: string; fuso_horario: string; marcos_padrao: { tipo: string; dias_antes: number; hora_limite?: string }[]; escalonar_minutos: number }
export interface EventoAgenda {
  id: string; tipo: string; titulo: string; inicio: string; fim: string; modalidade: string | null; endereco: string | null;
  link_sala: string | null; observacoes: string | null; processo_id: string | null; numero_cnj: string | null;
  participantes: { id: string; nome: string }[] | null;
  criado_por: string; data: string; hora_inicio: string; hora_fim: string;
  serie_id: string | null; recorrencia: string | null; sala_id: string | null; sala: string | null;
}
export interface ModeloResumo { id: string; nome: string; categoria: string; descricao: string | null; padrao: boolean; atualizado_em: string }
export interface Modelo extends ModeloResumo { conteudo: string }
export interface GrupoCampos { grupo: string; campos: [string, string][] }
export interface ModeloGerado { texto: string; faltando: string[]; desconhecidos: string[]; modelo: string; categoria: string; arquivo: string }
export interface PontoRevisado { ponto: string; situacao: 'ok' | 'atencao' | 'ausente'; trecho: string | null; comentario: string }
export interface CertificadoIcp { titular: string; documento: string | null; emissor: string; validoDe: string; validoAte: string; icpBrasil: boolean }
export interface FichaDocumento {
  id: string; nome_arquivo: string; tipo: string; descricao: string | null; mime_type: string; tamanho_bytes: string; criado_em: string;
  processo_id: string | null; pessoa_id: string | null; pasta: string | null; etiquetas: string[]; versao: number; texto_status: string | null;
  resumo_ia: string | null; resumo_ia_em: string | null; revisao_ia: { pontos: PontoRevisado[]; resumo: string | null } | null; revisao_ia_em: string | null;
  rascunho_ia: boolean; revisado_em: string | null; revisado_por: string | null;
  assinatura_icp: (CertificadoIcp & { motivo: string; assinado_em: string }) | null;
  enviado_por: string | null; numero_cnj: string | null; pessoa: string | null; tamanho_texto: number | null; iaDocumentos: boolean;
  versoes: { versao: number; nome_arquivo: string; tamanho_bytes: string; enviado_em: string; enviado_por: string | null; substituida_em: string; substituida_por: string | null; nota: string | null }[];
}
export type TrechoComparado = { tipo: 'igual' | 'incluido' | 'removido'; texto: string } | { tipo: 'omitido'; quantidade: number };
export interface Comparacao { de: number; para: number; incluidos: number; removidos: number; simplificado: boolean; trechos: TrechoComparado[] }
export interface DocumentoOrganizado {
  id: string; nome_arquivo: string; tipo: string; descricao: string | null; mime_type: string; criado_em: string; processo_id: string | null; pessoa_id: string | null;
  pasta: string | null; etiquetas: string[]; versao: number; numero_cnj: string | null; pessoa: string | null;
}
export interface RespostaAcervo { resposta: string; documentos: { n: number; id: string; nome: string; numero_cnj: string | null; pessoa: string | null }[]; citados: number[] }

export interface ItemExtrato {
  id: string; conta: string; data: string; valor: number; descricao: string; situacao: string; lancamento_id: string | null; lancamento: string | null;
  sugestoes: { id: string; pontos: number; motivo: string; jaBaixado: boolean; descricao: string; pessoa: string | null; vencimento: string; pago_em: string | null }[];
}
export interface LinhaDre { natureza: string; categoria: string; porMes: number[]; total: number }
export interface Dre { ano: number; meses: string[]; receitas: LinhaDre[]; despesas: LinhaDre[]; totalReceitas: number[]; totalDespesas: number[]; resultado: number[] }
export interface FluxoProjetado {
  hoje: string; saldoInicial: number; meses: string[]; entradas: number[]; mensalidades: number[]; exito: number[]; saidas: number[]; fixasEstimadas: number[]; saldo: number[];
}
export interface HonorarioPrevisto {
  id: string; processo_id: string; numero_cnj: string; tipo: 'exito' | 'sucumbencia'; base: string | null; percentual: string | null; valor: string;
  previsto_para: string | null; observacoes: string | null; chance_exito: number | null; risco: string | null; ponderado: string;
  situacao: 'previsto' | 'lancado' | 'recebido' | 'perdido'; lancamento_id: string | null; vencimento: string | null; recebido_em: string | null; cliente: string | null;
}
export interface Regua { ativa: boolean; dias: number[]; email: boolean; whatsapp: boolean;
  enviados: { dia: number; canal: string; enviado_em: string | null; erro: string | null; descricao: string; valor: string; vencimento: string; cliente: string | null }[] }
export interface HorasCliente { pessoaId: string; cliente: string; minutos: number; valor: number; semValor: number;
  itens: { apontamento_id: string; data: string; usuario: string; descricao: string | null; numero_cnj: string | null; minutos: number; valor_hora: string | null }[] }
export interface FaturaHoras {
  id: string; descricao: string; valor: string; vencimento: string; pago_em: string | null; cancelado_em: string | null; cliente: string | null; documento: string | null;
  escritorio: string; escritorio_cnpj: string | null;
  itens: { data: string; usuario: string; descricao: string | null; numero_cnj: string | null; minutos: number; valor_hora: string; valor: string }[];
}
export interface CentroCusto { id: string; nome: string; usuario_id: string | null; usuario: string | null; ativo: boolean }
export interface MetaFinanceira { id: string; ano: number; alvo: 'escritorio' | 'socio' | 'area'; usuario_id: string | null; usuario: string | null; area: string | null;
  valor: string; realizado: string; percentual: number; esperado: number }
export interface ContaAdiantamento {
  pessoaId: string; nome: string; saldo: number;
  movimentos: { id: string; tipo: 'deposito' | 'uso' | 'devolucao'; valor: string; data: string; descricao: string; forma: string | null; numero_cnj: string | null; cancelado_em: string | null; criado_por: string | null }[];
  reembolsos: { id: string; descricao: string; valor: string; vencimento: string; numero_cnj: string | null }[];
}

export interface PreCadastro {
  id: string; nome_sugerido: string | null; pessoa_id: string | null; pessoa: string | null; status: 'aberto' | 'enviado' | 'aprovado' | 'cancelado';
  nome_enviado: string | null; arquivos: number; expira_em: string; enviado_em: string | null; aprovado_em: string | null; criado_em: string; criado_por: string; vencido: boolean;
}
export interface PreCadastroDetalhe {
  id: string; nome_sugerido: string | null; pessoa_id: string | null; pessoa: string | null; status: string; dados: Record<string, string> | null;
  arquivos: { nome: string; mime: string; tamanho: number }[]; expira_em: string; enviado_em: string | null;
  conflito: { clientes: { id: string; nome: string }[]; contrarias: { processo_id: string; numero_cnj: string; nome: string }[] };
}
export interface MensagemCliente {
  id: string; canal: 'portal' | 'whatsapp' | 'email'; direcao: 'entrada' | 'saida'; texto: string; erro: string | null; lida_em: string | null;
  criado_em: string; processo_id: string | null; numero_cnj: string | null; autor: string | null;
}
export interface AvisoCliente {
  id: string; processo_id: string; numero_cnj: string; pessoa_id: string; cliente: string; marco: string; texto: string; status: string; canais: string[];
  pedir_avaliacao: boolean; criado_em: string; decidido_em: string | null; decidido_por: string | null; andamento: string | null; tem_email: boolean; tem_whatsapp: boolean;
}
export interface Aniversariante { pessoa_id: string; nome: string; titulo: string; data: string; anual: boolean; email: string | null; fone: string | null; dias: number; proxima: string; idade: number | null }
export interface AgendaPublica { ativa: boolean; titulo: string; duracao_min: number; dias_semana: number[]; hora_inicio: string; hora_fim: string; antecedencia_horas: number; janela_dias: number; modalidade: string }
export interface PaginaPublica { ativa: boolean; slug?: string; endereco?: string | null; apresentacao?: string | null; areas?: string | null }

export interface Ausencia {
  id: string; usuario_id: string; nome: string; inicio: string; fim: string; motivo: string; substituto_id: string | null; substituto: string | null;
  observacao: string | null; fora_hoje: boolean; prazos_no_periodo: number; tarefas_abertas: number;
}
export interface Produtividade {
  id: string; nome: string; papel: string; prazos_cumpridos: number; prazos_no_prazo: number; prazos_perdidos: number; prazos_atrasados: number;
  tarefas_concluidas: number; devolucoes: number; minutos: number; carga_prazos_semana: number; carga_tarefas: number; ausente: boolean;
}
export interface Treinamento { perfil: string; titulo: string; concluidos: number; passos: { id: string; titulo: string; texto: string; link: string; concluido: boolean }[] }
export interface Apresentacao {
  escritorio: string; hoje: string; processos: { ativos: number; novos: number; encerrados: number }; porArea: { area: string; n: number }[];
  prazos: { semana: number; vencidos: number; cumpridos_mes: number; no_prazo_mes: number };
  financeiro: { recebido_mes: string; a_receber: string; vencido: string; despesas_mes: string } | null; meta: { valor: string; realizado: string } | null;
  horas: number; nps: { total: number; promotores: number; detratores: number; nps: number | null }; leads: { abertos: number; fechados_mes: number };
}
export interface ResultadoImportacao {
  tipo: string; colunas: { titulo: string; campo: string | null; rotulo: string | null }[]; total: number; validas: number; importadas: number;
  linhas: { linha: number; ok: boolean; erro?: string; resumo: string }[];
}

export interface ResultadoBusca {
  id: string; nome_arquivo: string; tipo: string; descricao: string | null; mime_type: string; criado_em: string; processo_id: string | null;
  pessoa_id: string | null; texto_status: string | null; numero_cnj: string | null; pessoa: string | null; trecho: string | null;
}
export interface ConfigIa { ligada: boolean; configurada: boolean; ativo: boolean; classificarComIa: boolean; enviarDocumentos?: boolean; chaveFinal: string | null; atualizadoEm: string | null }
export interface Sala { id: string; nome: string; capacidade: number | null; ativa: boolean }
export interface Disponibilidade {
  duracao: number;
  dias: { dia: string; fimDeSemana: boolean; livres: { inicio: string; fim: string }[]; ocupados: { inicio: string; fim: string; titulo: string; quem: string }[] }[];
}
export interface Apontamento {
  id: string; usuario_id: string; usuario: string; processo_id: string | null; numero_cnj: string | null; tarefa_id: string | null; tarefa: string | null;
  descricao: string | null; data: string; minutos: number | null; iniciado_em: string | null; faturavel: boolean; meu: boolean;
  cliente: string | null; cliente_id: string | null;
}
export interface TotalHoras { id: string; nome: string; minutos: number; faturaveis: number }
export interface Timesheet {
  de: string; ate: string; itens: Apontamento[]; total: number; faturavel: number;
  porPessoa: TotalHoras[]; porCliente: TotalHoras[]; porProcesso: TotalHoras[];
}
export interface PrazoAgenda { id: string; descricao: string; data_vencimento: string; processo_id: string; numero_cnj: string; responsavel: string }
export interface TarefaAgenda { id: string; titulo: string; status: string; data: string; processo_id: string | null; numero_cnj: string | null; responsavel: string | null }
export interface ExternoAgenda {
  id: string; titulo: string; local: string | null; dia_inteiro: boolean; inicio: string; fim: string; provedor: string; agenda: string;
  data: string; hora_inicio: string; hora_fim: string;
}
export interface Agenda {
  de: string; ate: string; eventos: EventoAgenda[]; prazos: PrazoAgenda[]; tarefas: TarefaAgenda[];
  /** Compromissos da agenda do Google/Outlook da própria pessoa. */
  externos: ExternoAgenda[];
}
export interface AgendaExternaLigada { id: string; provedor: 'google' | 'outlook' | 'outro'; nome: string; ativo: boolean; ultima_sync_em: string | null; eventos: number; erro: string | null }
export interface EdicaoDiario { data: string; origem: string; status: 'lida' | 'sem_edicao' | 'erro'; paginas: number | null; encontradas: number; erro: string | null }
export interface DiarioComplementar {
  id: string; nome: string; tribunal_sigla: string | null; url_modelo: string | null; ativo: boolean; ultima_leitura_em: string | null;
  falhas_seguidas: number; ultimo_erro: string | null; edicoes: EdicaoDiario[];
}
export interface LeituraDiario { status: 'lida' | 'sem_edicao' | 'erro'; paginas: number; encontradas: number; novas: number; mensagem: string }

export interface Alerta {
  id: string; nivel: 'critico' | 'alto' | 'medio' | 'informativo'; tipo: string; titulo: string; corpo: string;
  criado_em: string; lido_em: string | null; ciente_em: string | null; nivel_escalonamento: number;
  processo_id: string | null; tarefa_id: string | null; prazo_id: string | null;
}

export interface Oab {
  id: string; numero: string; uf: string; nome_advogado: string; monitorar: boolean;
  ultima_captura_em: string | null; ultima_captura_resultado: string | null; usuario_id: string | null; usuario: string | null;
}

// ---------------------------------------------------------------------------
// Chamadas
// ---------------------------------------------------------------------------

export const api = {
  eu: () => chamar<Eu>('GET', '/auth/eu'),
  minhasSessoes: () => chamar<{ atual: string | null; sessoes: SessaoAparelho[] }>('GET', '/auth/sessoes'),
  sessoesDe: (id: string) => chamar<{ atual: string | null; sessoes: SessaoAparelho[] }>('GET', `/usuarios/${id}/sessoes`),
  encerrarSessao: (id: string) => chamar<{ ok: true }>('POST', `/auth/sessoes/${id}/encerrar`, {}),
  minhasChaves: () => chamar<ChaveSeguranca[]>('GET', '/auth/passkeys'),
  chavesDe: (id: string) => chamar<ChaveSeguranca[]>('GET', `/usuarios/${id}/passkeys`),
  opcoesChave: (origem: string) => chamar<object>('POST', '/auth/passkeys/opcoes', { origem }),
  cadastrarChave: (resposta: unknown, nome: string) => chamar<{ id: string; nome: string }>('POST', '/auth/passkeys', { resposta, nome }),
  removerChave: (id: string) => chamar<{ ok: true }>('DELETE', `/auth/passkeys/${id}`),
  relatorioTitular: (id: string) => chamar<RelatorioTitular>('GET', `/clientes/${id}/titular`),
  eliminarTitular: (id: string, dados: object) => chamar<{ ok: true; documentos: number; pendencias: string[] }>('POST', `/clientes/${id}/titular/eliminar`, dados),
  solicitacoesTitular: (status?: string) => chamar<SolicitacaoTitular[]>('GET', `/lgpd/solicitacoes${status ? `?status=${status}` : ''}`),
  registrarSolicitacao: (dados: object) => chamar<SolicitacaoTitular>('POST', '/lgpd/solicitacoes', dados),
  responderSolicitacao: (id: string, dados: object) => chamar<SolicitacaoTitular>('PATCH', `/lgpd/solicitacoes/${id}`, dados),
  guardaLgpd: () => chamar<GuardaLgpd>('GET', '/lgpd/guarda'),
  configurarGuarda: (dados: object) => chamar<{ anos: number | null }>('PUT', '/lgpd/guarda', dados),
  eliminarGuarda: (processos: string[], confirmacao: string) => chamar<{ ok: true; processos: number; documentos: number; pendencias: string[] }>('POST', '/lgpd/guarda/eliminar', { processos, confirmacao }),
  ripd: () => chamar<Ripd>('GET', '/lgpd/ripd'),
  sugestaoIa: (id: string) => chamar<object>('POST', `/intimacoes/${id}/sugestao-ia`, {}),
  consultaNumero: (numero: string) => chamar<ConsultaNumero>('GET', `/processos/consulta-numero?numero=${encodeURIComponent(numero)}`),
  linhaDoTempo: (id: string, tipos?: string) => chamar<ItemLinhaDoTempo[]>('GET', `/processos/${id}/linha-do-tempo${tipos ? `?tipos=${tipos}` : ''}`),
  arvoreProcesso: (id: string) => chamar<NoArvore[]>('GET', `/processos/${id}/arvore`),
  provisoes: (id: string) => chamar<{ registrado_em: string; risco: string | null; valor: string | null; chance_exito: number | null; registrado_por: string | null }[]>('GET', `/processos/${id}/provisoes`),
  jurisprudencia: (id: string, termos?: string) => chamar<{ termos: string; pesquisar: { base: string; url: string }[]; julgados: Julgado[] }>('GET', `/processos/${id}/jurisprudencia${termos ? `?termos=${encodeURIComponent(termos)}` : ''}`),
  guardarJulgado: (id: string, dados: object) => chamar<{ id: string }>('POST', `/processos/${id}/jurisprudencia`, dados),
  apagarJulgado: (id: string, julgado: string) => chamar<{ ok: true }>('DELETE', `/processos/${id}/jurisprudencia/${julgado}`),
  perfisProtocolo: () => chamar<Record<string, { nome: string; limiteMb: number }>>('GET', '/processos/protocolo/perfis'),
  definirPerfisProtocolo: (dados: object) => chamar<Record<string, { nome: string; limiteMb: number }>>('PUT', '/processos/protocolo/perfis', dados),
  simularCalculo: (dados: object) => chamar<{ parametros: object; resultado: ResultadoCalculo }>('POST', '/calculos/simular', dados),
  guardarCalculo: (dados: object) => chamar<{ id: string }>('POST', '/calculos', dados),
  calculos: (processoId?: string) => chamar<{ id: string; titulo: string; processo_id: string | null; total: string; criado_em: string; criado_por: string }[]>('GET', `/calculos${processoId ? `?processoId=${processoId}` : ''}`),
  calculo: (id: string) => chamar<{ id: string; titulo: string; parametros: Record<string, unknown>; resultado: ResultadoCalculo; criado_em: string; criado_por_nome: string; numero_cnj: string | null; processo_id: string | null }>('GET', `/calculos/${id}`),
  apagarCalculo: (id: string) => chamar<{ ok: true }>('DELETE', `/calculos/${id}`),
  caixaIntimacoes: () => chamar<CaixaIntimacoes | null>('GET', '/caixa-intimacoes'),
  configurarCaixaIntimacoes: (dados: object) => chamar<{ ok: true }>('PUT', '/caixa-intimacoes', dados),
  lerCaixaIntimacoes: () => chamar<{ importadas: number }>('POST', '/caixa-intimacoes/ler', {}),
  removerCaixaIntimacoes: () => chamar<{ ok: true }>('DELETE', '/caixa-intimacoes'),
  plantoes: () => chamar<{ expediente: { inicio: string; fim: string }; plantoes: Plantao[] }>('GET', '/plantoes'),
  criarPlantao: (dados: object) => chamar<{ id: string }>('POST', '/plantoes', dados),
  removerPlantao: (id: string) => chamar<{ ok: true }>('DELETE', `/plantoes/${id}`),
  definirExpediente: (dados: object) => chamar<{ inicio: string; fim: string }>('PUT', '/plantoes/expediente', dados),
  whatsappConfig: () => chamar<{ config: { telefone_id: string; modelo: string; idioma: string; ativo: boolean } | null; comNumero: number; meu: string | null }>('GET', '/whatsapp/config'),
  configurarWhatsapp: (dados: object) => chamar<{ ok: true }>('PUT', '/whatsapp/config', dados),
  desligarWhatsapp: () => chamar<{ ok: true }>('DELETE', '/whatsapp/config'),
  testarWhatsapp: () => chamar<{ ok: true; para: string }>('POST', '/whatsapp/testar', {}),
  meuWhatsapp: (whatsapp: string) => chamar<{ whatsapp: string | null }>('PUT', '/auth/whatsapp', { whatsapp }),
  cockpit: () => chamar<Cockpit>('GET', '/cockpit'),
  usuarios: () => chamar<Usuario[]>('GET', '/usuarios'),
  tiposPrazo: () => chamar<TipoPrazo[]>('GET', '/tipos-prazo'),
  processos: (busca?: string) => chamar<ProcessoResumo[]>('GET', `/processos${busca ? `?busca=${encodeURIComponent(busca)}` : ''}`),
  /** Lista com filtros (busca, status, etiqueta, area, responsavelId, risco); status=todos traz encerrados. */
  processosFiltrados: (filtro: Record<string, string | undefined>) =>
    chamar<ProcessoResumo[]>('GET', `/processos?${new URLSearchParams(Object.entries(filtro).filter((e): e is [string, string] => !!e[1]))}`),
  processo: (id: string) => chamar<ProcessoFicha>('GET', `/processos/${id}`),
  tarefas: (escopo: 'minhas' | 'todas') => chamar<TarefaQuadro[]>('GET', `/tarefas?escopo=${escopo}`),
  intimacoes: (caixa: 'pendentes' | 'triadas') => chamar<IntimacaoResumo[]>('GET', `/intimacoes?caixa=${caixa}`),
  intimacao: (id: string) => chamar<Intimacao>('GET', `/intimacoes/${id}`),

  criarProcesso: (corpo: object) => chamar<{ id: string }>('POST', '/processos', corpo),
  editarProcesso: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/processos/${id}`, corpo),
  atualizarAndamentos: (id: string) => chamar<{ novos: number; decisoes: number; mensagem: string }>('POST', `/processos/${id}/andamentos`, {}),
  calcularPrazo: (corpo: object) => chamar<CalculoPrazo>('POST', '/prazos/calcular', corpo),
  listaPrazos: (filtro?: string, responsavelId?: string) =>
    chamar<PrazoLista[]>('GET', `/prazos?${new URLSearchParams({ ...(filtro ? { filtro } : {}), ...(responsavelId ? { responsavelId } : {}) })}`),
  conferirPrazo: (id: string) => chamar<{ id: string }>('POST', `/prazos/${id}/conferir`, {}),
  reabrirPrazo: (id: string, justificativa: string) => chamar<{ id: string }>('POST', `/prazos/${id}/reabrir`, { justificativa }),
  recalcularPrazo: (id: string) => chamar<{ antes: string; depois: string; dataFatal: string; mudou: boolean }>('POST', `/prazos/${id}/recalcular`, {}),
  calendarioEscritorio: (ano?: number) =>
    chamar<{ ano: number; referencia: EventoCalendarioEscritorio[]; escritorio: EventoCalendarioEscritorio[] }>('GET', `/calendario/eventos${ano ? `?ano=${ano}` : ''}`),
  criarEventoCalendario: (corpo: object) => chamar<{ id: string; afetados: PrazoAfetado[]; recalculados: PrazoRecalculado[] }>('POST', '/calendario/eventos', corpo),
  importarCalendario: (corpo: object) => chamar<{ importados: number; afetados: PrazoAfetado[]; recalculados: PrazoRecalculado[] }>('POST', '/calendario/importar', corpo),
  catalogoFeriados: (uf: string, municipio: string, ano: number) => chamar<{ ano: number; municipios: string[]; itens: ItemCatalogoFeriado[] }>('GET', `/calendario/catalogo?${new URLSearchParams({ uf, municipio, ano: String(ano) })}`),
  importarCatalogo: (corpo: object) => chamar<{ importados: number; recalculados: PrazoRecalculado[] }>('POST', '/calendario/catalogo/importar', corpo),
  historicoPrazo: (id: string) => chamar<HistoricoPrazo[]>('GET', `/prazos/${id}/historico`),
  painelPrazos: (dias = 14) => chamar<PainelPrazos>('GET', `/prazos/painel?dias=${dias}`),
  trocarResponsavelPrazo: (id: string, responsavelId: string) => chamar<{ id: string }>('PATCH', `/prazos/${id}/responsavel`, { responsavelId }),
  tiposConferencia: () => chamar<{ codigo: string; nome: string; dupla: boolean }[]>('GET', '/prazos/conferencia-dupla'),
  definirConferencia: (tipos: string[]) => chamar<{ tipos: string[] }>('PUT', '/prazos/conferencia-dupla', { tipos }),
  excluirEventoCalendario: (id: string) => chamar<{ id: string }>('DELETE', `/calendario/eventos/${id}`),
  nomesMonitorados: () => chamar<NomeMonitorado[]>('GET', '/nomes-monitorados'),
  criarNomeMonitorado: (corpo: object) => chamar<{ id: string }>('POST', '/nomes-monitorados', corpo),
  editarNomeMonitorado: (id: string, monitorar: boolean) => chamar<{ id: string }>('PATCH', `/nomes-monitorados/${id}`, { monitorar }),
  excluirNomeMonitorado: (id: string) => chamar<{ id: string }>('DELETE', `/nomes-monitorados/${id}`),
  capturarNome: (id: string) => chamar<{ recebidas: number; novas: number; mensagem: string }>('POST', `/nomes-monitorados/${id}/capturar`, {}),
  carteiraOab: (id: string) => chamar<CarteiraOab>('GET', `/oabs/${id}/carteira`),
  importarProcessos: (linhas: object[], simular: boolean, origem: 'oab' | 'csv') =>
    chamar<ResultadoImportacao>('POST', '/processos/importar', { linhas, simular, origem }),
  estatisticasIntimacoes: () => chamar<EstatisticasIntimacoes>('GET', '/intimacoes/estatisticas'),
  triarLote: (ids: string[], acao: string) => chamar<{ triadas: number }>('POST', '/intimacoes/triar-lote', { ids, acao }),
  agendarAudiencia: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/intimacoes/${id}/audiencia`, corpo),
  notaProcesso: (id: string, corpo: string) => chamar<{ id: string; mencoes: number }>('POST', `/processos/${id}/notas`, { corpo }),
  novaParte: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/processos/${id}/partes`, corpo),
  editarParte: (id: string, parteId: string, corpo: object) => chamar<{ id: string }>('PATCH', `/processos/${id}/partes/${parteId}`, corpo),
  removerParte: (id: string, parteId: string) => chamar<{ id: string }>('DELETE', `/processos/${id}/partes/${parteId}`),
  relacionar: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/processos/${id}/relacionados`, corpo),
  desrelacionar: (id: string, outroId: string) => chamar<{ id: string }>('DELETE', `/processos/${id}/relacionados/${outroId}`),
  sigilo: (id: string, sigiloso: boolean, acessos: string[]) => chamar<{ id: string }>('POST', `/processos/${id}/sigilo`, { sigiloso, acessos }),
  encerrarProcesso: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/processos/${id}/encerrar`, corpo),
  reativarProcesso: (id: string) => chamar<{ id: string }>('POST', `/processos/${id}/reativar`, {}),
  filtrosSalvos: () => chamar<{ id: string; nome: string; consulta: string }[]>('GET', '/filtros?tela=processos'),
  salvarFiltro: (nome: string, consulta: string) => chamar<{ id: string }>('POST', '/filtros', { nome, consulta, tela: 'processos' }),
  excluirFiltro: (id: string) => chamar<{ id: string }>('DELETE', `/filtros/${id}`),
  notificacoesNovas: (desde?: string) => chamar<{ agora: string; som: boolean; alertas: { id: string; nivel: string; titulo: string; corpo: string; link: string }[] }>(
    'GET', `/notificacoes/novas${desde ? `?desde=${encodeURIComponent(desde)}` : ''}`),
  preferencias: () => chamar<PreferenciasNotificacao>('GET', '/notificacoes/preferencias'),
  salvarPreferencias: (corpo: object) => chamar<PreferenciasNotificacao>('PUT', '/notificacoes/preferencias', corpo),
  configEmail: () => chamar<ConfigEmail | null>('GET', '/notificacoes/email'),
  salvarConfigEmail: (corpo: object) => chamar<{ ok: true }>('PUT', '/notificacoes/email', corpo),
  testarEmail: (resumo: boolean) => chamar<{ mensagem: string }>('POST', '/notificacoes/email/teste', { resumo }),
  tribunais: () => chamar<{ id: number; sigla: string; nome: string }[]>('GET', '/tribunais'),
  modelosEsteira: () => chamar<ModeloEsteira[]>('GET', '/esteiras/modelos'),
  salvarEsteira: (id: string, etapas: object[]) => chamar<{ id: string }>('PUT', `/esteiras/modelos/${id}/etapas`, { etapas }),
  tarefa: (id: string) => chamar<TarefaDetalhe>('GET', `/tarefas/${id}`),
  comentarTarefa: (id: string, corpo: string) => chamar<{ id: string; mencoes: number }>('POST', `/tarefas/${id}/comentarios`, { corpo }),
  criarPrazo: (corpo: object) => chamar<{ id: string; vencimento: string }>('POST', '/prazos', corpo),
  baixarPrazo: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/prazos/${id}/baixa`, corpo),
  cancelarPrazo: (id: string) => chamar<{ id: string }>('POST', `/prazos/${id}/cancelar`, {}),
  criarTarefa: (corpo: object) => chamar<{ id: string }>('POST', '/tarefas', corpo),
  editarTarefa: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/tarefas/${id}`, corpo),
  triarIntimacao: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/intimacoes/${id}/triar`, corpo),

  equipe: () => chamar<PessoaEquipe[]>('GET', '/equipe'),
  escritorio: () => chamar<Escritorio>('GET', '/escritorio'),
  configLoginExterno: () => chamar<ConfigLoginExterno>('GET', '/seguranca/login-externo'),
  salvarConfigLoginExterno: (corpo: object) => chamar<{ ok: true }>('PUT', '/seguranca/login-externo', corpo),
  linksPortal: (pessoaId: string) => chamar<LinkPortal[]>('GET', `/clientes/${pessoaId}/portal`),
  gerarLinkPortal: (pessoaId: string, validadeDias: number) => chamar<{ id: string; token: string; expiraEm: string }>('POST', `/clientes/${pessoaId}/portal`, { validadeDias }),
  revogarLinkPortal: (id: string) => chamar<{ id: string }>('POST', `/portal-acessos/${id}/revogar`, {}),
  compartilharDocumento: (id: string, compartilhar: boolean) => chamar<{ id: string }>('PATCH', `/documentos/${id}/compartilhar`, { compartilhar }),
  chavePush: () => chamar<{ chave: string }>('GET', '/push/chave'),
  aparelhosPush: () => chamar<AparelhoPush[]>('GET', '/push/aparelhos'),
  inscreverPush: (corpo: object) => chamar<{ id: string }>('POST', '/push/inscrever', corpo),
  desinscreverPush: (corpo: object) => chamar<{ ok: true }>('DELETE', '/push/inscrever', corpo),
  testarPush: () => chamar<{ enviados: number; removidos: number }>('POST', '/push/testar', {}),
  configAssinatura: () => chamar<ConfigAssinatura>('GET', '/assinaturas/config'),
  salvarConfigAssinatura: (corpo: object) => chamar<{ ok: true }>('PUT', '/assinaturas/config', corpo),
  testarAssinatura: () => chamar<{ mensagem: string }>('POST', '/assinaturas/testar', {}),
  assinaturas: (status?: string) => chamar<Assinatura[]>('GET', `/assinaturas${status ? `?status=${status}` : ''}`),
  enviarAssinatura: (documentoId: string, signatarios: object[]) => chamar<Assinatura>('POST', `/documentos/${documentoId}/assinatura`, { signatarios }),
  assinaturaManual: (documentoId: string, corpo: object) => chamar<Assinatura>('POST', `/documentos/${documentoId}/assinatura/manual`, corpo),
  atualizarAssinatura: (id: string) => chamar<Assinatura>('POST', `/assinaturas/${id}/atualizar`, {}),
  cancelarAssinatura: (id: string) => chamar<{ id: string }>('POST', `/assinaturas/${id}/cancelar`, {}),
  buscarInteiroTeor: (intimacaoId: string) => chamar<{ status: string; mensagem: string }>('POST', `/intimacoes/${intimacaoId}/inteiro-teor`, {}),
  enviarInteiroTeor: (intimacaoId: string, arquivoBase64: string) => chamar<{ status: string; mensagem: string }>('POST', `/intimacoes/${intimacaoId}/inteiro-teor/enviar`, { arquivoBase64 }),
  agendasExternas: () => chamar<AgendaExternaLigada[]>('GET', '/agendas-externas'),
  ligarAgendaExterna: (corpo: object) => chamar<{ id: string; eventos: number }>('POST', '/agendas-externas', corpo),
  sincronizarAgendaExterna: (id: string) => chamar<{ eventos: number }>('POST', `/agendas-externas/${id}/sincronizar`, {}),
  desligarAgendaExterna: (id: string) => chamar<{ id: string }>('DELETE', `/agendas-externas/${id}`),
  diarios: () => chamar<DiarioComplementar[]>('GET', '/diarios'),
  criarDiario: (corpo: object) => chamar<{ id: string; exemplo: string | null }>('POST', '/diarios', corpo),
  editarDiario: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/diarios/${id}`, corpo),
  apagarDiario: (id: string) => chamar<{ id: string }>('DELETE', `/diarios/${id}`),
  lerDiario: (id: string, data?: string) => chamar<LeituraDiario>('POST', `/diarios/${id}/ler`, { data }),
  enviarDiario: (id: string, data: string, arquivoBase64: string) => chamar<LeituraDiario>('POST', `/diarios/${id}/enviar`, { data, arquivoBase64 }),
  agenda: (de?: string, escopo?: 'minha' | 'todos', ate?: string) =>
    chamar<Agenda>('GET', `/agenda?${new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}), ...(escopo ? { escopo } : {}) })}`),
  painel: (de?: string, ate?: string) => chamar<Painel>('GET', `/relatorios/painel?${consulta({ de, ate })}`),
  exito: (de?: string, ate?: string) => chamar<Exito>('GET', `/relatorios/exito?${consulta({ de, ate })}`),
  relatorioProcessos: (f: { clienteId?: string; status?: string; responsavelId?: string; de?: string; ate?: string }) =>
    chamar<RelatorioProcessos>('GET', `/relatorios/processos?${consulta(f)}`),
  clientes: (busca?: string, inativos = false) =>
    chamar<ClienteResumo[]>('GET', `/clientes?${new URLSearchParams({ ...(busca ? { busca } : {}), ...(inativos ? { inativos: 'sim' } : {}) })}`),
  cliente: (id: string) => chamar<ClienteFicha>('GET', `/clientes/${id}`),
  criarCliente: (corpo: object) => chamar<{ id: string }>('POST', '/clientes', corpo),
  editarCliente: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/clientes/${id}`, corpo),
  registrarAtendimento: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/clientes/${id}/atendimentos`, corpo),
  cep: (cep: string) => chamar<{ encontrado: boolean; logradouro?: string; bairro?: string; cidade?: string; uf?: string }>('GET', `/cep/${cep}`),
  enviarDocumento: (corpo: object) => chamar<{ id: string }>('POST', '/documentos', corpo),
  excluirDocumento: (id: string) => chamar<{ id: string }>('DELETE', `/documentos/${id}`),
  fichaDocumento: (id: string) => chamar<FichaDocumento>('GET', `/documento/${id}`),
  organizarDocumento: (id: string, corpo: { pasta?: string; etiquetas?: string; descricao?: string }) => chamar<{ id: string }>('PATCH', `/documento/${id}`, corpo),
  novaVersao: (id: string, corpo: object) => chamar<{ id: string; versao: number }>('POST', `/documento/${id}/versoes`, corpo),
  compararVersoes: (id: string, de?: string, para?: string) =>
    chamar<Comparacao>('GET', `/documento/${id}/comparar?${new URLSearchParams(Object.entries({ de, para }).filter((e): e is [string, string] => !!e[1]))}`),
  documentoParaPdf: (id: string) => chamar<{ id: string; fiel: boolean }>('POST', `/documento/${id}/pdf`, {}),
  assinarIcp: (id: string, corpo: { certificadoBase64: string; senha: string; motivo?: string }) =>
    chamar<{ id: string; certificado: CertificadoIcp }>('POST', `/documento/${id}/assinar-icp`, corpo),
  resumirDocumento: (id: string) => chamar<{ resumo: string; em: string }>('POST', `/documento/${id}/resumo-ia`, {}),
  revisarContrato: (id: string) => chamar<{ pontos: PontoRevisado[]; resumo: string | null; em: string }>('POST', `/documento/${id}/revisao-ia`, {}),
  marcarRevisado: (id: string) => chamar<{ id: string }>('POST', `/documento/${id}/revisado`, {}),
  organizacaoAcervo: () => chamar<{ pastas: { pasta: string; documentos: number }[]; etiquetas: { etiqueta: string; documentos: number }[] }>('GET', '/acervo/organizacao'),
  listaAcervo: (f: { pasta?: string; etiqueta?: string }) =>
    chamar<DocumentoOrganizado[]>('GET', `/acervo/lista?${new URLSearchParams(Object.entries(f).filter((e): e is [string, string] => !!e[1]))}`),
  perguntarAcervo: (corpo: { pergunta: string; processoId?: string }) => chamar<RespostaAcervo>('POST', '/acervo/perguntar', corpo),
  digitalizar: (corpo: { processoId?: string; pessoaId?: string; nome?: string; descricao?: string; imagens: string[] }) =>
    chamar<{ id: string; paginas: number }>('POST', '/acervo/digitalizar', corpo),
  rascunhoIa: (intimacaoId: string, corpo: { modeloId?: string; instrucoes?: string }) =>
    chamar<{ id: string; processoId: string }>('POST', `/intimacoes/${intimacaoId}/rascunho-ia`, corpo),
  pontosRevisao: () => chamar<string[]>('GET', '/acervo/pontos-revisao'),
  definirPontosRevisao: (pontos: string) => chamar<{ pontos: string[] }>('PUT', '/acervo/pontos-revisao', { pontos }),
  previaModeloTexto: (corpo: { conteudo: string; processoId?: string; pessoaId?: string }) =>
    chamar<{ texto: string; faltando: string[]; desconhecidos: string[]; erros: string[] }>('POST', '/modelos/previa', corpo),
  condicoesModelo: () => chamar<[string, string][]>('GET', '/modelos/condicoes'),
  backups: () => chamar<SituacaoBackups>('GET', '/backups'),
  pedirBackup: () => chamar<{ ok: true }>('POST', '/backups', {}),
  agendaBackup: (horas: number) => chamar<{ horas: number }>('PUT', '/backups/agenda', { horas }),
  restaurarBackup: (nome: string) => chamar<{ ok: true }>('POST', `/backups/${encodeURIComponent(nome)}/restaurar`, {}),
  cancelarRestauracao: () => chamar<{ ok: true }>('POST', '/backups/restaurar/cancelar', {}),
  saudeServidor: () => chamar<SaudeServidor>('GET', '/servidor/saude'),
  verificarServidor: () => chamar<{ avisos: string[] }>('POST', '/servidor/verificar', {}),
  testarRestauracao: () => chamar<{ ok: true }>('POST', '/servidor/teste-restauracao', {}),
  copiaExterna: () => chamar<CopiaExterna>('GET', '/servidor/copia-externa'),
  configurarCopiaExterna: (dados: Record<string, unknown>) => chamar<{ ok: true }>('PUT', '/servidor/copia-externa', dados),
  desligarCopiaExterna: () => chamar<{ ok: true }>('DELETE', '/servidor/copia-externa'),
  copiarAgora: () => chamar<CopiaExterna['situacao']>('POST', '/servidor/copia-externa/agora', {}),
  listarCopias: () => chamar<{ destino: string; copias: { nome: string; tamanho: number; em: string }[] }>('POST', '/servidor/copia-externa/listar', { usarSalvo: true }),
  trazerCopia: (nome: string, confirmacao: string) => chamar<{ ok: true }>('POST', '/servidor/copia-externa/trazer', { usarSalvo: true, nome, confirmacao }),
  anexosNuvem: () => chamar<AnexosNuvem>('GET', '/servidor/anexos-nuvem'),
  configurarAnexosNuvem: (dados: Record<string, unknown>) => chamar<{ ok: true }>('PUT', '/servidor/anexos-nuvem', dados),
  desligarAnexosNuvem: () => chamar<{ ok: true }>('POST', '/servidor/anexos-nuvem/desligar', {}),
  removerAnexosNuvem: () => chamar<{ ok: true }>('DELETE', '/servidor/anexos-nuvem'),
  anexosAgora: () => chamar<AnexosNuvem['situacao']>('POST', '/servidor/anexos-nuvem/agora', {}),
  configurarCompactacao: (anos: string) => chamar<{ anos: number | null }>('PUT', '/servidor/compactacao', { anos }),
  compactarAgora: () => chamar<{ processos: number; andamentos: number }>('POST', '/servidor/compactacao/agora', {}),
  resumoFinanceiro: (mes?: string) => chamar<ResumoFinanceiro>('GET', `/financeiro/resumo${mes ? `?mes=${mes}` : ''}`),
  lancamentos: (filtro: Record<string, string | undefined>) =>
    chamar<Lancamento[]>('GET', `/financeiro/lancamentos?${new URLSearchParams(Object.entries(filtro).filter((e): e is [string, string] => !!e[1]))}`),
  criarLancamento: (corpo: object) => chamar<{ ids: string[] }>('POST', '/financeiro/lancamentos', corpo),
  baixarLancamento: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/financeiro/lancamentos/${id}/baixa`, corpo),
  estornarLancamento: (id: string) => chamar<{ id: string }>('POST', `/financeiro/lancamentos/${id}/estorno`, {}),
  cancelarLancamento: (id: string) => chamar<{ id: string }>('POST', `/financeiro/lancamentos/${id}/cancelar`, {}),
  extrato: (situacao = 'pendente') => chamar<{ itens: ItemExtrato[] }>('GET', `/financeiro/extrato?situacao=${situacao}`),
  importarExtrato: (arquivoBase64: string) => chamar<{ conta: string; itens: number; novos: number; repetidos: number; automaticos: number; saldo: number | null }>('POST', '/financeiro/extrato', { arquivoBase64 }),
  conciliar: (id: string, lancamentoId: string) => chamar<{ baixado: boolean }>('POST', `/financeiro/extrato/${id}/conciliar`, { lancamentoId }),
  lancarDoExtrato: (id: string, corpo: { categoria: string; descricao?: string }) => chamar<{ lancamentoId: string }>('POST', `/financeiro/extrato/${id}/lancar`, corpo),
  ignorarExtrato: (id: string, desfazer = false) => chamar<{ id: string }>('POST', `/financeiro/extrato/${id}/ignorar`, { desfazer }),
  dre: (ano?: string) => chamar<Dre>('GET', `/financeiro/dre${ano ? `?ano=${ano}` : ''}`),
  fluxoProjetado: (saldo?: string) => chamar<FluxoProjetado>('GET', `/financeiro/fluxo-projetado${saldo ? `?saldo=${encodeURIComponent(saldo)}` : ''}`),
  previstos: (processoId?: string) => chamar<HonorarioPrevisto[]>('GET', `/financeiro/honorarios-previstos${processoId ? `?processoId=${processoId}` : ''}`),
  prever: (processoId: string, corpo: object) => chamar<{ id: string; valor: number }>('POST', `/processos/${processoId}/honorarios-previstos`, corpo),
  lancarPrevisto: (id: string, corpo: { vencimento?: string; valor?: string }) => chamar<{ lancamentoId: string }>('POST', `/financeiro/honorarios-previstos/${id}/lancar`, corpo),
  previstoPerdido: (id: string) => chamar<{ id: string }>('POST', `/financeiro/honorarios-previstos/${id}/perdido`, {}),
  regua: () => chamar<Regua>('GET', '/financeiro/regua'),
  definirRegua: (corpo: object) => chamar<Regua>('PUT', '/financeiro/regua', corpo),
  executarRegua: () => chamar<{ enviados: number }>('POST', '/financeiro/regua/executar', {}),
  valoresHora: () => chamar<{ usuario_id: string; nome: string; valor: string | null }[]>('GET', '/financeiro/valores-hora'),
  definirValoresHora: (valores: { usuarioId: string; valor: string }[]) => chamar<{ ok: true }>('PUT', '/financeiro/valores-hora', { valores }),
  horas: (mes?: string) => chamar<{ mes: string; clientes: HorasCliente[] }>('GET', `/financeiro/horas${mes ? `?mes=${mes}` : ''}`),
  faturarHoras: (corpo: { mes: string; pessoaId: string; vencimento: string }) => chamar<{ lancamentoId: string; valor: number; minutos: number }>('POST', '/financeiro/horas/faturar', corpo),
  fatura: (id: string) => chamar<FaturaHoras>('GET', `/financeiro/faturas/${id}`),
  centros: () => chamar<CentroCusto[]>('GET', '/financeiro/centros'),
  criarCentro: (corpo: { nome: string; usuarioId?: string }) => chamar<{ id: string }>('POST', '/financeiro/centros', corpo),
  ativarCentro: (id: string, ativo: boolean) => chamar<{ id: string }>('POST', `/financeiro/centros/${id}/ativo`, { ativo }),
  ratearLancamento: (id: string, partes: { centroId: string; percentual: string }[]) => chamar<{ id: string }>('PUT', `/financeiro/lancamentos/${id}/centros`, { partes }),
  resultadoCentros: (de?: string, ate?: string) =>
    chamar<{ de: string; ate: string; centros: { centro: string; receitas: number; despesas: number; resultado: number }[] }>('GET', `/financeiro/centros/resultado?${new URLSearchParams(Object.entries({ de, ate }).filter((e): e is [string, string] => !!e[1]))}`),
  metas: (ano?: string) => chamar<{ ano: number; fracaoAno: number; metas: MetaFinanceira[] }>('GET', `/financeiro/metas${ano ? `?ano=${ano}` : ''}`),
  definirMeta: (corpo: object) => chamar<{ id: string }>('PUT', '/financeiro/metas', corpo),
  apagarMeta: (id: string) => chamar<{ id: string }>('DELETE', `/financeiro/metas/${id}`),
  planoContas: () => chamar<{ padrao: Record<string, string>; plano: Record<string, string> }>('GET', '/financeiro/plano-contas'),
  definirPlanoContas: (plano: Record<string, string>) => chamar<{ plano: Record<string, string> }>('PUT', '/financeiro/plano-contas', plano),
  criarAssinaturaAsaas: (contratoId: string, corpo: { forma: string; primeiroVencimento: string }) => chamar<{ assinatura: string; cobrancas: number }>('POST', `/financeiro/contratos/${contratoId}/assinatura`, corpo),
  cancelarAssinaturaAsaas: (contratoId: string) => chamar<{ id: string }>('DELETE', `/financeiro/contratos/${contratoId}/assinatura`),
  atualizarAssinaturas: () => chamar<{ novas: number }>('POST', '/financeiro/assinaturas/atualizar', {}),
  saldosAdiantamento: () => chamar<{ pessoa_id: string; nome: string; saldo: string; ultimo: string }[]>('GET', '/financeiro/adiantamentos'),
  contaAdiantamento: (pessoaId: string) => chamar<ContaAdiantamento>('GET', `/financeiro/adiantamentos/${pessoaId}`),
  movimentarAdiantamento: (corpo: object) => chamar<{ id: string; saldo: number }>('POST', '/financeiro/adiantamentos', corpo),
  usarAdiantamento: (lancamentoId: string) => chamar<{ id: string; saldo: number }>('POST', '/financeiro/adiantamentos/usar', { lancamentoId }),
  cancelarAdiantamento: (id: string) => chamar<{ id: string }>('POST', `/financeiro/adiantamentos/${id}/cancelar`, {}),
  gerarPreCadastro: (corpo: { nome?: string; pessoaId?: string; validadeDias?: number }) => chamar<{ id: string; token: string; expiraEm: string }>('POST', '/pre-cadastros', corpo),
  preCadastros: (status = 'todos') => chamar<PreCadastro[]>('GET', `/pre-cadastros?status=${status}`),
  preCadastro: (id: string) => chamar<PreCadastroDetalhe>('GET', `/pre-cadastros/${id}`),
  aprovarPreCadastro: (id: string) => chamar<{ pessoaId: string; documentos: number; conflito: { numero_cnj: string }[] }>('POST', `/pre-cadastros/${id}/aprovar`, {}),
  cancelarPreCadastro: (id: string) => chamar<{ id: string }>('POST', `/pre-cadastros/${id}/cancelar`, {}),
  mensagensCliente: (id: string) => chamar<{ pessoa: { nome: string }; itens: MensagemCliente[]; canais: { portal: boolean; email: boolean; whatsapp: boolean } }>('GET', `/clientes/${id}/mensagens`),
  enviarMensagemCliente: (id: string, corpo: { texto: string; canais: string; processoId?: string }) => chamar<{ canais: { canal: string; ok: boolean; erro?: string }[] }>('POST', `/clientes/${id}/mensagens`, corpo),
  mensagensNaoLidas: () => chamar<{ pessoa_id: string; nome: string; quantidade: number; ultima: string; texto: string; canal: string }[]>('GET', '/mensagens/nao-lidas'),
  recebimentoWhatsapp: () => chamar<{ configurado: boolean; verifyToken: string | null; caminho: string }>('GET', '/whatsapp/recebimento'),
  definirRecebimentoWhatsapp: (corpo: { appSecret: string; verifyToken?: string }) => chamar<{ verifyToken: string; caminho: string }>('PUT', '/whatsapp/recebimento', corpo),
  avisosCliente: (status = 'rascunho', processoId?: string) => chamar<AvisoCliente[]>('GET', `/avisos-cliente?status=${status}${processoId ? `&processoId=${processoId}` : ''}`),
  verificarAvisos: () => chamar<{ novos: number }>('POST', '/avisos-cliente/verificar', {}),
  novoAvisoCliente: (processoId: string, texto: string) => chamar<{ id: string }>('POST', `/processos/${processoId}/avisos-cliente`, { texto }),
  enviarAvisoCliente: (id: string, corpo: { texto?: string; canais: string; pedirAvaliacao: boolean }) => chamar<{ canais: { canal: string; ok: boolean; erro?: string }[] }>('POST', `/avisos-cliente/${id}/enviar`, corpo),
  descartarAvisoCliente: (id: string) => chamar<{ id: string }>('POST', `/avisos-cliente/${id}/descartar`, {}),
  pedirAvaliacao: (id: string, canais: string) => chamar<{ link: string; canais: { canal: string; ok: boolean; erro?: string }[] }>('POST', `/clientes/${id}/nps`, { canais }),
  nps: (dias?: number) => chamar<{ janela: number; enviadas: number; total: number; promotores: number; neutros: number; detratores: number; nps: number | null; media: number | null;
    respostas: { nota: number; comentario: string | null; respondida_em: string; cliente: string; pessoa_id: string; numero_cnj: string | null }[] }>('GET', `/nps${dias ? `?dias=${dias}` : ''}`),
  aniversariantes: (dias = 30) => chamar<Aniversariante[]>('GET', `/aniversariantes?dias=${dias}`),
  datasCliente: (id: string) => chamar<{ id: string; titulo: string; data: string; anual: boolean }[]>('GET', `/clientes/${id}/datas`),
  novaDataCliente: (id: string, corpo: { titulo: string; data: string; anual: boolean }) => chamar<{ id: string }>('POST', `/clientes/${id}/datas`, corpo),
  apagarDataCliente: (id: string) => chamar<{ id: string }>('DELETE', `/datas-cliente/${id}`),
  minhaAgendaPublica: () => chamar<{ agenda: AgendaPublica | null; slug: string | null; usuarioId: string }>('GET', '/agenda-publica/minha'),
  definirAgendaPublica: (corpo: object) => chamar<{ ok: true }>('PUT', '/agenda-publica/minha', corpo),
  paginaPublica: () => chamar<PaginaPublica>('GET', '/pagina-publica'),
  definirPaginaPublica: (corpo: object) => chamar<PaginaPublica>('PUT', '/pagina-publica', corpo),
  gravarAtendimento: (id: string, corpo: object) => chamar<{ id: string; documentoId: string | null }>('POST', `/clientes/${id}/atendimentos/gravacao`, corpo),
  conferenciaCaptura: () => chamar<{ diasSemFalta: number; semanaCompleta: boolean;
    dias: { dia: string; djen_esperado: number; djen_faltando: number; datajud_conferidos: number; datajud_faltando: number; erros: number }[];
    itens: { dia: string; fonte: string; alvo: string; esperado: number; encontrado: number; faltando: number; erro: string | null }[] }>('GET', '/conferencia-captura'),
  conferirCaptura: () => chamar<{ escritorios: number; djenFaltando: number; datajudFaltando: number }>('POST', '/conferencia-captura/agora', {}),
  sugestoes: () => chamar<{ id: string; tipo: string; texto: string; tela: string | null; com_diagnostico: boolean; encaminhada_em: string | null; erro_envio: string | null;
    resolvida_em: string | null; criado_em: string; autor: string; codigo: string | null; resposta: string | null; respondida_em: string | null }[]>('GET', '/sugestoes'),
  enviarSugestao: (corpo: object) => chamar<{ id: string; codigo: string | null; encaminhar: boolean }>('POST', '/sugestoes', corpo),
  implantacao: () => chamar<Implantacao>('GET', '/implantacao'),
  marcarImplantacao: (corpo: { chave: string; situacao?: string; observacao?: string }) => chamar<{ chave: string; situacao: string | null }>('POST', '/implantacao/marcar', corpo),
  apagarDemonstracao: (confirmacao: string) => chamar<{ linhas: number }>('POST', '/implantacao/apagar-demonstracao', { confirmacao }),
  termos: () => chamar<{ versao: string; aceitoEm: string | null }>('GET', '/termos'),
  aceitarTermos: (versao: string) => chamar<{ versao: string }>('POST', '/termos/aceitar', { versao }),
  termosAceites: () => chamar<{ nome: string; papel: string; aceito_em: string | null }[]>('GET', '/termos/aceites'),
  novidadesSituacao: (versao: string) => chamar<{ mostrar: boolean; versaoVista: string | null }>('GET', `/novidades/situacao?versao=${encodeURIComponent(versao)}`),
  novidadesVista: (versao: string) => chamar<{ versao: string }>('POST', '/novidades/vista', { versao }),
  sugestaoResolvida: (id: string) => chamar<{ id: string }>('POST', `/sugestoes/${id}/resolvida`, {}),
  ausencias: () => chamar<{ hoje: string; itens: Ausencia[] }>('GET', '/ausencias'),
  novaAusencia: (corpo: object) => chamar<{ id: string }>('POST', '/ausencias', corpo),
  cancelarAusencia: (id: string) => chamar<{ id: string }>('POST', `/ausencias/${id}/cancelar`, {}),
  pendenciasAusencia: (id: string) => chamar<{ usuario_id: string; inicio: string; fim: string; substituto_id: string | null;
    prazos: { id: string; descricao: string; vencimento: string; numero_cnj: string }[]; tarefas: { id: string; titulo: string; data: string | null; status: string; numero_cnj: string | null }[] }>('GET', `/ausencias/${id}/pendencias`),
  redistribuir: (id: string, corpo: { paraId?: string; prazos: string[]; tarefas: string[] }) => chamar<{ prazos: number; tarefas: number }>('POST', `/ausencias/${id}/redistribuir`, corpo),
  produtividade: (de?: string, ate?: string) => chamar<{ de: string; ate: string; todos: boolean; pessoas: Produtividade[] }>('GET', `/equipe/produtividade?${new URLSearchParams(Object.entries({ de, ate }).filter((e): e is [string, string] => !!e[1]))}`),
  treinamento: () => chamar<Treinamento>('GET', '/treinamento'),
  marcarPasso: (passo: string, desfazer = false) => chamar<{ passo: string }>('POST', `/treinamento/${encodeURIComponent(passo)}`, { desfazer }),
  treinamentoEquipe: () => chamar<{ id: string; nome: string; papel: string; total: number; concluidos: number }[]>('GET', '/treinamento/equipe'),
  canaisChat: () => chamar<{ id: string; tipo: string; nome: string; niveis: string[]; ativo: boolean; ultimo_envio: string | null; ultimo_erro: string | null; urlFinal: string }[]>('GET', '/integracoes/chat'),
  novoCanalChat: (corpo: object) => chamar<{ id: string }>('POST', '/integracoes/chat', corpo),
  apagarCanalChat: (id: string) => chamar<{ id: string }>('DELETE', `/integracoes/chat/${id}`),
  testarCanalChat: (id: string) => chamar<{ ok: true }>('POST', `/integracoes/chat/${id}/testar`, {}),
  chavesApi: () => chamar<{ id: string; nome: string; prefixo: string; escrita: boolean; criado_em: string; criado_por: string; ultimo_uso: string | null; usos: number; revogada_em: string | null }[]>('GET', '/integracoes/chaves'),
  novaChaveApi: (corpo: { nome: string; escrita: boolean }) => chamar<{ id: string; chave: string }>('POST', '/integracoes/chaves', corpo),
  revogarChaveApi: (id: string) => chamar<{ id: string }>('POST', `/integracoes/chaves/${id}/revogar`, {}),
  novaFilial: (corpo: object) => chamar<{ id: string; grupo: string }>('POST', '/filiais', corpo),
  consolidado: () => chamar<{ grupo: string | null; escritorios: { id: string; nome: string; atual: boolean; processos_ativos: number; processos_novos_mes: number; prazos_abertos: number; prazos_vencidos: number; recebido_mes: string; a_receber: string; pessoas: number }[];
    total?: Record<string, number> }>('GET', '/grupo/consolidado'),
  apresentacao: () => chamar<Apresentacao>('GET', '/apresentacao'),
  importarOutros: (corpo: { tipo: string; arquivoNome: string; arquivoBase64: string; confirmar: boolean }) => chamar<ResultadoImportacao>('POST', '/importar/outros', corpo),
  contratos: (pessoaId?: string) => chamar<ContratoHonorarios[]>('GET', `/financeiro/contratos${pessoaId ? `?pessoaId=${pessoaId}` : ''}`),
  criarContrato: (corpo: object) => chamar<{ id: string }>('POST', '/financeiro/contratos', corpo),
  mudarContrato: (id: string, status: string) => chamar<{ id: string }>('PATCH', `/financeiro/contratos/${id}`, { status }),
  salvarRateio: (contratoId: string, participantes: object[]) => chamar<{ escritorio: number }>('PUT', `/financeiro/contratos/${contratoId}/rateio`, { participantes }),
  repasses: (situacao = 'pendente') => chamar<Repasses>('GET', `/financeiro/repasses?situacao=${situacao}`),
  pagarRepasse: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/financeiro/repasses/${id}/pagar`, corpo),
  desfazerRepasse: (id: string) => chamar<{ id: string }>('POST', `/financeiro/repasses/${id}/desfazer`, {}),
  configCobranca: () => chamar<ConfigCobranca>('GET', '/financeiro/cobranca/config'),
  salvarConfigCobranca: (corpo: object) => chamar<{ ok: true }>('PUT', '/financeiro/cobranca/config', corpo),
  testarCobranca: () => chamar<{ mensagem: string }>('POST', '/financeiro/cobranca/testar', {}),
  pix: (lancamentoId: string) => chamar<PixCopiaECola>('GET', `/financeiro/lancamentos/${lancamentoId}/pix`),
  paginaCobranca: (lancamentoId: string) => chamar<PaginaCobranca>('GET', `/financeiro/lancamentos/${lancamentoId}/cobranca`),
  emitirCobranca: (lancamentoId: string, forma: string) => chamar<CobrancaResumo>('POST', `/financeiro/lancamentos/${lancamentoId}/cobranca`, { forma }),
  cancelarCobranca: (id: string) => chamar<{ id: string }>('POST', `/financeiro/cobrancas/${id}/cancelar`, {}),
  atualizarCobrancas: () => chamar<{ pagas: number; notas: number }>('POST', '/financeiro/cobrancas/atualizar', {}),
  notas: (de?: string, ate?: string) => chamar<NotaFiscal[]>('GET', `/financeiro/notas?${new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}) })}`),
  emitirNota: (lancamentoId: string, descricao?: string) => chamar<{ id: string; status: string }>('POST', `/financeiro/lancamentos/${lancamentoId}/nota`, { descricao }),
  notaManual: (lancamentoId: string, corpo: object) => chamar<{ id: string }>('POST', `/financeiro/lancamentos/${lancamentoId}/nota/manual`, corpo),
  cancelarNota: (id: string) => chamar<{ id: string; status: string }>('POST', `/financeiro/notas/${id}/cancelar`, {}),
  recibo: (id: string) => chamar<Recibo>('GET', `/financeiro/recibo/${id}`),
  prestacao: (pessoaId: string, de?: string, ate?: string) =>
    chamar<PrestacaoContas>('GET', `/financeiro/prestacao/${pessoaId}?${new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}) })}`),
  editarEvento: (id: string, corpo: object) => chamar<{ id: string; alterados: number }>('PATCH', `/agenda/${id}`, corpo),
  salas: () => chamar<Sala[]>('GET', '/salas'),
  marcarTour: (refazer = false) => chamar<{ ok: true }>('POST', '/notificacoes/tour', { refazer }),
  errosInterface: () => chamar<{ mensagem: string; vezes: number; ultimo: string; primeiro: string; tela: string | null; referencia: string | null; navegador: string | null }[]>('GET', '/diagnostico/erros'),
  limparErrosInterface: () => chamar<{ ok: true }>('DELETE', '/diagnostico/erros'),
  diagnostico: () => chamar<{ banco: string; node: string; documentos: number; documentosCifrados: number; noArSeg: number }>('GET', '/diagnostico'),
  configIa: () => chamar<ConfigIa>('GET', '/ia/config'),
  salvarIa: (corpo: object) => chamar<{ ok: true }>('PUT', '/ia/config', corpo),
  removerIa: () => chamar<{ ok: true }>('DELETE', '/ia/config'),
  testarIa: () => chamar<{ mensagem: string }>('POST', '/ia/testar', {}),
  resumirProcesso: (id: string) => chamar<{ resumo: string; em: string }>('POST', `/processos/${id}/resumo-ia`, {}),
  contatos: (busca?: string, categoria?: string) => chamar<ContatoResumo[]>('GET', `/contatos?${consulta({ busca, categoria })}`),
  contato: (id: string) => chamar<ContatoFicha>('GET', `/contatos/${id}`),
  criarContato: (corpo: object) => chamar<{ id: string }>('POST', '/contatos', corpo),
  editarContato: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/contatos/${id}`, corpo),
  ligarContato: (processoId: string, corpo: object) => chamar<{ id: string }>('POST', `/processos/${processoId}/contatos`, corpo),
  desligarContato: (processoId: string, pessoaId: string, papel: string) => chamar<{ id: string }>('DELETE', `/processos/${processoId}/contatos/${pessoaId}/${papel}`),
  importarClientes: (corpo: object) => chamar<PreviaImportacao>('POST', '/clientes/importar', corpo),
  funil: () => chamar<Funil>('GET', '/funil'),
  criarOportunidade: (corpo: object) => chamar<{ id: string; pessoaId: string }>('POST', '/funil', corpo),
  editarOportunidade: (id: string, corpo: object) => chamar<{ id: string; pessoaId: string }>('PATCH', `/funil/${id}`, corpo),
  modelos: () => chamar<ModeloResumo[]>('GET', '/modelos'),
  modelo: (id: string) => chamar<Modelo>('GET', `/modelos/${id}`),
  camposModelo: () => chamar<GrupoCampos[]>('GET', '/modelos/campos'),
  criarModelo: (corpo: object) => chamar<{ id: string }>('POST', '/modelos', corpo),
  editarModelo: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/modelos/${id}`, corpo),
  duplicarModelo: (id: string) => chamar<{ id: string }>('POST', `/modelos/${id}/duplicar`, {}),
  excluirModelo: (id: string) => chamar<{ id: string }>('DELETE', `/modelos/${id}`),
  gerarModelo: (id: string, corpo: object) => chamar<ModeloGerado>('POST', `/modelos/${id}/gerar`, corpo),
  salvarModelo: (id: string, corpo: object) => chamar<{ id: string; faltando: string[] }>('POST', `/modelos/${id}/salvar`, corpo),
  buscarDocumentos: (f: { q: string; processoId?: string; pessoaId?: string }) =>
    chamar<{ resultados: ResultadoBusca[]; pendentes: number }>('GET', `/documentos/busca?${consulta(f)}`),
  criarSala: (corpo: object) => chamar<{ id: string }>('POST', '/salas', corpo),
  editarSala: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/salas/${id}`, corpo),
  disponibilidade: (f: { de: string; dias?: string; duracao?: string; participantes?: string; salaId?: string }) =>
    chamar<Disponibilidade>('GET', `/agenda/disponibilidade?${consulta(f)}`),
  assinatura: () => chamar<{ ativa: boolean }>('GET', '/agenda/assinatura'),
  gerarAssinatura: () => chamar<{ token: string }>('POST', '/agenda/assinatura', {}),
  apagarAssinatura: () => chamar<{ ok: true }>('DELETE', '/agenda/assinatura'),
  timesheet: (f: { de?: string; ate?: string; usuarioId?: string; clienteId?: string; processoId?: string }) =>
    chamar<Timesheet>('GET', `/timesheet?${consulta(f)}`),
  cronometro: () => chamar<Apontamento | null>('GET', '/timesheet/rodando'),
  iniciarCronometro: (corpo: object) => chamar<{ id: string; parado: { id: string; minutos: number } | null }>('POST', '/timesheet/iniciar', corpo),
  pararCronometro: () => chamar<{ id: string; minutos: number }>('POST', '/timesheet/parar', {}),
  lancarHoras: (corpo: object) => chamar<{ id: string }>('POST', '/timesheet', corpo),
  excluirApontamento: (id: string) => chamar<{ id: string }>('DELETE', `/timesheet/${id}`),
  criarUsuario: (corpo: object) => chamar<{ id: string; convite?: { codigo: string; expiraEm: string } }>('POST', '/usuarios', corpo),
  convidar: (id: string) => chamar<{ id: string; convite: { codigo: string; expiraEm: string } }>('POST', `/usuarios/${id}/convite`, {}),
  editarUsuario: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/usuarios/${id}`, corpo),
  redefinirSenha: (id: string, senha: string) => chamar<{ id: string }>('POST', `/usuarios/${id}/senha`, { senha }),
  trocarMinhaSenha: (atual: string, nova: string) => chamar<{ ok: true; token: string }>('POST', '/auth/senha', { atual, nova }),
  preparar2fa: () => chamar<{ segredo: string; url: string }>('POST', '/seguranca/2fa/preparar', {}),
  confirmar2fa: (codigo: string) => chamar<{ ok: true }>('POST', '/seguranca/2fa/confirmar', { codigo }),
  desligar2fa: (codigo: string) => chamar<{ ok: true }>('POST', '/seguranca/2fa/desligar', { codigo }),
  desligar2faDe: (id: string) => chamar<{ id: string }>('POST', `/usuarios/${id}/2fa/desligar`, {}),
  encerrarSessoes: () => chamar<{ ok: true; token: string }>('POST', '/seguranca/sessoes/encerrar', {}),
  encerrarSessoesDe: (id: string) => chamar<{ id: string }>('POST', `/usuarios/${id}/sessoes/encerrar`, {}),
  segurancaEquipe: () => chamar<SegurancaPessoa[]>('GET', '/seguranca/equipe'),
  politica: () => chamar<PoliticaSeguranca>('GET', '/seguranca/politica'),
  salvarPolitica: (corpo: Record<string, unknown>) => chamar<{ ok: true }>('PUT', '/seguranca/politica', corpo),
  permissoes: () => chamar<PermissaoPapel[]>('GET', '/seguranca/permissoes'),
  salvarPermissoes: (permitidas: string[]) => chamar<{ ok: true }>('PUT', '/seguranca/permissoes', { permitidas }),
  auditoria: (filtro: Record<string, string | undefined>) => chamar<PaginaAuditoria>('GET', `/auditoria?${new URLSearchParams(Object.entries(filtro).filter((x): x is [string, string] => !!x[1]))}`),
  editarEscritorio: (corpo: object) => chamar<{ ok: true }>('PATCH', '/escritorio', corpo),
  criarEvento: (corpo: object) => chamar<{ id: string; ocorrencias: number }>('POST', '/agenda', corpo),
  cancelarEvento: (id: string, escopo?: string) => chamar<{ id: string; cancelados: number }>('POST', `/agenda/${id}/cancelar`, { escopo }),
  alertas: () => chamar<Alerta[]>('GET', '/alertas'),
  resumoAlertas: () => chamar<{ naoLidos: number; criticos: number }>('GET', '/alertas/resumo'),
  cienteAlerta: (id: string) => chamar<{ id: string }>('POST', `/alertas/${id}/ciente`, {}),
  marcarLidos: () => chamar<{ marcados: number }>('POST', '/alertas/lidos', {}),
  oabs: () => chamar<Oab[]>('GET', '/oabs'),
  criarOab: (corpo: object) => chamar<{ id: string }>('POST', '/oabs', corpo),
  editarOab: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/oabs/${id}`, corpo),
  capturarOab: (id: string) => chamar<{ recebidas: number; novas: number; mensagem: string }>('POST', `/oabs/${id}/capturar`, {}),
};
