// Chamadas da API: indicadores e relatórios, terceira rodada (backlog 261 a 270).
import { chamar } from './nucleo';

type Soma = { processos: number; valor: number };
export type Contingencias = {
  cliente: { nome: string; documento: string | null; tipo: string }; hoje: string;
  itens: { numero_cnj: string; tipo: 'ativo' | 'passivo'; risco: string | null; valor: number; estimado: boolean; tratamento: string; classe: string | null; parte_contraria: string | null; vara: string | null }[];
  passivo: { provavel: Soma; possivel: Soma; remoto: Soma; semAvaliacao: Soma };
  ativo: { provavel: Soma; possivel: Soma; remoto: Soma; semAvaliacao: Soma };
};

export const apiIndicadores = {
  indicadoresAreas: (de?: string, ate?: string) => chamar<{ de: string; ate: string; areas: { area: string; carteira: number; entradas: number; encerrados: number; tempo_medio_dias: number | null; exito: number | null; valor_causa: number }[] }>(
    'GET', `/relatorios/areas?${new URLSearchParams(Object.entries({ de, ate }).filter((e): e is [string, string] => !!e[1]))}`),
  indicadoresFases: (dias?: string) => chamar<{ dias: number; fases: { fase: string; passagens: number; agora: number; media_dias: number; mediana_dias: number }[]; parados: { id: string; numero: string; fase: string | null; area: string | null; responsavel: string | null; dias: number }[]; paradosPorFase: { fase: string; processos: number }[] }>(
    'GET', `/relatorios/fases${dias ? `?dias=${dias}` : ''}`),
  jurimetria: () => chamar<{ varas: { vara: string; tribunal: string | null; processos: number; com_sentenca: number; media_dias: number | null; mediana_dias: number | null; menor_dias: number | null; maior_dias: number | null }[]; observacao: string }>('GET', '/relatorios/jurimetria'),
  contingencias: (clienteId: string) => chamar<Contingencias>('GET', `/relatorios/contingencias?clienteId=${clienteId}`),
  relatorioPeriodico: (pessoaId: string) => chamar<{ frequencia: string; email: string; com_riscos: boolean; ativo: boolean; ultimo_envio: string | null; configurado_por: string } | null>('GET', `/clientes/${pessoaId}/relatorio-periodico`),
  definirRelatorioPeriodico: (pessoaId: string, dados: object) => chamar<object>('PUT', `/clientes/${pessoaId}/relatorio-periodico`, dados),
  enviarRelatorioPeriodico: (pessoaId: string) => chamar<{ enviado: boolean }>('POST', `/clientes/${pessoaId}/relatorio-periodico/enviar`, {}),
  enviarResumoSemanal: () => chamar<{ enviado: boolean }>('POST', '/relatorios/resumo-semanal/enviar', {}),
  relatoriosSalvos: () => chamar<{ id: string; nome: string; tipo: string; filtros: Record<string, string>; frequencia: string; destinatarios: string[]; ultimo_envio: string | null; criado_por: string; meu: boolean }[]>('GET', '/relatorios/salvos'),
  salvarRelatorio: (dados: object) => chamar<{ id: string }>('POST', '/relatorios/salvos', dados),
  apagarRelatorioSalvo: (id: string) => chamar<{ id: string }>('DELETE', `/relatorios/salvos/${id}`),
  enviarRelatorioSalvo: (id: string) => chamar<{ enviados: number }>('POST', `/relatorios/salvos/${id}/enviar`, {}),
};
