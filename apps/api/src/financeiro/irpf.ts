// Imposto do sócio: livro-caixa e carnê-leão (backlog 417). Funções puras.
//
// São duas contas diferentes e muita gente confunde. O escritório recolhe o imposto dele (item 252,
// Simples ou Presumido). O sócio pessoa física que recebe honorário de pessoa física recolhe
// carnê-leão, e abate no livro-caixa as despesas do exercício da profissão.
//
// A tabela progressiva é ato do governo e muda: fica cadastrada (app.irpf_faixas), e sem a faixa do
// mês a conta diz que não dá para calcular, em vez de usar uma alíquota de outro ano.
//
// Base legal: Lei 9.250/1995, art. 8º (livro-caixa e dedução por dependente); Decreto 9.580/2018
// (RIR), arts. 68 a 70 (carnê-leão); Lei 8.134/1990, art. 6º (despesas de custeio dedutíveis).

export interface Faixa { ate: number | null; aliquota: number; deduzir: number }

export interface LancamentoLivro {
  data: string;
  tipo: 'receita_pf' | 'receita_pj' | 'despesa';
  valor: number;
  categoria?: string | null;
}

export interface ParametrosCarneLeao {
  mes: string;                  // AAAA-MM
  lancamentos: LancamentoLivro[];
  faixas: Faixa[] | null;
  /** Dedução legal por dependente, por mês (muda por ato do governo; vem cadastrada). */
  deducaoPorDependente: number | null;
  dependentes: number;
  /** Previdência oficial paga no mês, que é dedutível. */
  previdencia: number;
  /** Saldo de despesa do livro-caixa que sobrou de meses anteriores do mesmo ano. */
  saldoLivroAnterior: number;
}

export interface CarneLeao {
  mes: string;
  receitaPf: number;            // só a de pessoa física entra no carnê-leão
  receitaPj: number;            // a de pessoa jurídica já vem com imposto retido na fonte
  despesaLivro: number;
  despesaUsada: number;
  saldoLivroParaOMesSeguinte: number;
  deducoes: number;
  base: number;
  aliquota: number | null;
  imposto: number;
  /** Até quando recolher: último dia útil do mês seguinte (o DARF é mensal). */
  vencimento: string;
  avisos: string[];
  memoria: string[];
}

const centavos = (v: number) => Math.round(v * 100) / 100;
const dinheiro = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brMes = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;

/** Último dia do mês seguinte, que é quando o DARF do carnê-leão vence. */
export function vencimentoDoDarf(mes: string): string {
  const [a, m] = mes.split('-').map(Number) as [number, number];
  const seguinte = m === 12 ? { a: a + 1, m: 1 } : { a, m: m + 1 };
  const ultimo = new Date(Date.UTC(seguinte.a, seguinte.m, 0)).getUTCDate();
  return `${seguinte.a}-${String(seguinte.m).padStart(2, '0')}-${ultimo}`;
}

/** A faixa em que a base cai, e o imposto dela. */
export function impostoDaBase(base: number, faixas: Faixa[]): { aliquota: number; imposto: number } {
  const ordenadas = [...faixas].sort((a, b) => (a.ate ?? Number.POSITIVE_INFINITY) - (b.ate ?? Number.POSITIVE_INFINITY));
  const faixa = ordenadas.find((f) => f.ate === null || base <= f.ate) ?? ordenadas.at(-1)!;
  return { aliquota: faixa.aliquota, imposto: Math.max(0, centavos(base * (faixa.aliquota / 100) - faixa.deduzir)) };
}

export function calcularCarneLeao(p: ParametrosCarneLeao): CarneLeao {
  const avisos: string[] = [];
  const doMes = p.lancamentos.filter((l) => l.data.slice(0, 7) === p.mes);
  const soma = (tipo: LancamentoLivro['tipo']) => centavos(doMes.filter((l) => l.tipo === tipo).reduce((s, l) => s + l.valor, 0));
  const receitaPf = soma('receita_pf');
  const receitaPj = soma('receita_pj');
  const despesaDoMes = soma('despesa');
  const despesaLivro = centavos(despesaDoMes + p.saldoLivroAnterior);

  // O livro-caixa abate só até o limite da receita: o que sobra vai para o mês seguinte, dentro do
  // mesmo ano-calendário (Lei 9.250/1995, art. 8º, § 3º).
  const despesaUsada = centavos(Math.min(despesaLivro, receitaPf));
  const saldoLivroParaOMesSeguinte = centavos(despesaLivro - despesaUsada);
  if (saldoLivroParaOMesSeguinte > 0) {
    avisos.push(`${dinheiro(saldoLivroParaOMesSeguinte)} de despesa do livro-caixa não couberam na receita deste mês e vão para o mês seguinte, dentro do mesmo ano.`);
  }

  const porDependente = p.deducaoPorDependente === null ? 0 : centavos(p.deducaoPorDependente * p.dependentes);
  if (p.dependentes > 0 && p.deducaoPorDependente === null) {
    avisos.push('A dedução por dependente do ano não está cadastrada: ela ficou de fora da conta.');
  }
  const deducoes = centavos(despesaUsada + porDependente + p.previdencia);
  const base = centavos(Math.max(0, receitaPf - deducoes));

  if (!p.faixas || p.faixas.length === 0) {
    return {
      mes: p.mes, receitaPf, receitaPj, despesaLivro, despesaUsada, saldoLivroParaOMesSeguinte,
      deducoes, base, aliquota: null, imposto: 0, vencimento: vencimentoDoDarf(p.mes),
      avisos: [...avisos, `A tabela do IRPF em vigor em ${brMes(p.mes)} não está cadastrada, então não há como calcular o imposto. Cadastre as faixas daquele mês em Financeiro → Imposto do sócio.`],
      memoria: [],
    };
  }

  const { aliquota, imposto } = impostoDaBase(base, p.faixas);
  if (receitaPj > 0) {
    avisos.push(`${dinheiro(receitaPj)} vieram de pessoa jurídica: o imposto dessas foi retido na fonte e não entra no carnê-leão, mas entram na declaração anual.`);
  }
  return {
    mes: p.mes, receitaPf, receitaPj, despesaLivro, despesaUsada, saldoLivroParaOMesSeguinte,
    deducoes, base, aliquota, imposto, vencimento: vencimentoDoDarf(p.mes),
    avisos,
    memoria: [
      `Receita de pessoa física em ${brMes(p.mes)}: ${dinheiro(receitaPf)}.`,
      `Livro-caixa: ${dinheiro(despesaLivro)} de despesa${p.saldoLivroAnterior > 0 ? ` (inclui ${dinheiro(p.saldoLivroAnterior)} vindos de meses anteriores)` : ''}, dos quais ${dinheiro(despesaUsada)} couberam na receita.`,
      porDependente > 0 ? `Dependentes: ${p.dependentes} × ${dinheiro(p.deducaoPorDependente!)} = ${dinheiro(porDependente)}.` : 'Sem dedução por dependente.',
      p.previdencia > 0 ? `Previdência oficial: ${dinheiro(p.previdencia)}.` : 'Sem previdência oficial lançada no mês.',
      `Base de cálculo: ${dinheiro(receitaPf)} − ${dinheiro(deducoes)} = ${dinheiro(base)}.`,
      `Alíquota de ${String(aliquota).replace('.', ',')}% sobre a base, menos a parcela a deduzir da faixa: ${dinheiro(imposto)}.`,
      `DARF do carnê-leão vence em ${vencimentoDoDarf(p.mes).split('-').reverse().join('/')}.`,
      'É estimativa para o sócio se organizar. A guia que vale é a do programa da Receita, conferida pelo contador.',
    ],
  };
}

export interface ResumoLivro {
  ano: number;
  meses: { mes: string; receitaPf: number; receitaPj: number; despesa: number; base: number; imposto: number }[];
  receitaPfAno: number;
  receitaPjAno: number;
  despesaAno: number;
  impostoAno: number;
}

/** O ano inteiro, mês a mês, com o saldo do livro-caixa passando de um mês para o outro. */
export function resumoDoAno(
  ano: number,
  lancamentos: LancamentoLivro[],
  faixasPorMes: (mes: string) => Faixa[] | null,
  deducaoPorDependente: number | null,
  dependentes: number,
): ResumoLivro {
  const meses: ResumoLivro['meses'] = [];
  let saldo = 0;
  for (let m = 1; m <= 12; m++) {
    const mes = `${ano}-${String(m).padStart(2, '0')}`;
    const r = calcularCarneLeao({
      mes, lancamentos, faixas: faixasPorMes(mes), deducaoPorDependente, dependentes,
      previdencia: 0, saldoLivroAnterior: saldo,
    });
    saldo = r.saldoLivroParaOMesSeguinte;
    meses.push({ mes, receitaPf: r.receitaPf, receitaPj: r.receitaPj, despesa: r.despesaLivro, base: r.base, imposto: r.imposto });
  }
  return {
    ano, meses,
    receitaPfAno: centavos(meses.reduce((s, x) => s + x.receitaPf, 0)),
    receitaPjAno: centavos(meses.reduce((s, x) => s + x.receitaPj, 0)),
    despesaAno: centavos(meses.reduce((s, x) => s + x.despesa, 0)),
    impostoAno: centavos(meses.reduce((s, x) => s + x.imposto, 0)),
  };
}
