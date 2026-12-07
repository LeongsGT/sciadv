// Chamadas da API: áreas do direito (backlog 361 a 385).
import { chamar } from './nucleo';

export interface CampoRegistro {
  nome: string; tipo: 'texto' | 'texto_longo' | 'numero' | 'dinheiro' | 'inteiro' | 'data' | 'booleano' | 'uuid' | 'enum' | 'jsonb';
  obrigatorio?: boolean; max?: number; min?: number; opcoes?: string[]; rotulo: string;
}
export interface Registro {
  chave: string; titulo: string; paraQue: string; campos: CampoRegistro[];
  financeiro: boolean; vencimento: { campo: string; aviso: string; quitado?: string } | null;
  pai: { campo: string; registro: string } | null;
}
export type Linha = Record<string, unknown> & { id: string };

export interface Exigencia { o_que: string; exigido: string; tem: string; cumpre: boolean }
export interface RegraPrevidencia { codigo: string; nome: string; fundamento: string; exigencias: Exigencia[]; cumpre: boolean; falta: string | null }
export interface Simulacao {
  cnis: { id: string; nome: string; nascimento: string; sexo: 'f' | 'm'; especie: string; dib: string | null };
  data: string; idade: { anos: number; meses: number };
  tempo: { dias: number; anos: number; meses: number; diasResto: number; diasConvertidos: number };
  carencia: number; vinculos: number; regras: RegraPrevidencia[];
  quandoCumpre: Record<string, string | null>; aviso: string;
}
export interface ResultadoRmi {
  cnis: { id: string; nome: string }; dib: string; data: string;
  tempo: { anos: number; meses: number; diasResto: number };
  resultado: {
    mesesUsados: number; media: number; coeficiente: number; rmi: number;
    limitada: 'piso' | 'teto' | null; diferencaInss: number | null; avisos: string[]; memoria: string[];
  };
  atrasados: { descricao: string; valor: number; data: string }[];
  totalAtrasados: number; aviso: string; calculoId?: string;
}

export interface Verba { descricao: string; base: string; valor: number; fgts: boolean }
export interface ResultadoRescisao {
  parametros: Record<string, unknown>;
  resultado: {
    verbas: Verba[]; bruto: number; fgtsSobreVerbas: number; multaFgts: number; total: number;
    avisoDias: number; projecaoAte: string; memoria: string[]; avisos: string[];
  };
  calculoId?: string;
}
export interface ResultadoHoras {
  parametros: Record<string, unknown>;
  resultado: {
    linhas: { mes: string; horas: number; adicional: number; valorHoras: number; dsr: number; total: number }[];
    horasExtras: number; dsr: number; decimoTerceiro: number; ferias: number; fgts: number; multa: number;
    total: number; memoria: string[];
  };
  calculoId?: string;
}

export interface Acordo {
  id: string; titulo: string; papel: string; estado: string; valor_total: number;
  firmado_em: string; quitado_em: string | null; numero_cnj: string | null; pessoa: string | null;
  parcelas: string; atrasadas: string;
}
export interface ParcelaAcordo { id: string; numero: number; valor: number; vencimento: string; pagoEm: string | null; valorPago: number | null }
export interface AcordoDetalhe {
  acordo: Record<string, unknown> & { id: string; titulo: string; estado: string; descumprimento: string | null };
  parcelas: ParcelaAcordo[];
  garantias: { id: string; tipo: string; descricao: string; valor: number | null; vence_em: string | null; liberada_em: string | null }[];
  situacao: { pago: number; aberto: number; diasDeAtraso: number; proximoVencimento: string | null; quitado: boolean; descumprido: boolean; recado: string };
  encargos: { multa: number; juros: number; total: number; memoria: string[] } | null;
}

export interface Lote {
  id: string; nome: string; tipo_peca: string; estado: string; criado_em: string; criado_por: string;
  modelo: string | null; itens: string; geradas: string; protocoladas: string; erros: string;
}
export interface Pilha {
  regra: { id: string; nome: string; padrao: string; acao: string; etiqueta: string | null };
  quantidade: number; amostra: { id: string; texto: string; processo?: string }[];
}

export const apiAreas = {
  // Registros das áreas (373 a 383)
  registros: () => chamar<Registro[]>('GET', '/areas/registros'),
  registroLinhas: (chave: string, filtros: Record<string, string> = {}) =>
    chamar<Linha[]>('GET', `/areas/registros/${chave}?${new URLSearchParams(filtros)}`),
  registroCriar: (chave: string, corpo: object) => chamar<Linha>('POST', `/areas/registros/${chave}`, corpo),
  registroAlterar: (chave: string, id: string, corpo: object) => chamar<Linha>('PATCH', `/areas/registros/${chave}/${id}`, corpo),
  registroApagar: (chave: string, id: string) => chamar<{ ok: true }>('DELETE', `/areas/registros/${chave}/${id}`),
  registrosVencendo: (dias = 30) =>
    chamar<{ dias: number; grupos: { registro: string; titulo: string; aviso: string; itens: Linha[] }[] }>('GET', `/areas/registros/vencendo?dias=${dias}`),

  // Previdenciário (361, 362)
  simulacaoPrevidencia: (cnisId: string, data?: string) =>
    chamar<Simulacao>('GET', `/areas/previdenciario/${cnisId}${data ? `?data=${data}` : ''}`),
  rmi: (cnisId: string, corpo: object) => chamar<ResultadoRmi>('POST', `/areas/previdenciario/${cnisId}/rmi`, corpo),

  // Trabalhista (363)
  rescisao: (corpo: object) => chamar<ResultadoRescisao>('POST', '/areas/trabalhista/rescisao', corpo),
  horasExtras: (corpo: object) => chamar<ResultadoHoras>('POST', '/areas/trabalhista/horas-extras', corpo),
  adicionalTrabalhista: (corpo: object) =>
    chamar<{ parametros: Record<string, unknown>; resultado: { porMes: number; total: number; memoria: string[]; avisos: string[] } }>('POST', '/areas/trabalhista/adicional', corpo),

  // Liquidação, custas e piso (365, 384, 385)
  indicesTribunal: () =>
    chamar<{ sigla: string; desde: string; correcao: string; juros: string; taxaMensal: number | null; fonte: string }[]>('GET', '/areas/indices-tribunal'),
  liquidacao: (corpo: object) =>
    chamar<{ sigla: string; regra: { correcao: string; juros: string; fonte: string; desde: string }; resultado: { linhas: unknown[]; subtotal: number; multa: number; honorariosCumprimento: number; honorarios: number; total: number; avisos: string[]; memoria: string[] }; calculoId?: string }>('POST', '/areas/liquidacao', corpo),
  custas: (corpo: object) =>
    chamar<{ temTabela: boolean; recado?: string; calculado?: number; aplicado?: number; limitado?: string | null; porte?: number; total?: number; memoria?: string[] }>('POST', '/areas/custas', corpo),
  conferirHonorarios: (corpo: object) =>
    chamar<{ temTabela: boolean; piso: number | null; proposto: number; abaixoDoPiso: boolean; recado: string; item: string | null }>('POST', '/areas/honorarios/conferir', corpo),

  // Alimentos (368)
  debitoAlimentos: (id: string, corpo: object) =>
    chamar<{ obrigacao: { id: string; descricao: string; base: string }; data: string; resultado: { linhas: { mes: string; vencimento: string; devido: number; pago: number; falta: number; naPrisao: boolean }[]; total: number; totalPrisao: number; totalExecucao: number; cabePrisao: boolean; memoria: string[]; avisos: string[] } }>('POST', `/areas/alimentos/${id}/debito`, corpo),
  revisaoAlimentos: (id: string, corpo: object) =>
    chamar<{ deAtual: number; paraProposto: number; variacao: number; memoria: string[] }>('POST', `/areas/alimentos/${id}/revisao`, corpo),

  // Penal (369, 370)
  atestadoPena: (id: string, data?: string) =>
    chamar<{ execucao: { id: string; nome: string }; data: string; eventos: number; atestado: { penaTotalDias: number; detracaoDias: number; remicaoDias: number; remicaoPerdidaDias: number; cumpridoDias: number; restanteDias: number; terminoPrevisto: string; marcoProgressao: string; progressao: { fracao: number; fundamento: string; dias: number; data: string } | null; livramento: { fracao: number; fundamento: string; dias: number; data: string } | null; avisos: string[]; memoria: string[] } }>('GET', `/areas/penal/${id}/atestado${data ? `?data=${data}` : ''}`),
  prazosPrisoes: () =>
    chamar<{ id: string; nome: string; tipo: string; presoEm: string; custodiaEm: string | null; prazos: { o_que: string; vence: string; fundamento: string; vencido: boolean; horasRestantes: number | null }[] }[]>('GET', '/areas/penal/prisoes/prazos'),

  // Acordos (364, 366, 367)
  acordos: (filtros: Record<string, string> = {}) => chamar<Acordo[]>('GET', `/acordos?${new URLSearchParams(filtros)}`),
  acordoAgenda: (dias = 15) =>
    chamar<{ dias: number; atrasadas: { acordo_id: string; titulo: string; numero: number; valor: string; vencimento: string }[]; proximas: { acordo_id: string; titulo: string; numero: number; valor: string; vencimento: string }[] }>('GET', `/acordos/agenda?dias=${dias}`),
  acordo: (id: string) => chamar<AcordoDetalhe>('GET', `/acordos/${id}`),
  criarAcordo: (corpo: object) => chamar<{ id: string }>('POST', '/acordos', corpo),
  baixarParcela: (id: string, numero: number, corpo: object) => chamar<{ ok: true; quitado: boolean }>('PATCH', `/acordos/${id}/parcelas/${numero}`, corpo),
  garantiaAcordo: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/acordos/${id}/garantias`, corpo),
  descumprimentoAcordo: (id: string, corpo: object) => chamar<{ ok: true; estado: string }>('POST', `/acordos/${id}/descumprimento`, corpo),
  abrirCumprimento: (processoId: string, corpo: object) =>
    chamar<{ prazoId: string; pecaId: string; vencimento: string; recado: string }>('POST', `/acordos/cumprimento/${processoId}`, corpo),

  // Massificado (371, 372)
  lotes: () => chamar<Lote[]>('GET', '/lotes'),
  criarLote: (corpo: object) =>
    chamar<{ id: string; colunas: { indice: number; titulo: string; campo: string }[]; linhas: number; comErro: number; recado: string }>('POST', '/lotes', corpo),
  lote: (id: string, estado?: string) =>
    chamar<{ lote: Record<string, unknown> & { nome: string; estado: string; colunas: string[] }; itens: { id: string; linha: number; dados: Record<string, string>; estado: string; erro: string | null; peca_id: string | null; processo_id: string | null }[] }>('GET', `/lotes/${id}${estado ? `?estado=${estado}` : ''}`),
  gerarLote: (id: string) => chamar<{ geradas: number; comErro: number; recado: string }>('POST', `/lotes/${id}/gerar`, {}),
  loteParaProtocolo: (id: string, itens: string[]) => chamar<{ marcadas: number }>('POST', `/lotes/${id}/para-protocolo`, { itens }),
  apagarLote: (id: string) => chamar<{ ok: true }>('DELETE', `/lotes/${id}`),
  regrasTriagem: () =>
    chamar<{ id: string; nome: string; padrao: string; acao: string; etiqueta: string | null; ativo: boolean; aplicadas: number }[]>('GET', '/triagem/regras'),
  criarRegraTriagem: (corpo: object) => chamar<{ id: string; nome: string }>('POST', '/triagem/regras', corpo),
  apagarRegraTriagem: (id: string) => chamar<{ ok: true }>('DELETE', `/triagem/regras/${id}`),
  triagem: (dias = 30) =>
    chamar<{ dias: number; pilhas: Pilha[]; sobraram: number; sugestoes: { padrao: string; quantidade: number }[] }>('GET', `/triagem?dias=${dias}`),
  aplicarTriagem: (regraId: string, dias = 30) =>
    chamar<{ aplicadas: number; recado: string }>('POST', `/triagem/aplicar/${regraId}?dias=${dias}`, {}),
};
