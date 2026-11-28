import 'server-only';

// Cliente da API usado só em Server Components. Em desenvolvimento, escritório e usuário
// vêm de variáveis de ambiente (AUTH_MODE=dev na API); a sessão real substitui isto.

const API_URL = process.env.SCIADV_API_URL ?? 'http://localhost:3001';

function cabecalhos(): HeadersInit {
  const escritorio = process.env.SCIADV_DEV_ESCRITORIO_ID;
  const usuario = process.env.SCIADV_DEV_USUARIO_ID;
  if (!escritorio || !usuario) {
    throw new Error('Defina SCIADV_DEV_ESCRITORIO_ID e SCIADV_DEV_USUARIO_ID em apps/web/.env.local');
  }
  return { 'x-escritorio-id': escritorio, 'x-usuario-id': usuario };
}

export class ErroApi extends Error {}

async function obter<T>(caminho: string): Promise<T> {
  let resposta: Response;
  try {
    resposta = await fetch(`${API_URL}${caminho}`, { headers: cabecalhos(), cache: 'no-store' });
  } catch {
    throw new ErroApi(`Não foi possível falar com a API em ${API_URL}. Ela está rodando (pnpm dev)?`);
  }
  if (!resposta.ok) {
    throw new ErroApi(`API respondeu ${resposta.status} em ${caminho}`);
  }
  return resposta.json() as Promise<T>;
}

export interface PrazoCockpit {
  id: string;
  descricao: string;
  data_vencimento: string;
  numero_cnj: string;
  classe: string | null;
  responsavel: string;
  meu: boolean;
  marcos: { tipo: string; limite_em: string; concluido: boolean }[] | null;
}

export interface Cockpit {
  usuario: { nome: string; papel: string; escritorio: string };
  hoje: string;
  limitePrazos: string;
  alertasCriticos: { id: string; tipo: string; titulo: string; corpo: string; criado_em: string }[];
  prazos: PrazoCockpit[];
  audienciasHoje: {
    id: string; titulo: string; inicio: string; fim: string; modalidade: string | null;
    link_sala: string | null; endereco: string | null; numero_cnj: string | null;
  }[];
  aguardandoRevisao: { id: string; titulo: string; data_interna: string | null; responsavel: string | null; numero_cnj: string | null }[];
  intimacoes: { pendentes: number; verificar: number };
}

export interface ProcessoResumo {
  id: string;
  numero_cnj: string;
  classe: string | null;
  area: string | null;
  fase: string | null;
  status: string;
  sigiloso_interno: boolean;
  tribunal: string | null;
  responsavel: string | null;
  prazos_abertos: number;
  proximo_vencimento: string | null;
}

export const api = {
  cockpit: () => obter<Cockpit>('/cockpit'),
  processos: (busca?: string) =>
    obter<ProcessoResumo[]>(`/processos${busca ? `?busca=${encodeURIComponent(busca)}` : ''}`),
};
