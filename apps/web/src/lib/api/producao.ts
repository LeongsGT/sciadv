// Chamadas da API: produção jurídica (backlog 241 a 250): peças, biblioteca, protocolo, alvarás e
// pedidos de documentos.
import { chamar } from './nucleo';

export type TipoPeca = 'peticao_inicial' | 'contestacao' | 'replica' | 'recurso' | 'contrarrazoes' | 'manifestacao' | 'outra';
export type PecaResumo = { id: string; titulo: string; tipo_peca: TipoPeca; versao: number; status: 'rascunho' | 'finalizada'; documento_id: string | null; atualizado_em: string; atualizado_por: string };
export type Peca = PecaResumo & { processo_id: string; texto: string; numero_cnj: string | null; versoes: { versao: number; em: string; autor: string; tamanho: number }[] };
export type PontoPeca = { ponto: string; situacao: 'ok' | 'atencao' | 'falta'; trecho: string | null; comentario: string };
export type ItemBiblioteca = {
  id: string; tipo: 'tese' | 'trecho' | 'julgado'; titulo: string; texto: string; area: string | null; etiquetas: string[]; tribunal: string | null;
  numero: string | null; relator: string | null; julgado_em: string | null; link: string | null; usos: number; criado_por: string;
  /** 381: quem criou, quem cuida da área e a gestão podem tirar. */
  pode_remover?: boolean;
};
export type Alvara = {
  id: string; processo_id: string; pessoa_id: string | null; cliente: string | null; descricao: string; valor_pedido: string | null; pedido_em: string;
  expedido_em: string | null; numero_alvara: string | null; levantado_em: string | null; valor_levantado: string | null; honorarios_percentual: string | null;
  honorarios_valor: string | null; repasse_valor: string | null; repassado_em: string | null; status: 'pedido' | 'expedido' | 'levantado' | 'repassado' | 'cancelado';
  observacao: string | null; numero_cnj: string | null; dias_parado?: number;
};
export type PedidoDocumentos = {
  id: string; titulo: string; prazo: string | null; status: 'aberto' | 'concluido' | 'cancelado'; criado_em: string; processo_id: string | null; numero_cnj: string | null;
  criado_por: string; itens: { id: string; descricao: string; recebidoEm: string | null; documentoId: string | null }[];
};

export const apiProducao = {
  pecas: (processoId: string) => chamar<PecaResumo[]>('GET', `/processos/${processoId}/pecas`),
  criarPeca: (processoId: string, dados: object) => chamar<{ id: string; faltando: string[] }>('POST', `/processos/${processoId}/pecas`, dados),
  peca: (id: string) => chamar<Peca>('GET', `/pecas/${id}`),
  salvarPeca: (id: string, dados: object) => chamar<{ id: string; versao: number; novaVersao: boolean }>('PATCH', `/pecas/${id}`, dados),
  versaoPeca: (id: string, versao: number) => chamar<{ versao: number; texto: string; em: string }>('GET', `/pecas/${id}/versoes/${versao}`),
  wordPeca: (id: string, finalizar: boolean) => chamar<{ documentoId: string; nome: string }>('POST', `/pecas/${id}/word`, { finalizar }),
  reabrirPeca: (id: string) => chamar<{ id: string }>('POST', `/pecas/${id}/reabrir`, {}),
  excluirPeca: (id: string) => chamar<{ id: string }>('DELETE', `/pecas/${id}`),
  revisarPeca: (id: string, ia: boolean) => chamar<{ pontos: PontoPeca[]; ia: { pontos: PontoPeca[]; erro: string | null } | null }>('POST', `/pecas/${id}/revisar`, { ia }),
  biblioteca: (busca?: string, tipo?: string, area?: string) =>
    chamar<ItemBiblioteca[]>('GET', `/biblioteca?${new URLSearchParams(Object.entries({ busca, tipo, area }).filter((e): e is [string, string] => !!e[1]))}`),
  // 381: cada área com quem cuida dela; a gestão escolhe.
  areasBiblioteca: () => chamar<{ area: string; curador_id: string | null; curador: string | null; itens: number; modelos: number; esteiras: number }[]>('GET', '/biblioteca/areas'),
  definirCuradorArea: (area: string, curadorId: string | null) => chamar<{ area: string; curadorId: string | null }>('PUT', `/biblioteca/areas/${area}`, { curadorId }),
  guardarNaBiblioteca: (dados: object) => chamar<{ id: string }>('POST', '/biblioteca', dados),
  julgadoParaBiblioteca: (processoId: string, julgado: string) => chamar<{ id: string; jaExistia: boolean }>('POST', `/processos/${processoId}/jurisprudencia/${julgado}/biblioteca`, {}),
  apagarDaBiblioteca: (id: string) => chamar<{ id: string }>('DELETE', `/biblioteca/${id}`),
  usarDaBiblioteca: (id: string) => chamar<{ texto: string }>('POST', `/biblioteca/${id}/usar`, {}),
  juntarParaProtocolo: (processoId: string, dados: object) =>
    chamar<{ documentos: { id: string; nome: string; tamanho: number }[]; indice: { nome: string; de: number; ate: number }[]; paginas: number; avisos: string[] }>('POST', `/processos/${processoId}/protocolo/juntar`, dados),
  checklistsProtocolo: () => chamar<Record<TipoPeca, { itens: string[]; proprio: boolean }>>('GET', '/protocolo/checklists'),
  definirChecklist: (tipo: string, itens: string) => chamar<{ tipo: string; itens: string[]; proprio: boolean }>('PUT', `/protocolo/checklists/${tipo}`, { itens }),
  conferirProtocolo: (processoId: string, dados: { tipoPeca: string; marcados: string[] }) => chamar<{ completa: boolean; faltando: string[] }>('POST', `/processos/${processoId}/protocolo/conferencia`, dados),
  conferenciasProtocolo: (processoId: string) =>
    chamar<{ tipo_peca: string; itens: { item: string; ok: boolean }[]; completa: boolean; conferido_em: string; conferido_por: string }[]>('GET', `/processos/${processoId}/protocolo/conferencias`),
  alvaras: (processoId: string) => chamar<Alvara[]>('GET', `/processos/${processoId}/alvaras`),
  alvarasAbertos: () => chamar<Alvara[]>('GET', '/alvaras'),
  criarAlvara: (processoId: string, dados: object) => chamar<{ id: string }>('POST', `/processos/${processoId}/alvaras`, dados),
  /** etapa: expedido, levantado, repassado ou cancelar. */
  avancarAlvara: (id: string, etapa: string, dados: object) => chamar<{ status: string; honorarios?: number; repasse?: number }>('POST', `/alvaras/${id}/${etapa}`, dados),
  listasDePedido: () => chamar<Record<string, { titulo: string; itens: string[] }>>('GET', '/pedidos-documentos/listas'),
  pedidosDocumentos: (pessoaId: string) => chamar<PedidoDocumentos[]>('GET', `/clientes/${pessoaId}/pedidos-documentos`),
  criarPedidoDocumentos: (pessoaId: string, dados: object) => chamar<{ id: string; itens: number; temPortal: boolean }>('POST', `/clientes/${pessoaId}/pedidos-documentos`, dados),
  itemPedidoRecebido: (itemId: string) => chamar<{ concluido: boolean }>('POST', `/pedidos-documentos/itens/${itemId}/recebido`, {}),
  cancelarPedidoDocumentos: (id: string) => chamar<{ status: string }>('POST', `/pedidos-documentos/${id}/cancelar`, {}),
};
