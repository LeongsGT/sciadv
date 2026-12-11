// Chamadas da API: indicadores e relatórios, terceira rodada (backlog 261 a 270).
import { chamar, consulta } from './nucleo';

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
  // Jurimetria e painel do sócio (backlog 435 a 439 e 446).
  jurimetriaTempo: (f: { vara?: string; classe?: string; tribunal?: string; consultarDatajud?: string }) => chamar<{
    amostraMinima: number; observacao: string;
    escritorio: {
      porVaraClasse: { vara: string; classe: string; tribunal: string | null; processos: number; n: number; temBase: boolean; mediaDias: number | null; medianaDias: number | null; p25Dias: number | null; p75Dias: number | null; menorDias: number | null; maiorDias: number | null }[];
      porFase: { vara: string; classe: string; fase: string; n: number; temBase: boolean; medianaDias: number | null; mediaDias: number | null }[];
    };
    datajud: { tribunal: string; processosConsultados: number; comSentenca: number; temBase: boolean; medianaDias: number | null; mediaDias: number | null; menorDias: number | null; maiorDias: number | null; aviso: string | null } | null;
  }>('GET', `/jurimetria/tempo-esperado?${consulta(f)}`),
  jurimetriaJuizo: (f: { vara?: string; juiz?: string }) => chamar<{
    amostraMinima: number;
    juizos: {
      vara: string; juiz: string | null; tribunal: string | null; processos: number; julgados: number;
      favoraveis: number; parciais: number; desfavoraveis: number; acordos: number;
      tempo: { n: number; temBase: boolean; medianaDias: number | null; mediaDias: number | null };
      pedidosFrequentes: { pedido: string; processos: number }[];
    }[];
  }>('GET', `/jurimetria/perfil-juizo?${consulta(f)}`),
  jurimetriaEstimativa: (f: { area?: string; classe?: string; vara?: string; proveito?: string; pontos?: string; custo?: string }) => chamar<{
    custoPorPonto: number | null;
    exito: { temBase: boolean; casos: number; nivel: string; estimativaPct: number | null; intervaloMinPct: number | null; intervaloMaxPct: number | null; favoraveis: number; parciais: number; desfavoraveis: number; aviso: string };
    valorEsperado: { temBase: boolean; proveitoProvavel: number; custoProducao: number; valorEsperado: number | null; faixaMin: number | null; faixaMax: number | null; margemEsperada: number | null; faixaMargemMin: number | null; faixaMargemMax: number | null; sinal: string; aviso: string };
  }>('GET', `/jurimetria/estimativa?${consulta(f)}`),
  jurimetriaPerdas: (dias?: string) => chamar<{
    dias: number; temBase: boolean; custoPorPonto: number | null; casosAnalisados: number; totalPrejuizo: number; aviso: string;
    deficitarios: { processoId: string; numeroCnj: string; cliente: string | null; area: string | null; pontos: number; custoEstimado: number; honorariosRecebidos: number; saldo: number }[];
  }>('GET', `/jurimetria/perdas${dias ? `?dias=${encodeURIComponent(dias)}` : ''}`),
  jurimetriaPainelSocio: () => chamar<{
    numeros: { id: string; titulo: string; unidade: 'numero' | 'percentual' | 'moeda'; atual: number | null; anterior: number | null; diferenca: number | null; motivo: string }[];
  }>('GET', '/jurimetria/painel-socio'),

  // Gestão da carteira (backlog 442, 444, 445 e 448).
  jurimetriaAdversarios: () => chamar<{
    amostraMinima: number;
    adversarios: {
      nome: string; nomesVistos: string[]; confrontos: number; emAndamento: number; encerrados: number;
      favoraveis: number; parciais: number; desfavoraveis: number; acordos: number; semJulgamento: number;
      temBase: boolean; exitoPct: number | null;
      oQueFuncionou: { recorte: string; valor: string; casos: number; exitoPct: number } | null;
      aviso: string;
    }[];
  }>('GET', '/jurimetria/adversarios'),
  jurimetriaPrevisao: (semanas?: string) => chamar<{
    semanasObservadas: number; semanasMinimas: number; equipeAtiva: number; porPessoa: number | null; aviso: string;
    serie: { inicio: string; intimacoes: number; prazos: number }[];
    previsoes: {
      tipo: 'intimacoes' | 'prazos'; titulo: string; semanas: number; temBase: boolean;
      tipicaSemana: number | null; faixaMin: number | null; faixaMax: number | null;
      menor: number | null; maior: number | null; aviso: string;
    }[];
  }>('GET', `/jurimetria/previsao-entrada${semanas ? `?semanas=${encodeURIComponent(semanas)}` : ''}`),
  jurimetriaSimulacao: (crescimento?: string) => chamar<{
    crescimentoPct: number; temBase: boolean; equipeAtiva: number; pessoasNecessarias: number | null;
    gargalo: string; premissas: string[]; aviso: string;
    carga: { id: string; titulo: string; unidade: 'numero' | 'moeda'; hoje: number; simulado: number; diferenca: number }[];
    caixa: { cenario: string; explicacao: string; receita: number; despesa: number; resultado: number }[];
  }>('GET', `/jurimetria/simulacao${crescimento ? `?crescimento=${encodeURIComponent(crescimento)}` : ''}`),
  jurimetriaRelatorioAnual: (ano?: string) => chamar<{
    ano: number; anoCompleto: boolean; texto: string[];
    totais: {
      entradas: number; encerrados: number; receita: number; despesa: number; resultado: number;
      carteiraNoFim: number; pontos: number; inadimplenciaNoFim: number;
      prazosCumpridos: number; prazosNoPrazoPct: number | null; intimacoesTriadas: number;
    };
    meses: { mes: number; nome: string; entradas: number; encerrados: number; receita: number; despesa: number; resultado: number }[];
    melhorMes: { nome: string; resultado: number } | null;
    piorMes: { nome: string; resultado: number } | null;
    porArea: { area: string; processos: number; participacaoPct: number }[];
    porResultado: { resultado: string; processos: number }[];
  }>('GET', `/jurimetria/relatorio-anual${ano ? `?ano=${encodeURIComponent(ano)}` : ''}`),
};
