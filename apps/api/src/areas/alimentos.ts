// Família: alimentos (backlog 368). Quanto é devido por mês, quanto está atrasado, o que cabe no
// pedido de prisão e o que a revisão muda. Funções puras.
//
// - CPC, art. 528, § 3º, e Súmula 309 do STJ: a prisão civil alcança as três prestações anteriores
//   ao ajuizamento e as que vencerem no curso do processo.
// - O débito mais antigo não deixa de ser cobrado: ele vai para a execução por expropriação
//   (CPC, art. 528, § 8º), e o cálculo separa os dois blocos.

export type Base = 'percentual_rendimento' | 'salarios_minimos' | 'valor_fixo';

export interface Obrigacao {
  base: Base;
  percentual?: number | null;    // % do rendimento
  salarios?: number | null;      // em salários mínimos
  valorFixo?: number | null;
  diaVencimento: number;
  desde: string;                 // AAAA-MM-DD
  ate?: string | null;
}

export interface Pagamento { mes: string; pago: number }

export interface LinhaDebito { mes: string; vencimento: string; devido: number; pago: number; falta: number; naPrisao: boolean }
export interface ResultadoDebito {
  linhas: LinhaDebito[];
  total: number;
  totalPrisao: number;           // o que cabe no pedido de prisão (Súmula 309)
  totalExecucao: number;         // o resto, por expropriação
  cabePrisao: boolean;
  memoria: string[];
  avisos: string[];
}

const centavos = (v: number) => Math.round(v * 100) / 100;
const dinheiro = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (iso: string) => iso.split('-').reverse().join('/');
const proximoMes = (m: string) => {
  const [a, mm] = m.split('-').map(Number) as [number, number];
  return mm === 12 ? `${a + 1}-01` : `${a}-${String(mm + 1).padStart(2, '0')}`;
};
const diasDoMes = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();

/** O vencimento no mês: o dia combinado, ou o último dia quando o mês é mais curto. */
export function vencimentoNoMes(mes: string, dia: number): string {
  return `${mes}-${String(Math.min(dia, diasDoMes(mes))).padStart(2, '0')}`;
}

/**
 * Quanto é devido no mês. Com base no rendimento, precisa do rendimento daquele mês; com base no
 * salário mínimo, do piso do ano. Sem o dado, devolve nulo — e o débito avisa, em vez de chutar.
 */
export function devidoNoMes(o: Obrigacao, mes: string, piso: Record<number, number>, rendimentos: Record<string, number>): number | null {
  if (o.base === 'valor_fixo') return centavos(o.valorFixo ?? 0);
  if (o.base === 'salarios_minimos') {
    const sm = piso[Number(mes.slice(0, 4))];
    return sm ? centavos(sm * (o.salarios ?? 0)) : null;
  }
  const r = rendimentos[mes];
  return r === undefined ? null : centavos(r * ((o.percentual ?? 0) / 100));
}

/**
 * Débito mês a mês da obrigação até a data, separando o que cabe no pedido de prisão.
 * `ajuizamento` é a data do pedido: dela saem as três prestações anteriores da Súmula 309.
 */
export function calcularDebito(
  o: Obrigacao,
  pagamentos: Pagamento[],
  ate: string,
  ajuizamento: string,
  piso: Record<number, number> = {},
  rendimentos: Record<string, number> = {},
): ResultadoDebito {
  const avisos: string[] = [];
  const pagos = new Map(pagamentos.map((p) => [p.mes, p.pago]));
  const fim = o.ate && o.ate < ate ? o.ate : ate;
  const linhas: LinhaDebito[] = [];
  const semDado: string[] = [];
  for (let m = o.desde.slice(0, 7); m <= fim.slice(0, 7); m = proximoMes(m)) {
    const vencimento = vencimentoNoMes(m, o.diaVencimento);
    if (vencimento > fim) break;
    const devido = devidoNoMes(o, m, piso, rendimentos);
    if (devido === null) { semDado.push(m); continue; }
    const pago = centavos(pagos.get(m) ?? 0);
    const falta = centavos(Math.max(0, devido - pago));
    linhas.push({ mes: m, vencimento, devido, pago, falta, naPrisao: false });
  }
  if (semDado.length) {
    avisos.push(o.base === 'percentual_rendimento'
      ? `${semDado.length} mês(es) ficaram de fora porque o rendimento do devedor naquele mês não está lançado (${semDado.slice(0, 3).map((m) => br(`${m}-01`).slice(3)).join(', ')}${semDado.length > 3 ? '...' : ''}).`
      : `${semDado.length} mês(es) ficaram de fora porque o salário mínimo do ano não está cadastrado.`);
  }

  // Súmula 309: as três prestações anteriores ao ajuizamento e as vencidas depois dele.
  const antesDoPedido = linhas.filter((l) => l.falta > 0 && l.vencimento < ajuizamento);
  const tresUltimas = new Set(antesDoPedido.slice(-3).map((l) => l.mes));
  for (const l of linhas) l.naPrisao = l.falta > 0 && (tresUltimas.has(l.mes) || l.vencimento >= ajuizamento);

  const total = centavos(linhas.reduce((s, l) => s + l.falta, 0));
  const totalPrisao = centavos(linhas.filter((l) => l.naPrisao).reduce((s, l) => s + l.falta, 0));
  const memoria = [
    o.base === 'valor_fixo' ? `Valor fixo de ${dinheiro(o.valorFixo ?? 0)} por mês, vencendo todo dia ${o.diaVencimento}.`
      : o.base === 'salarios_minimos' ? `${String(o.salarios ?? 0).replace('.', ',')} salário(s) mínimo(s) por mês, pelo piso de cada ano, vencendo todo dia ${o.diaVencimento}.`
        : `${String(o.percentual ?? 0).replace('.', ',')}% do rendimento do mês, vencendo todo dia ${o.diaVencimento}.`,
    `Período: de ${br(o.desde)} a ${br(fim)} (${linhas.length} mês(es) apurado(s)).`,
    `Pedido de prisão (CPC, art. 528, § 3º, e Súmula 309 do STJ): as três prestações anteriores a ${br(ajuizamento)} e as vencidas depois — ${dinheiro(totalPrisao)}.`,
    `O resto, ${dinheiro(centavos(total - totalPrisao))}, segue por execução (CPC, art. 528, § 8º).`,
  ];
  return {
    linhas, total, totalPrisao, totalExecucao: centavos(total - totalPrisao),
    cabePrisao: totalPrisao > 0, memoria, avisos,
  };
}

export interface Revisao { deAtual: number; paraProposto: number; variacao: number; memoria: string[] }

/** Revisão: quanto a obrigação passa a valer com o rendimento (ou o piso) de hoje. */
export function revisar(o: Obrigacao, atual: number, rendimentoNovo: number | null, pisoNovo: number | null): Revisao {
  let proposto = atual;
  const memoria: string[] = [];
  if (o.base === 'percentual_rendimento' && rendimentoNovo !== null) {
    proposto = centavos(rendimentoNovo * ((o.percentual ?? 0) / 100));
    memoria.push(`${String(o.percentual ?? 0).replace('.', ',')}% do rendimento atual de ${dinheiro(rendimentoNovo)} = ${dinheiro(proposto)}.`);
  } else if (o.base === 'salarios_minimos' && pisoNovo !== null) {
    proposto = centavos(pisoNovo * (o.salarios ?? 0));
    memoria.push(`${String(o.salarios ?? 0).replace('.', ',')} salário(s) mínimo(s) de ${dinheiro(pisoNovo)} = ${dinheiro(proposto)}.`);
  } else {
    memoria.push('Valor fixo: a revisão depende de prova da mudança na necessidade ou na possibilidade (CC, art. 1.699), não de índice.');
  }
  const variacao = atual ? Math.round(((proposto - atual) / atual) * 10000) / 100 : 0;
  memoria.push(`De ${dinheiro(atual)} para ${dinheiro(proposto)}: ${variacao >= 0 ? '+' : ''}${String(variacao).replace('.', ',')}%.`);
  return { deAtual: atual, paraProposto: proposto, variacao, memoria };
}
