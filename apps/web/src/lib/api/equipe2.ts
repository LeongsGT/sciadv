// Chamadas da API: produtividade por peso e gestão da equipe (backlog 341 a 360).
import { chamar } from './nucleo';

export interface TipoTarefa { id: string; nome: string; pontos: number; minutos_tipicos: number | null; ativo: boolean; usos: number }

export interface PessoaPlacar {
  id: string; nome: string; papel: string; pontos: number; tarefas: number; minutos: number; meta: number | null;
  prazos_no_prazo: number; situacao: string; esperado: number | null; razao: number | null;
}

export interface Placar {
  de: string; ate: string; todos: boolean; metaEquipe: number | null; pontosEquipe: number;
  dias: { corridos: number; totais: number }; pessoas: PessoaPlacar[];
}

export interface Peso {
  tipo: string; pontos: number; minutosTipicos: number | null; amostras: number; minutosMedianos: number | null;
  pontosPorHoraDoTipo: number | null; pontosPorHoraDoEscritorio: number | null; sugestao: number | null; diferencaPct: number | null;
}

export interface ItemDoDia { tipo: 'prazo' | 'tarefa'; id: string; titulo: string; pontos: number; inadiavel: boolean; quando: string | null }
export interface MeuDia { cabe: ItemDoDia[]; empurrado: ItemDoDia[]; capacidade: number; usado: number; estourou: boolean }

export interface ItemBonus { usuarioId?: string; nome: string; pontos: number; prazosNoPrazo?: number; parte: number; valorCentavos: number }

export const apiEquipe2 = {
  tiposTarefa: () => chamar<{ itens: TipoTarefa[]; gestao: boolean }>('GET', '/pontos/tipos'),
  salvarTipoTarefa: (corpo: object) => chamar<{ id: string }>('PUT', '/pontos/tipos', corpo),
  apagarTipoTarefa: (id: string) => chamar<{ id: string; apagado?: boolean; desligado?: boolean }>('DELETE', `/pontos/tipos/${id}`),
  placar: (de?: string, ate?: string) =>
    chamar<Placar>('GET', `/pontos?${new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}) })}`),
  salvarMeta: (corpo: { mes: string; pontos: number; usuarioId?: string }) => chamar<{ mes: string; pontos: number }>('PUT', '/pontos/metas', corpo),
  pesos: () => chamar<{ itens: Peso[] }>('GET', '/pontos/pesos'),
  custoPorPonto: (meses = 6) =>
    chamar<{ meses: { mes: string; despesasCentavos: number; pontos: number; tarefas: number; custoPorPontoCentavos: number | null }[]; aviso: string | null }>(
      'GET', `/pontos/custo?meses=${meses}`),
  bonus: () => chamar<{ itens: { id: string; inicio: string; fim: string; total_centavos: string; regra: Record<string, unknown>; fechado_em: string | null; criado_por: string | null; itens: { nome: string; pontos: number; prazos: number; parte: string; valor_centavos: string }[] }[] }>('GET', '/pontos/bonus'),
  calcularBonus: (corpo: object) =>
    chamar<{ simulacao: boolean; id?: string; inicio: string; fim: string; totalCentavos: number; itens: ItemBonus[] }>('POST', '/pontos/bonus', corpo),
  meuDia: () => chamar<MeuDia>('GET', '/pontos/meu-dia'),

  configEquipe: () => chamar<{
    config: { pontos_por_dia: number; max_processos: number | null; horas_semana: number; exigir_aceite: boolean; aceite_horas: number };
    pessoas: { id: string; nome: string; papel: string; pontos_por_dia: number | null; max_processos: number | null; horas_semana: number | null; saida_em: string | null; processos: number }[];
    gestao: boolean;
  }>('GET', '/equipe/config'),
  salvarConfigEquipe: (corpo: object) => chamar<{ ok: true }>('PUT', '/equipe/config', corpo),
  salvarPessoaEquipe: (id: string, corpo: object) => chamar<{ id: string }>('PATCH', `/equipe/pessoas/${id}`, corpo),

  foco: () => chamar<{ meu: { ate: string; motivo: string | null } | null }>('GET', '/equipe/foco'),
  entrarEmFoco: (corpo: { minutos: number; motivo?: string }) => chamar<{ minutos: number; aviso: string }>('POST', '/equipe/foco', corpo),
  sairDoFoco: () => chamar<{ ok: true }>('DELETE', '/equipe/foco'),

  conhecimento: (busca?: string, tela?: string) =>
    chamar<{ itens: { id: string; titulo: string; resumo: string; etiquetas: string[]; tela: string | null; atualizado_em: string; atualizado_por: string | null }[]; gestao: boolean }>(
      'GET', `/equipe/conhecimento?${new URLSearchParams({ ...(busca ? { busca } : {}), ...(tela ? { tela } : {}) })}`),
  artigo: (id: string) =>
    chamar<{ id: string; titulo: string; texto: string; etiquetas: string[]; tela: string | null; atualizado_em: string; atualizado_por: string | null }>('GET', `/equipe/conhecimento/${id}`),
  salvarArtigo: (corpo: object) => chamar<{ id: string }>('PUT', '/equipe/conhecimento', corpo),
  apagarArtigo: (id: string) => chamar<{ id: string }>('DELETE', `/equipe/conhecimento/${id}`),

  desempenho: (de?: string, ate?: string) =>
    chamar<{
      de: string; ate: string; todos: boolean;
      pessoas: { id: string; nome: string; papel: string; pontos: number; tarefas: number; prazos: number; prazos_no_prazo: number; devolucoes: number; nao_aceitas: number; prazos_reabertos: number; minutos: number }[];
      avaliacoes: { id: string; usuario_id: string; nome: string; inicio: string; fim: string; nota: number | null; pontos_fortes: string | null; a_melhorar: string | null; combinado: string | null; vista_em: string | null; numeros: Record<string, number>; criado_por: string | null }[];
    }>('GET', `/equipe/desempenho?${new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}) })}`),
  avaliar: (corpo: object) => chamar<{ id: string; numeros: Record<string, number> }>('POST', '/equipe/desempenho', corpo),
  marcarAvaliacaoVista: (id: string) => chamar<{ id: string }>('POST', `/equipe/desempenho/${id}/vista`, {}),

  jornada: (semanas = 8) =>
    chamar<{ itens: { nome: string; usuario_id: string; papel: string; contratada: number; semana: string; inicio_semana: string; horas: number }[] }>('GET', `/equipe/jornada?semanas=${semanas}`),
  escala: (dias = 60) =>
    chamar<{ plantoes: { id: string; nome: string; inicio: string; fim: string }[]; ausencias: { id: string; nome: string; inicio: string; fim: string; motivo: string; substituto: string | null }[] }>('GET', `/equipe/escala?dias=${dias}`),
  pautaDaEquipe: () => chamar<{
    hoje: string;
    atrasados: { id: string; descricao: string; processo: string; vence: string; responsavel: string | null }[];
    semana: { id: string; descricao: string; processo: string; vence: string; responsavel: string | null }[];
    travadas: { id: string; titulo: string; responsavel: string | null; atualizado_em: string; processo: string | null }[];
    semDono: { id: string; titulo: string }[];
    semAceite: { id: string; titulo: string; responsavel: string | null; delegada_em: string }[];
    carteiraEstourada: { nome: string; processos: number; teto: number }[];
  }>('GET', '/equipe/pauta'),
  pendenciasDaPessoa: (id: string) => chamar<{
    pessoa: string; saidaEm: string | null;
    processos: { id: string; numero: string; classe: string | null }[];
    prazos: { id: string; descricao: string; vence: string }[];
    tarefas: { id: string; titulo: string }[];
    audiencias: { id: string; titulo: string; inicio: string }[];
    clientes: number;
  }>('GET', `/equipe/pessoas/${id}/pendencias`),
  transferirCarteira: (id: string, paraId: string) =>
    chamar<{ processos: number; prazos: number; tarefas: number }>('POST', `/equipe/pessoas/${id}/transferir`, { paraId }),
  participacaoNoProcesso: (id: string) =>
    chamar<{ itens: { id: string; nome: string; minutos: number; pontos: number; prazos: number; pecas: number; parteSugerida: number | null }[]; totalPontos: number; totalMinutos: number }>('GET', `/equipe/processos/${id}/participacao`),

  aceitarTarefa: (id: string) => chamar<{ id: string; aceita: true }>('POST', `/tarefas/${id}/aceitar`, {}),
  devolverDelegacao: (id: string, motivo: string) => chamar<{ id: string; devolvida: true }>('POST', `/tarefas/${id}/devolver-delegacao`, { motivo }),
};
