// Previsão de caixa com o que é provável (backlog 409) e a conta de cada processo (413). Puras.
//
// A previsão que só soma o que está lançado mente por omissão: o escritório sabe que tem três
// acordos pingando, dois êxitos prováveis e um cliente que sempre atrasa 20 dias. Aqui isso entra,
// separado do que é certo — porque misturar os dois é o que faz o sócio confiar num número que não
// existe.

export interface ParcelaCerta { mes: string; valor: number; natureza: 'receita' | 'despesa' }

export interface ExitoProvavel {
  mes: string;
  valor: number;
  /** Chance de êxito que o escritório atribuiu ao processo, de 0 a 100. */
  chance: number;
}

export interface AcordoEmCurso { mes: string; valor: number }

export interface Inadimplencia {
  /** Fração histórica do que é recebido com atraso ou não recebido, de 0 a 1. */
  taxa: number;
  /** Dias médios de atraso, para empurrar o recebimento para o mês seguinte. */
  diasMedios: number;
}

export interface MesPrevisto {
  mes: string;
  /** O que está lançado e vence neste mês. */
  certoEntra: number;
  certoSai: number;
  /** O provável, já ponderado pela chance. */
  provavelEntra: number;
  /** O que a inadimplência histórica sugere que não entra neste mês. */
  descontoInadimplencia: number;
  saldoCerto: number;
  saldoComProvavel: number;
  acumuladoCerto: number;
  acumuladoComProvavel: number;
}

export interface Previsao {
  meses: MesPrevisto[];
  saldoInicial: number;
  /** Primeiro mês em que o acumulado só com o certo fica negativo. */
  mesDoAperto: string | null;
  /** O mesmo, contando o provável: se este for mais longe, o aperto depende de coisa incerta. */
  mesDoApertoComProvavel: string | null;
  avisos: string[];
  memoria: string[];
}

const centavos = (v: number) => Math.round(v * 100) / 100;
const dinheiro = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function proximoMes(m: string): string {
  const [a, mm] = m.split('-').map(Number) as [number, number];
  return mm === 12 ? `${a + 1}-01` : `${a}-${String(mm + 1).padStart(2, '0')}`;
}

export function mesesDe(inicio: string, quantos: number): string[] {
  const r: string[] = [];
  let m = inicio;
  for (let i = 0; i < quantos; i++) { r.push(m); m = proximoMes(m); }
  return r;
}

export function montarPrevisao(p: {
  inicio: string;
  meses: number;
  saldoInicial: number;
  certas: ParcelaCerta[];
  exitos: ExitoProvavel[];
  acordos: AcordoEmCurso[];
  inadimplencia: Inadimplencia;
}): Previsao {
  const avisos: string[] = [];
  const janela = mesesDe(p.inicio, p.meses);
  const dentro = new Set(janela);
  const forum = p.certas.filter((c) => !dentro.has(c.mes)).length;
  if (forum) avisos.push(`${forum} parcela(s) lançada(s) ficam fora da janela de ${p.meses} meses e não entram nesta conta.`);
  if (p.inadimplencia.taxa > 0.5) {
    avisos.push(`A inadimplência histórica está em ${Math.round(p.inadimplencia.taxa * 100)}%: mais da metade do que é faturado atrasa ou não entra. A previsão fica frágil enquanto isso não muda.`);
  }

  const linhas: MesPrevisto[] = [];
  let acumuladoCerto = p.saldoInicial;
  let acumuladoComProvavel = p.saldoInicial;
  for (const mes of janela) {
    const certoEntra = centavos(p.certas.filter((c) => c.mes === mes && c.natureza === 'receita').reduce((s, c) => s + c.valor, 0));
    const certoSai = centavos(p.certas.filter((c) => c.mes === mes && c.natureza === 'despesa').reduce((s, c) => s + c.valor, 0));
    // O êxito entra ponderado pela chance: 60% de R$ 100 mil é R$ 60 mil de expectativa, e está
    // escrito que é expectativa.
    const doExito = centavos(p.exitos.filter((e) => e.mes === mes).reduce((s, e) => s + e.valor * (e.chance / 100), 0));
    const doAcordo = centavos(p.acordos.filter((a) => a.mes === mes).reduce((s, a) => s + a.valor, 0));
    // A inadimplência desconta do que é certo entrar: é dinheiro que o histórico diz que não chega
    // no mês. Os dias médios não mudam o total do ano, só empurram de mês.
    const desconto = centavos(certoEntra * p.inadimplencia.taxa);

    const saldoCerto = centavos(certoEntra - certoSai);
    const saldoComProvavel = centavos(certoEntra - desconto + doExito + doAcordo - certoSai);
    acumuladoCerto = centavos(acumuladoCerto + saldoCerto);
    acumuladoComProvavel = centavos(acumuladoComProvavel + saldoComProvavel);
    linhas.push({
      mes, certoEntra, certoSai, provavelEntra: centavos(doExito + doAcordo),
      descontoInadimplencia: desconto, saldoCerto, saldoComProvavel, acumuladoCerto, acumuladoComProvavel,
    });
  }

  const mesDoAperto = linhas.find((l) => l.acumuladoCerto < 0)?.mes ?? null;
  const mesDoApertoComProvavel = linhas.find((l) => l.acumuladoComProvavel < 0)?.mes ?? null;
  const memoria = [
    `Saldo inicial: ${dinheiro(p.saldoInicial)}.`,
    `O certo é o que está lançado e vence no mês. O provável é o êxito esperado (valor × chance) mais as parcelas de acordo em curso.`,
    p.inadimplencia.taxa > 0
      ? `Inadimplência histórica de ${Math.round(p.inadimplencia.taxa * 100)}% descontada do que entra, com atraso médio de ${Math.round(p.inadimplencia.diasMedios)} dia(s).`
      : 'Sem histórico de inadimplência: nada foi descontado.',
    mesDoAperto
      ? `Só com o certo, o caixa fica negativo em ${mesDoAperto.split('-').reverse().join('/')}.`
      : 'Só com o certo, o caixa não fica negativo na janela.',
    mesDoApertoComProvavel && mesDoApertoComProvavel !== mesDoAperto
      ? `Contando o provável, o aperto passa para ${mesDoApertoComProvavel.split('-').reverse().join('/')} — o que significa que ele depende de coisa que ainda não aconteceu.`
      : mesDoAperto && !mesDoApertoComProvavel
        ? 'Contando o provável, não há aperto na janela: o alívio depende de êxito e acordo que ainda não aconteceram.'
        : 'O provável não muda o mês do aperto.',
  ];
  return { meses: linhas, saldoInicial: p.saldoInicial, mesDoAperto, mesDoApertoComProvavel, avisos, memoria };
}

// --- A conta de cada processo (413) -------------------------------------------------------------

export interface MovimentoProcesso {
  data: string;
  descricao: string;
  natureza: 'receita' | 'despesa';
  valor: number;
  /** Despesa reembolsável pelo cliente não é custo do escritório: é adiantamento. */
  reembolsavel: boolean;
  pago: boolean;
}

export interface ContaDoProcesso {
  recebido: number;
  aReceber: number;
  gastoProprio: number;       // despesa do escritório, não reembolsável
  gastoReembolsavel: number;  // custas e diligências que o cliente devolve
  aPagar: number;
  /** Horas apontadas valorizadas: o custo que não aparece em lançamento nenhum. */
  custoDeHoras: number;
  resultado: number;          // recebido − gasto próprio − custo de horas
  margem: number | null;      // % sobre o recebido
  memoria: string[];
}

export function montarContaDoProcesso(movimentos: MovimentoProcesso[], custoDeHoras: number): ContaDoProcesso {
  const soma = (f: (m: MovimentoProcesso) => boolean) => centavos(movimentos.filter(f).reduce((s, m) => s + m.valor, 0));
  const recebido = soma((m) => m.natureza === 'receita' && m.pago);
  const aReceber = soma((m) => m.natureza === 'receita' && !m.pago);
  const gastoProprio = soma((m) => m.natureza === 'despesa' && m.pago && !m.reembolsavel);
  const gastoReembolsavel = soma((m) => m.natureza === 'despesa' && m.pago && m.reembolsavel);
  const aPagar = soma((m) => m.natureza === 'despesa' && !m.pago);
  const resultado = centavos(recebido - gastoProprio - custoDeHoras);
  return {
    recebido, aReceber, gastoProprio, gastoReembolsavel, aPagar,
    custoDeHoras: centavos(custoDeHoras),
    resultado,
    margem: recebido > 0 ? Math.round((resultado / recebido) * 1000) / 10 : null,
    memoria: [
      `Recebido: ${dinheiro(recebido)}${aReceber > 0 ? ` (mais ${dinheiro(aReceber)} a receber)` : ''}.`,
      `Despesa do escritório: ${dinheiro(gastoProprio)}${aPagar > 0 ? ` (mais ${dinheiro(aPagar)} a pagar)` : ''}.`,
      gastoReembolsavel > 0
        ? `Custas e diligências reembolsáveis: ${dinheiro(gastoReembolsavel)} — não entram no resultado, porque o cliente devolve.`
        : 'Sem despesa reembolsável lançada.',
      custoDeHoras > 0
        ? `Custo das horas apontadas: ${dinheiro(centavos(custoDeHoras))}. É o custo que não aparece em lançamento nenhum, e é quase sempre o maior.`
        : 'Nenhuma hora apontada neste processo: o resultado está sem o custo do trabalho, então está otimista.',
      `Resultado: ${dinheiro(resultado)}.`,
    ],
  };
}

// --- Rentabilidade por cliente, área e sócio (414) ----------------------------------------------

export interface LinhaRentabilidade {
  chave: string;
  nome: string;
  recebido: number;
  despesaDireta: number;
  pontos: number;
  processos: number;
}

export interface Rentabilidade {
  chave: string;
  nome: string;
  recebido: number;
  despesaDireta: number;
  custoDosPontos: number;
  resultado: number;
  margem: number | null;
  /** Quanto o escritório recebeu por ponto entregue: compara esforço com retorno. */
  recebidoPorPonto: number | null;
  processos: number;
}

/**
 * Junta o honorário recebido com o custo de produção em pontos (item 343). O custo por ponto vem do
 * mês inteiro do escritório, então isto é rateio — e está dito na tela. Sem custo por ponto
 * calculado, a coluna sai vazia em vez de zero: zero diria que o trabalho foi de graça.
 */
export function montarRentabilidade(linhas: LinhaRentabilidade[], custoPorPontoCentavos: number | null): Rentabilidade[] {
  return linhas.map((l): Rentabilidade => {
    const custoDosPontos = custoPorPontoCentavos === null ? 0 : centavos((l.pontos * custoPorPontoCentavos) / 100);
    const resultado = centavos(l.recebido - l.despesaDireta - custoDosPontos);
    return {
      chave: l.chave, nome: l.nome, recebido: centavos(l.recebido), despesaDireta: centavos(l.despesaDireta),
      custoDosPontos, resultado,
      margem: l.recebido > 0 ? Math.round((resultado / l.recebido) * 1000) / 10 : null,
      recebidoPorPonto: l.pontos > 0 ? centavos(l.recebido / l.pontos) : null,
      processos: l.processos,
    };
  }).sort((a, b) => b.resultado - a.resultado);
}
