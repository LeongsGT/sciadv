// Chamadas da API: procurações, poderes e validade de documento (backlog 421 e 432).
import { chamar, consulta } from './nucleo';

/** Quem recebe os poderes. Nome é o mínimo; OAB e UF entram quando é advogado. */
export interface Outorgado {
  nome: string;
  oab: string | null;
  uf: string | null;
  usuarioId: string | null;
}

export interface Procuracao {
  id: string;
  especie: 'procuracao' | 'substabelecimento';
  pessoa_id: string | null;
  outorgante_nome: string | null;
  /** O nome do cliente cadastrado, ou o que foi digitado à mão. */
  outorgante: string | null;
  origem_id: string | null;
  com_reserva: boolean | null;
  outorgados: Outorgado[];
  poderes: string[];
  poderes_texto: string | null;
  abrangencia: 'geral' | 'processos';
  assinada_em: string | null;
  valida_ate: string | null;
  documento_id: string | null;
  estado: string;
  revogada_em: string | null;
  revogacao_motivo: string | null;
  observacao: string | null;
  criado_em: string;
  /** Calculado na consulta: a validade já passou. */
  vencida: boolean;
  /** Vigente de verdade: o estado diz vigente e a validade ainda não passou. */
  vale_hoje: boolean;
  dias_para_vencer: number | null;
  processos_vinculados: number;
}

export interface ProcuracaoDetalhe extends Procuracao {
  processos: { processo_id: string; numero: string; classe: string | null; juntada_em: string | null; documento_id: string | null }[];
  substabelecimentos: { id: string; com_reserva: boolean | null; estado: string; outorgados: Outorgado[]; assinada_em: string | null; vencida: boolean }[];
}

export interface Poder {
  codigo: string;
  rotulo: string;
  base: string;
  explicacao: string;
  grupo: 'geral' | 'especial';
}

/** Um processo da carteira no painel do que falta, com a cobertura que ele tem (ou não tem). */
export interface ProcessoCoberto {
  id: string;
  numero: string;
  classe: string | null;
  clientes: string | null;
  cobertura: 'direta' | 'geral' | null;
  vence_em: string | null;
  vencendo: boolean;
  procuracao_id: string | null;
}

export interface DocumentoVencendo {
  id: string;
  nome_arquivo: string;
  descricao: string | null;
  tipo: string;
  valido_ate: string;
  validade_avisada_em: string | null;
  dias_para_vencer: number;
  vencido: boolean;
  processo_id: string | null;
  numero: string | null;
  pessoa: string | null;
}

export const apiProcuracoes = {
  poderes: () =>
    chamar<{
      exaustiva: boolean;
      observacao: string;
      gerais: Poder[];
      especiais: Poder[];
    }>('GET', '/poderes'),

  procuracoes: (filtros: Record<string, string | undefined> = {}) =>
    chamar<{ vencendoEm: number | null; procuracoes: Procuracao[] }>('GET', `/procuracoes?${consulta(filtros)}`),
  procuracao: (id: string) => chamar<ProcuracaoDetalhe>('GET', `/procuracoes/${id}`),
  criarProcuracao: (corpo: object) =>
    chamar<{ id: string; especie: string; estado: string; abrangencia: string; valida_ate: string | null }>('POST', '/procuracoes', corpo),
  alterarProcuracao: (id: string, corpo: object) =>
    chamar<{ id: string; estado: string; abrangencia: string; valida_ate: string | null }>('PATCH', `/procuracoes/${id}`, corpo),
  revogarProcuracao: (id: string, corpo: object) =>
    chamar<{
      id: string; estado: string; revogadaEm: string;
      substabelecimentosAindaVigentes: string[]; aviso: string | null;
    }>('POST', `/procuracoes/${id}/revogar`, corpo),
  substabelecer: (id: string, corpo: object) =>
    chamar<{
      id: string; especie: string; com_reserva: boolean; origem_id: string; estado: string;
      poderes: string[]; valida_ate: string | null; aviso: string | null;
    }>('POST', `/procuracoes/${id}/substabelecer`, corpo),
  vincularProcessoProcuracao: (id: string, corpo: object) =>
    chamar<{ procuracao_id: string; processo_id: string; juntada_em: string | null; documento_id: string | null }>('POST', `/procuracoes/${id}/processos`, corpo),
  desvincularProcessoProcuracao: (id: string, processoId: string) =>
    chamar<{ removido: true }>('DELETE', `/procuracoes/${id}/processos/${processoId}`),

  oQueFaltaProcuracao: (dias = 30) =>
    chamar<{
      dias: number;
      resumo: { processos: number; cobertos: number; semProcuracao: number; cobertosPorProcuracaoGeral: number; vencendo: number };
      semProcuracao: ProcessoCoberto[];
      vencendo: ProcessoCoberto[];
      processos: ProcessoCoberto[];
    }>('GET', `/o-que-falta?dias=${dias}`),

  documentosVencendo: (dias = 30) =>
    chamar<{ dias: number; documentos: DocumentoVencendo[] }>('GET', `/documentos-vencendo?dias=${dias}`),
  validadeDoDocumento: (id: string, validoAte: string | null) =>
    chamar<{ id: string; validoAte: string | null }>('PATCH', `/documentos/${id}/validade`, { validoAte }),

  avisarVencimentos: () => chamar<{ alertas: number }>('POST', '/procuracoes/avisar-vencimentos', {}),
};
