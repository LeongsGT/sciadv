// Cliente da API para interface e uso diário (backlog 451 a 456).
import { chamar } from './nucleo';

export type BlocoInicioId = 'alertas' | 'indicadores' | 'prazos' | 'tarefas' | 'audiencias' | 'revisao' | 'aniversariantes';

export interface ConfigBlocoInicio {
  id: BlocoInicioId;
  visivel: boolean;
}

export interface FiltroSalvo {
  id: string;
  tela: string;
  nome: string;
  consulta: string;
  favorito: boolean;
}

export interface ItemDesfazerMassa {
  id: string;
  responsavel_id: string | null;
  fase: string | null;
  tags: string[];
  /** Como a edição deixou o processo: o desfazer só volta quem ainda está assim. */
  depois?: { responsavel_id: string | null; fase: string | null; tags: string[] };
}

export interface PreviaEdicaoMassa {
  simulado: true;
  total: number;
  itens: {
    id: string;
    numero_cnj: string;
    antes: { responsavel_id: string | null; fase: string | null; tags: string[] };
    depois: { responsavel_id: string | null; fase: string | null; tags: string[] };
  }[];
}

export interface ResultadoEdicaoMassa {
  simulado: false;
  atualizados: number;
  desfazer: ItemDesfazerMassa[];
}

export interface AnotacaoLeitura {
  id: string;
  trecho: string | null;
  nota: string;
  criado_em: string;
  atualizado_em?: string;
}

export interface ItemHistoricoPessoal {
  id: string;
  tipo: 'processo' | 'cliente' | 'documento' | 'peca' | 'prazo' | 'tela';
  alvo_id: string | null;
  titulo: string;
  caminho: string;
  acao: 'abriu' | 'editou';
  visto_em: string;
}

export interface PresencaProcessoResposta {
  atualizado_em: string;
  outros: { usuario_id: string; usuario_nome: string; visto_em: string }[];
}

export const apiInterfaceUso = {
  telaInicial: () => chamar<{ blocos: ConfigBlocoInicio[]; padrao: boolean }>('GET', '/preferencias/tela-inicial'),
  salvarTelaInicial: (blocos: ConfigBlocoInicio[]) =>
    chamar<{ blocos: ConfigBlocoInicio[]; padrao: boolean }>('PUT', '/preferencias/tela-inicial', { blocos }),

  alternarFavoritoFiltro: (id: string, favorito?: boolean) =>
    chamar<{ id: string; favorito: boolean }>('PATCH', `/filtros/${id}/favorito`, favorito === undefined ? {} : { favorito }),
  ultimoFiltro: (tela: string) =>
    chamar<{ tela: string; consulta: string | null }>('GET', `/filtros/ultimo?tela=${encodeURIComponent(tela)}`),
  salvarUltimoFiltro: (tela: string, consulta: string) =>
    chamar<{ tela: string; consulta: string | null }>('PUT', '/filtros/ultimo', { tela, consulta }),

  simularEdicaoMassaProcessos: (corpo: {
    ids: string[];
    responsavelId?: string | null;
    fase?: string | null;
    adicionarEtiquetas?: string[];
    removerEtiquetas?: string[];
  }) => chamar<PreviaEdicaoMassa>('POST', '/processos/em-massa', { ...corpo, simular: true }),
  aplicarEdicaoMassaProcessos: (corpo: {
    ids: string[];
    responsavelId?: string | null;
    fase?: string | null;
    adicionarEtiquetas?: string[];
    removerEtiquetas?: string[];
  }) => chamar<ResultadoEdicaoMassa>('POST', '/processos/em-massa', { ...corpo, simular: false }),
  desfazerEdicaoMassaProcessos: (itens: ItemDesfazerMassa[]) =>
    chamar<{ restaurados: number; mudadosDepois?: number }>('POST', '/processos/em-massa/desfazer', { itens }),

  anotacoesLeitura: (tipo: 'documento' | 'peca', id: string) =>
    chamar<AnotacaoLeitura[]>('GET', `/leitura/${tipo}/${id}/anotacoes`),
  criarAnotacaoLeitura: (tipo: 'documento' | 'peca', id: string, corpo: { trecho?: string | null; nota: string }) =>
    chamar<AnotacaoLeitura>('POST', `/leitura/${tipo}/${id}/anotacoes`, corpo),
  excluirAnotacaoLeitura: (id: string) =>
    chamar<{ id: string }>('DELETE', `/leitura/anotacoes/${id}`),

  historicoPessoal: () => chamar<ItemHistoricoPessoal[]>('GET', '/preferencias/historico'),
  registrarHistorico: (corpo: { tipo: string; alvoId?: string | null; titulo: string; caminho: string; acao?: 'abriu' | 'editou' }) =>
    chamar<{ id: string; visto_em: string }>('POST', '/preferencias/historico', corpo),
  limparHistorico: () => chamar<{ ok: true }>('DELETE', '/preferencias/historico'),

  registrarPresencaProcesso: (id: string) =>
    chamar<PresencaProcessoResposta>('POST', `/processos/${id}/presenca`, {}),
};
