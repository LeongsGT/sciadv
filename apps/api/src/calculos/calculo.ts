// Cálculos judiciais (backlog 157): atualização monetária, juros, multa do art. 523 e honorários.
// Função pura (sem banco), para a memória de cálculo ser reproduzível e testada.
//
// Convenções (ficam escritas na memória de cálculo):
// - Correção: produto (1 + variação mensal) dos meses entre o mês da parcela (inclusive) e o mês do
//   cálculo (exclusive). Ex.: parcela de jan/2024 calculada em jan/2025 corrige pelos 12 meses de 2024.
// - Juros simples: taxa mensal × meses (dias / 30) desde o termo inicial, sobre o valor corrigido.
// - SELIC: soma das taxas mensais no mesmo período; como já inclui a correção, não há outro índice.
// - SELIC − IPCA (Lei 14.905/2024, CC art. 406): juros do mês = SELIC − IPCA (nunca negativo),
//   somados, com correção pelo IPCA.

export type SerieIndice = 'ipca' | 'inpc' | 'ipca_e' | 'igpm' | 'selic';
export type Correcao = 'ipca' | 'inpc' | 'ipca_e' | 'igpm' | 'selic' | 'nenhuma';
export type Juros = 'nenhum' | 'simples' | 'selic_menos_ipca';

export interface Parcela { descricao: string; valor: number; data: string }
export interface ParametrosCalculo {
  parcelas: Parcela[];
  dataCalculo: string;                  // AAAA-MM-DD
  correcao: Correcao;
  juros: Juros;
  taxaJurosMensal?: number;              // % ao mês (juros simples), padrão 1
  jurosDesde?: string | null;           // termo inicial (ex.: citação); sem ele, a data de cada parcela
  multa523?: boolean;                   // multa de 10% (CPC, art. 523, § 1º)
  honorariosCumprimento?: boolean;      // honorários de 10% (CPC, art. 523, § 1º)
  honorariosPercentual?: number;        // sucumbência, % sobre a condenação atualizada
}

export interface LinhaCalculo {
  descricao: string; data: string; valor: number; fatorCorrecao: number; corrigido: number;
  jurosPercentual: number; juros: number; total: number;
}
export interface ResultadoCalculo {
  linhas: LinhaCalculo[];
  subtotal: number; multa: number; honorariosCumprimento: number; honorarios: number; total: number;
  avisos: string[]; memoria: string[];
}

/** Índices por série e mês ('AAAA-MM'), em % do mês. */
export type TabelaIndices = Partial<Record<SerieIndice, Record<string, number>>>;

const mesDe = (iso: string) => iso.slice(0, 7);
const proximoMes = (m: string) => {
  const [a, mm] = m.split('-').map(Number) as [number, number];
  return mm === 12 ? `${a + 1}-01` : `${a}-${String(mm + 1).padStart(2, '0')}`;
};
/** Meses de `de` (inclusive) a `ate` (exclusive). */
export function mesesEntre(de: string, ate: string): string[] {
  const r: string[] = [];
  for (let m = mesDe(de); m < mesDe(ate); m = proximoMes(m)) r.push(m);
  return r;
}
const centavos = (v: number) => Math.round(v * 100) / 100;
const dias = (de: string, ate: string) => Math.max(0, Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000));
const br = (iso: string) => iso.split('-').reverse().join('/');
const pct = (v: number) => `${v.toFixed(4).replace('.', ',')}%`;

const NOME: Record<string, string> = { ipca: 'IPCA', inpc: 'INPC', ipca_e: 'IPCA-E', igpm: 'IGP-M', selic: 'SELIC' };

/** Séries de que o cálculo precisa. */
export function seriesNecessarias(p: Pick<ParametrosCalculo, 'correcao' | 'juros'>): SerieIndice[] {
  const s = new Set<SerieIndice>();
  if (p.correcao !== 'nenhuma') s.add(p.correcao);
  if (p.juros === 'selic_menos_ipca') { s.add('selic'); s.add('ipca'); }
  return [...s];
}

export function calcular(p: ParametrosCalculo, indices: TabelaIndices): ResultadoCalculo {
  const avisos = new Set<string>();
  const indice = (serie: SerieIndice, mes: string) => {
    const v = indices[serie]?.[mes];
    if (v === undefined) {
      avisos.add(`${NOME[serie]} de ${mes.split('-').reverse().join('/')} ainda não publicado: contado como zero.`);
      return 0;
    }
    return v;
  };
  const memoria: string[] = [
    `Data do cálculo: ${br(p.dataCalculo)}.`,
    p.correcao === 'nenhuma' ? 'Sem correção monetária.'
      : p.correcao === 'selic' ? 'Correção e juros pela SELIC (soma das taxas mensais), sem outro índice.'
        : `Correção pelo ${NOME[p.correcao]}: produto das variações mensais do mês da parcela até o mês anterior ao do cálculo.`,
    p.juros === 'nenhum' || p.correcao === 'selic' ? 'Sem juros à parte.'
      : p.juros === 'simples' ? `Juros simples de ${String(p.taxaJurosMensal ?? 1).replace('.', ',')}% ao mês (dias / 30), desde ${p.jurosDesde ? br(p.jurosDesde) : 'a data de cada parcela'}.`
        : `Juros pela SELIC menos o IPCA de cada mês (Lei 14.905/2024), nunca negativos, desde ${p.jurosDesde ? br(p.jurosDesde) : 'a data de cada parcela'}.`,
  ];

  const linhas = p.parcelas.map((pa): LinhaCalculo => {
    const meses = mesesEntre(pa.data, p.dataCalculo);
    let fator = 1;
    if (p.correcao === 'selic') fator = 1 + meses.reduce((s, m) => s + indice('selic', m), 0) / 100;
    else if (p.correcao !== 'nenhuma') for (const m of meses) fator *= 1 + indice(p.correcao, m) / 100;
    const corrigido = pa.valor * fator;
    let jurosPct = 0;
    if (p.correcao !== 'selic') {
      const inicio = p.jurosDesde && p.jurosDesde > pa.data ? p.jurosDesde : pa.data;
      if (p.juros === 'simples') jurosPct = (p.taxaJurosMensal ?? 1) * (dias(inicio, p.dataCalculo) / 30);
      if (p.juros === 'selic_menos_ipca') jurosPct = mesesEntre(inicio, p.dataCalculo).reduce((s, m) => s + Math.max(0, indice('selic', m) - indice('ipca', m)), 0);
    }
    const juros = corrigido * (jurosPct / 100);
    return {
      descricao: pa.descricao, data: pa.data, valor: centavos(pa.valor), fatorCorrecao: Math.round(fator * 1e6) / 1e6,
      corrigido: centavos(corrigido), jurosPercentual: Math.round(jurosPct * 1e4) / 1e4, juros: centavos(juros), total: centavos(corrigido + juros),
    };
  });
  const subtotal = centavos(linhas.reduce((s, l) => s + l.total, 0));
  const multa = p.multa523 ? centavos(subtotal * 0.1) : 0;
  const honorariosCumprimento = p.honorariosCumprimento ? centavos(subtotal * 0.1) : 0;
  const honorarios = p.honorariosPercentual ? centavos(subtotal * (p.honorariosPercentual / 100)) : 0;
  if (p.multa523) memoria.push('Multa de 10% (CPC, art. 523, § 1º) sobre o subtotal.');
  if (p.honorariosCumprimento) memoria.push('Honorários de 10% do cumprimento de sentença (CPC, art. 523, § 1º) sobre o subtotal.');
  if (p.honorariosPercentual) memoria.push(`Honorários de sucumbência de ${String(p.honorariosPercentual).replace('.', ',')}% sobre o subtotal.`);
  for (const l of linhas) memoria.push(`${l.descricao} (${br(l.data)}): fator ${l.fatorCorrecao.toString().replace('.', ',')}; juros ${pct(l.jurosPercentual)}.`);
  return { linhas, subtotal, multa, honorariosCumprimento, honorarios, total: centavos(subtotal + multa + honorariosCumprimento + honorarios), avisos: [...avisos], memoria };
}
