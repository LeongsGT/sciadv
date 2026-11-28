import 'server-only';
import { connection } from 'next/server';

// Cliente da API usado só em Server Components. Em desenvolvimento, escritório e usuário
// vêm de variáveis de ambiente (AUTH_MODE=dev na API); a sessão real substitui isto.

// Lido a cada chamada: no app de desktop a porta da API muda a cada abertura.
const apiUrl = () => process.env.SCIADV_API_URL ?? 'http://localhost:3001';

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
  // Os dados são sempre do momento da requisição. Sem isto, o build pré-renderiza a
  // página e grava no HTML o resultado (ou o erro) da chamada feita durante o build.
  await connection();
  const API_URL = apiUrl();
  let resposta: Response;
  try {
    resposta = await fetch(`${API_URL}${caminho}`, { headers: cabecalhos(), cache: 'no-store' });
  } catch {
    throw new ErroApi(`O serviço de dados do SciAdv não respondeu (${API_URL}). Feche e abra o SciAdv de novo.`);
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
