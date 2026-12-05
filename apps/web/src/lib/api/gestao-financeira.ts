// Chamadas da API: financeiro, terceira rodada (backlog 251 a 260).
import { chamar } from './nucleo';

export type Tributo = { tributo: string; nome: string; base: number; valor: number; vencimento: string; observacao?: string; lancado: { pago: boolean } | null };
export type ConfigImpostos = { regime: 'simples' | 'presumido'; aliquotaSimples?: number | null; issAliquota?: number | null; issFixoMensal?: number | null; issDia?: number | null };
export type RelatorioMensal = {
  mes: string; recebido: number; pago: number; resultado: number; recebidoAnterior: number;
  inadimplencia: { valor: number; quantidade: number; clientes: number }; previsao: { receber: number; pagar: number }; maiores: { cliente: string; valor: number }[];
};
export type LinhaOrcamento = { centroId: string | null; centro: string; natureza: 'receita' | 'despesa'; meses: { mes: number; previsto: number; realizado: number }[]; previsto: number; realizado: number; percentual: number | null };
export type RiscoCliente = { pessoaId: string; nome: string; nivel: 'baixo' | 'medio' | 'alto'; pontos: number; vencidos: number; valorVencido: number; atrasoMedio: number; motivo: string };
export type Distribuicao = { receitas: number; despesas: number; resultado: number; reserva: number; distribuido: number; itens: { usuarioId: string; nome: string; percentual: number; valor: number }[] };
export type ItemFatura = { id: string; data: string; descricao: string; valor: number; parcela: string | null; situacao: 'pendente' | 'conciliado' | 'ignorado'; lancamento: string | null; sugestoes: { id: string; motivo: string; descricao: string }[] };

export const apiGestaoFinanceira = {
  aprovacoes: () => chamar<{ limite: string | null; pendentes: { id: string; descricao: string; categoria: string; valor: string; vencimento: string; boleto_nome: string | null; criado_por: string }[] }>('GET', '/financeiro/aprovacoes'),
  limiteAprovacao: (limite: string | null) => chamar<{ limite: number | null }>('PUT', '/financeiro/aprovacoes/limite', { limite }),
  decidirAprovacao: (id: string, decisao: string, motivo?: string) => chamar<{ aprovacao: string }>('POST', `/financeiro/lancamentos/${id}/aprovacao`, { decisao, motivo }),
  anexarBoleto: (id: string, dados: object) => chamar<{ boleto: string | null; codigoBarras: string | null }>('POST', `/financeiro/lancamentos/${id}/boleto`, dados),
  impostos: (ano?: string) => chamar<{ ano: number; config: ConfigImpostos | null; meses: { competencia: string; receita: number; fechado: boolean; tributos: Tributo[] }[] }>('GET', `/financeiro/impostos${ano ? `?ano=${ano}` : ''}`),
  configImpostos: (dados: object) => chamar<ConfigImpostos>('PUT', '/financeiro/impostos/config', dados),
  lancarImpostos: (competencia: string) => chamar<{ lancados: number }>('POST', `/financeiro/impostos/${competencia}/lancar`, {}),
  fechamentos: () => chamar<{ mes: string; fechado_em: string; fechado_por: string; totais: { receitas: number; despesas: number; resultado: number; lancamentos: number }; reaberto_em: string | null; reaberto_por: string | null; motivo_reabertura: string | null }[]>('GET', '/financeiro/fechamentos'),
  fecharMes: (mes: string) => chamar<{ mes: string; aviso: string | null }>('POST', `/financeiro/fechamentos/${mes}/fechar`, {}),
  reabrirMes: (mes: string, motivo: string) => chamar<{ mes: string }>('POST', `/financeiro/fechamentos/${mes}/reabrir`, { motivo }),
  relatorioMensal: (mes?: string) => chamar<{ ligado: boolean; relatorio: RelatorioMensal; enviados: { mes: string; enviado_em: string; destinatarios: number }[] }>('GET', `/financeiro/relatorio-mensal${mes ? `?mes=${mes}` : ''}`),
  ligarRelatorioMensal: (ligado: boolean) => chamar<{ ligado: boolean }>('PUT', '/financeiro/relatorio-mensal', { ligado }),
  enviarRelatorioMensal: (mes: string) => chamar<{ enviados: number }>('POST', '/financeiro/relatorio-mensal/enviar', { mes }),
  orcamento: (ano?: string) => chamar<{ ano: number; centros: { id: string; nome: string }[]; linhas: LinhaOrcamento[] }>('GET', `/financeiro/orcamento${ano ? `?ano=${ano}` : ''}`),
  definirOrcamento: (dados: object) => chamar<{ total: number }>('PUT', '/financeiro/orcamento', dados),
  riscoClientes: () => chamar<RiscoCliente[]>('GET', '/financeiro/risco-clientes'),
  riscoCliente: (id: string) => chamar<Omit<RiscoCliente, 'pessoaId' | 'nome' | 'nivel'> & { nivel: RiscoCliente['nivel'] | 'sem_historico' }>('GET', `/clientes/${id}/risco`),
  honorariosFase: (processoId: string) => chamar<{ faseAtual: string | null; parcelas: { id: string; fase: string; descricao: string; valor: string; prazo_dias: number; faturado_em: string | null; vencimento: string | null; pago_em: string | null }[] }>('GET', `/processos/${processoId}/honorarios-fase`),
  criarHonorarioFase: (processoId: string, dados: object) => chamar<{ id: string }>('POST', `/processos/${processoId}/honorarios-fase`, dados),
  faturarHonorarioFase: (id: string) => chamar<{ lancadas: number }>('POST', `/honorarios-fase/${id}/faturar`, {}),
  apagarHonorarioFase: (id: string) => chamar<{ id: string }>('DELETE', `/honorarios-fase/${id}`),
  socios: () => chamar<{ quotas: { usuarioId: string; nome: string; papel: string; percentual: string | null }[]; distribuicoes: (Omit<Distribuicao, 'resultado' | 'receitas' | 'despesas' | 'reserva' | 'distribuido'> & { id: string; de: string; ate: string; receitas: string; despesas: string; reserva: string; distribuido: string; reserva_percentual: string; observacao: string | null; criado_em: string; criado_por: string })[] }>('GET', '/financeiro/socios'),
  definirQuotas: (quotas: { usuarioId: string; percentual: string }[]) => chamar<object>('PUT', '/financeiro/socios/quotas', { quotas }),
  simularDistribuicao: (dados: object) => chamar<Distribuicao>('POST', '/financeiro/distribuicoes/simular', dados),
  registrarDistribuicao: (dados: object) => chamar<Distribuicao & { id: string }>('POST', '/financeiro/distribuicoes', dados),
  cartoes: () => chamar<{ id: string; nome: string; final: string | null; dia_vencimento: number; ativo: boolean; pendentes: number }[]>('GET', '/financeiro/cartoes'),
  criarCartao: (dados: object) => chamar<{ id: string }>('POST', '/financeiro/cartoes', dados),
  importarFatura: (id: string, dados: object) => chamar<{ lidos: number; novos: number; ignorados: number; repetidos: number }>('POST', `/financeiro/cartoes/${id}/fatura`, dados),
  faturaCartao: (id: string, mes?: string) => chamar<{ faturas: string[]; mes: string | null; total: number; itens: ItemFatura[] }>('GET', `/financeiro/cartoes/${id}/fatura${mes ? `?mes=${mes}` : ''}`),
  itemFatura: (id: string, acao: 'conciliar' | 'lancar' | 'ignorar', dados: object) => chamar<object>('POST', `/financeiro/cartao-itens/${id}/${acao}`, dados),
};
