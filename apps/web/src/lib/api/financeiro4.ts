// Chamadas da API: financeiro avançado (backlog 401 a 418).
import { chamar } from './nucleo';

export interface CodigoLido {
  tipo: 'boleto' | 'arrecadacao' | 'pix';
  valor: number | null;
  vencimento: string | null;
  descricao: string;
  codigo: string;
  avisos: string[];
}

export interface ContaBancaria {
  id: string; apelido: string; instituicao: string; conta: string; tipo: string; ativa: boolean;
  com_consentimento: boolean; consentimento_ate: string | null; ultimo_extrato: string | null;
  ultimo_erro: string | null; ultima_tentativa: string | null; saldo: number | null; saldo_em: string | null;
  itens: number; pendentes: number;
}

export interface MesPrevisto {
  mes: string; certoEntra: number; certoSai: number; provavelEntra: number;
  descontoInadimplencia: number; saldoCerto: number; saldoComProvavel: number;
  acumuladoCerto: number; acumuladoComProvavel: number;
}
export interface Previsao {
  meses: MesPrevisto[]; saldoInicial: number;
  mesDoAperto: string | null; mesDoApertoComProvavel: string | null;
  avisos: string[]; memoria: string[];
}

export interface DiaDoCaixa {
  dia: string; saldoAnterior: number; entradas: number; saidas: number; saldoSistema: number;
  movimentos: { id: string; tipo: 'entrada' | 'saida'; valor: number; descricao: string; categoria: string | null; criado_por: string }[];
  fechamento: { saldo_sistema: number; saldo_contado: number; diferenca: number; observacao: string | null; fechado_por: string; fechado_em: string } | null;
}

export interface AdiantamentoEquipe {
  id: string; quem: string; finalidade: string; valor: number; entregue_em: string;
  prazo_prestacao: string | null; estado: string; prestado_em: string | null;
  aprovado_em: string | null; aprovado_por: string | null; recusa_motivo: string | null;
  numero_cnj: string | null; prestado: number; itens: number; sem_recibo: number;
}

export interface TabelaHora {
  id: string; nome: string; pessoa_id: string | null; cliente: string | null;
  vigente_de: string; vigente_ate: string | null; ativa: boolean;
  itens: { id: string; senioridade: string | null; tipoTrabalho: string | null; valorHora: number }[];
}

export interface Rentabilidade {
  chave: string; nome: string; recebido: number; despesaDireta: number; custoDosPontos: number;
  resultado: number; margem: number | null; recebidoPorPonto: number | null; processos: number;
}

export interface Inadimplencia {
  politicas: { id: string; dias_atraso: number; o_que_acontece: string; texto: string | null; pessoa_id: string | null; cliente: string | null }[];
  devedores: { pessoa_id: string; nome: string; dias: number; valor: number; suspenso: string | null }[];
  paraAplicar: { pessoaId: string; nome: string; politicaId: string; oQue: string; diasAtraso: number; valorEmAtraso: number; recado: string }[];
  aviso: string | null;
}

export interface CarneLeao {
  mes: string; receitaPf: number; receitaPj: number; despesaLivro: number; despesaUsada: number;
  saldoLivroParaOMesSeguinte: number; deducoes: number; base: number; aliquota: number | null;
  imposto: number; vencimento: string; avisos: string[]; memoria: string[];
}

export interface Conferencia {
  mes: string;
  numeros: { receita: number; despesa: number; aReceber: number; aPagar: number; saldo: number; lancamentos: number };
  ja: {
    assinatura: string; conferido_em: string; conferido_por: string; observacao: string | null;
    numeros: Record<string, number>; itens: { o_que: string; confere: boolean; observacao: string | null }[];
    aindaFecha: boolean; aviso: string | null;
  } | null;
}

export const apiFinanceiro4 = {
  lerCodigo: (codigo: string) => chamar<CodigoLido>('POST', '/financeiro/ler-codigo', { codigo }),

  contasBancarias: () =>
    chamar<{ openFinanceDisponivel: boolean; contas: ContaBancaria[]; aviso: string | null }>('GET', '/financeiro/contas'),
  criarContaBancaria: (corpo: object) => chamar<{ id: string }>('POST', '/financeiro/contas', corpo),
  consentimentoConta: (id: string, corpo: object) => chamar<{ ok: true; recado: string }>('PATCH', `/financeiro/contas/${id}/consentimento`, corpo),
  puxarExtrato: () => chamar<{ novos: number; recado: string }>('POST', '/financeiro/contas/puxar', {}),
  apagarContaBancaria: (id: string) => chamar<{ ok: true }>('DELETE', `/financeiro/contas/${id}`),
  configConciliacao: () => chamar<{ automatica: boolean; folga_dias: number; folga_centavos: number }>('GET', '/financeiro/contas/conciliacao/config'),
  salvarConfigConciliacao: (corpo: object) => chamar<{ ok: true }>('POST', '/financeiro/contas/conciliacao/config', corpo),
  conciliarAutomatico: () => chamar<{ casados: number; comDuvida: number; recado: string }>('POST', '/financeiro/contas/conciliacao/automatica', {}),
  desfazerConciliacoesAutomaticas: () => chamar<{ desfeitos: number; recado: string }>('POST', '/financeiro/contas/conciliacao/desfazer-automaticas', {}),

  previsaoCaixa: (meses = 6) => chamar<Previsao>('GET', `/financeiro/previsao?meses=${meses}`),

  diaDoCaixa: (dia?: string) => chamar<DiaDoCaixa>('GET', `/financeiro/caixa${dia ? `?dia=${dia}` : ''}`),
  lancarNoCaixa: (corpo: object) => chamar<{ id: string }>('POST', '/financeiro/caixa/movimentos', corpo),
  apagarDoCaixa: (id: string) => chamar<{ ok: true }>('DELETE', `/financeiro/caixa/movimentos/${id}`),
  fecharCaixa: (corpo: object) => chamar<{ dia: string; saldoSistema: number; saldoContado: number; diferenca: number }>('POST', '/financeiro/caixa/fechar', corpo),
  reabrirCaixa: (dia: string) => chamar<{ ok: true; recado: string }>('POST', '/financeiro/caixa/reabrir', { dia }),

  adiantamentosEquipe: (estado?: string) =>
    chamar<AdiantamentoEquipe[]>('GET', `/financeiro/caixa/adiantamentos${estado ? `?estado=${estado}` : ''}`),
  criarAdiantamentoEquipe: (corpo: object) => chamar<{ id: string; estado: string }>('POST', '/financeiro/caixa/adiantamentos', corpo),
  adiantamentoEquipe: (id: string) =>
    chamar<{
      adiantamento: { valor: number; estado: string; finalidade: string; quem: string };
      itens: { id: string; descricao: string; valor: number; data: string; categoria: string | null; documento_id: string | null; recibo: string | null }[];
      gasto: number; sobra: number; aReembolsar: number; semRecibo: number;
    }>('GET', `/financeiro/caixa/adiantamentos/${id}`),
  lancarItemPrestacao: (id: string, corpo: object) => chamar<{ id: string }>('POST', `/financeiro/caixa/adiantamentos/${id}/itens`, corpo),
  prestarContas: (id: string) => chamar<{ ok: true; recado: string }>('POST', `/financeiro/caixa/adiantamentos/${id}/prestar`, {}),
  decidirPrestacao: (id: string, corpo: object) =>
    chamar<{ ok: true; estado: string; gasto?: number; diferenca?: number; recado: string; semRecibo?: number }>('PATCH', `/financeiro/caixa/adiantamentos/${id}`, corpo),

  tabelasHora: () => chamar<TabelaHora[]>('GET', '/financeiro/tabelas-hora'),
  criarTabelaHora: (corpo: object) => chamar<{ id: string; linhas: number }>('POST', '/financeiro/tabelas-hora', corpo),
  apagarTabelaHora: (id: string) => chamar<{ ok: true }>('DELETE', `/financeiro/tabelas-hora/${id}`),
  valorDaHora: (filtros: Record<string, string>) =>
    chamar<{ valorHora: number | null; de: string | null; motivo: string }>('GET', `/financeiro/valor-hora?${new URLSearchParams(filtros)}`),

  exitoDoContrato: (id: string) =>
    chamar<{ contrato: string; baseDoContrato: string; valor: number | null; base: number | null; memoria: string[]; avisos: string[] }>('GET', `/financeiro/contratos/${id}/exito`),
  salvarProveito: (id: string, corpo: object) =>
    chamar<{ contrato: string; valor: number | null; base: number | null; memoria: string[]; avisos: string[] }>('PATCH', `/financeiro/contratos/${id}/proveito`, corpo),

  contaDoProcesso: (id: string) =>
    chamar<{
      processo: { numero: string; resultado: string | null; status: string };
      minutosApontados: number; recebido: number; aReceber: number; gastoProprio: number;
      gastoReembolsavel: number; aPagar: number; custoDeHoras: number; resultado: number;
      margem: number | null; memoria: string[];
    }>('GET', `/financeiro/processos/${id}/conta`),

  rentabilidade: (por = 'cliente', meses = 12) =>
    chamar<{ por: string; meses: number; custoPorPontoCentavos: number | null; linhas: Rentabilidade[]; aviso: string }>(
      'GET', `/financeiro/rentabilidade?por=${por}&meses=${meses}`),

  inadimplenciaCorte: () => chamar<Inadimplencia>('GET', '/financeiro/inadimplencia'),
  aplicarCorte: (corpo: object) => chamar<{ ok: true; oQue: string; diasAtraso: number }>('POST', '/financeiro/inadimplencia/aplicar', corpo),
  desfazerCorte: (pessoaId: string) => chamar<{ desfeitas: number; recado: string }>('POST', '/financeiro/inadimplencia/desfazer', { pessoaId }),

  livroCaixa: (mes?: string) =>
    chamar<{
      mes: string;
      lancamentos: { data: string; tipo: string; valor: number; categoria: string | null }[];
      carneLeao: CarneLeao;
      ano: { ano: number; meses: { mes: string; receitaPf: number; receitaPj: number; despesa: number; base: number; imposto: number }[]; receitaPfAno: number; receitaPjAno: number; despesaAno: number; impostoAno: number };
    }>('GET', `/financeiro/livro-caixa${mes ? `?mes=${mes}` : ''}`),
  lancarLivroCaixa: (corpo: object) => chamar<{ id: string }>('POST', '/financeiro/livro-caixa', corpo),
  apagarLivroCaixa: (id: string) => chamar<{ ok: true }>('DELETE', `/financeiro/livro-caixa/${id}`),

  conferenciaDoMes: (mes: string) => chamar<Conferencia>('GET', `/financeiro/conferencia/${mes}`),
  assinarConferenciaDoMes: (mes: string, corpo: object) =>
    chamar<{ mes: string; assinatura: string; itens: number }>('POST', `/financeiro/conferencia/${mes}`, corpo),

  textosRegua: () =>
    chamar<{ textos: { id: string; dia: number; canal: string; assunto: string | null; texto: string; ativo: boolean }[]; campos: string[]; aviso: string }>('GET', '/financeiro/regua/textos'),
  salvarTextoRegua: (corpo: object) => chamar<{ ok: true }>('POST', '/financeiro/regua/textos', corpo),
  apagarTextoRegua: (id: string) => chamar<{ ok: true; recado: string }>('DELETE', `/financeiro/regua/textos/${id}`),

  repassesSemComprovante: () =>
    chamar<{ id: string; valor: number; pago_em: string; para: string; descricao: string }[]>('GET', '/financeiro/repasses/sem-comprovante'),
  comprovanteRepasse: (id: string, corpo: object) => chamar<{ ok: true; recado: string }>('PATCH', `/financeiro/repasses/${id}/comprovante`, corpo),

  configNfse: () =>
    chamar<{
      config: { municipio_ibge: string | null; inscricao_municipal: string | null; codigo_servico: string | null; aliquota_iss: number | null; regime: string | null; endereco: string | null; certificado_id: string | null } | null;
      faltando: string[]; aviso: string;
    }>('GET', '/financeiro/nfse/config'),
  salvarConfigNfse: (corpo: object) => chamar<{ ok: true }>('POST', '/financeiro/nfse/config', corpo),
};
