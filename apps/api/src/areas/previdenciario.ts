// Previdenciário (backlog 361 e 362): tempo de contribuição, carência, as regras da EC 103/2019 e a
// RMI. Funções puras: a entrada é o CNIS, a saída traz a conta aberta, para o cliente conferir.
//
// IMPORTANTE, e está escrito na tela: estas contas seguem a lei e os atos públicos citados em cada
// regra, mas o cálculo do INSS tem detalhes de caso (atividade especial, concomitância, períodos
// rurais sem registro, revisões judiciais) que nenhum sistema decide sozinho. O resultado é um
// ponto de partida conferido por quem assina, não um laudo.
//
// Fontes:
// - EC 103/2019: regra permanente (arts. 19 e 201 da CF) e as transições (arts. 15 a 20).
// - Lei 8.213/1991, art. 25: carência de 180 contribuições para idade e tempo de contribuição.
// - Lei 8.213/1991, art. 29, e EC 103, art. 26: média de 100% dos salários desde 07/1994, com
//   coeficiente de 60% mais 2% por ano acima de 20 (homem) ou 15 (mulher).

export type Sexo = 'f' | 'm';
export type Especie = 'idade' | 'contribuicao' | 'professor' | 'especial' | 'rural' | 'invalidez';
export type TipoVinculo = 'empregado' | 'contribuinte_individual' | 'facultativo' | 'rural' | 'especial' | 'militar' | 'servidor';

export interface Vinculo {
  empregador: string;
  inicio: string;                        // AAAA-MM-DD
  fim: string | null;                    // nulo = em curso
  tipo: TipoVinculo;
  especialFator?: number | null;         // 1,2 ou 1,4 na conversão de tempo especial
  contaCarencia: boolean;
  remuneracoes?: Record<string, number>; // {'AAAA-MM': salário de contribuição}
}

export interface Segurado { nascimento: string; sexo: Sexo; especie: Especie }

export interface Tempo { dias: number; anos: number; meses: number; diasResto: number; diasConvertidos: number }

export interface Regra {
  codigo: string;
  nome: string;
  fundamento: string;
  exigencias: { o_que: string; exigido: string; tem: string; cumpre: boolean }[];
  cumpre: boolean;
  /** O que falta, em palavras, quando não cumpre. */
  falta: string | null;
}

const DIA = 86_400_000;
const ts = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const mesDe = (iso: string) => iso.slice(0, 7);
const br = (iso: string) => iso.split('-').reverse().join('/');

/** Dias de um intervalo, contando as duas pontas (como o INSS conta). */
const diasNo = (inicio: string, fim: string) => Math.round((ts(fim) - ts(inicio)) / DIA) + 1;

/** Idade em anos e meses completos numa data. */
export function idadeEm(nascimento: string, data: string): { anos: number; meses: number } {
  const [an, mn, dn] = nascimento.split('-').map(Number) as [number, number, number];
  const [ad, md, dd] = data.split('-').map(Number) as [number, number, number];
  let anos = ad - an;
  let meses = md - mn;
  if (dd < dn) meses -= 1;
  if (meses < 0) { anos -= 1; meses += 12; }
  return { anos: Math.max(0, anos), meses: Math.max(0, meses) };
}

/** Une os vínculos num só conjunto de períodos: tempo concomitante conta uma vez só. */
export function periodosUnidos(vinculos: Vinculo[], ate: string): { inicio: string; fim: string }[] {
  const brutos = vinculos
    .map((v) => ({ inicio: v.inicio, fim: v.fim && v.fim < ate ? v.fim : ate }))
    .filter((p) => p.inicio <= p.fim)
    .sort((a, b) => (a.inicio < b.inicio ? -1 : a.inicio > b.inicio ? 1 : 0));
  const unidos: { inicio: string; fim: string }[] = [];
  for (const p of brutos) {
    const ultimo = unidos.at(-1);
    // Encosta quando o período seguinte começa no dia seguinte ao fim do anterior (ou antes).
    if (ultimo && ts(p.inicio) <= ts(ultimo.fim) + DIA) {
      if (p.fim > ultimo.fim) ultimo.fim = p.fim;
    } else unidos.push({ ...p });
  }
  return unidos;
}

/**
 * Tempo de contribuição até a data, em dias, anos, meses e dias.
 * O tempo especial entra convertido (fator 1,2 ou 1,4); o acréscimo vem separado, para a memória
 * mostrar quanto veio da conversão.
 */
export function tempoContribuicao(vinculos: Vinculo[], ate: string): Tempo {
  const dias = periodosUnidos(vinculos, ate).reduce((s, p) => s + diasNo(p.inicio, p.fim), 0);
  let convertidos = 0;
  for (const v of vinculos) {
    const fator = v.especialFator;
    if (!fator || fator <= 1) continue;
    const fim = v.fim && v.fim < ate ? v.fim : ate;
    if (v.inicio > fim) continue;
    convertidos += Math.round(diasNo(v.inicio, fim) * (fator - 1));
  }
  const total = dias + convertidos;
  const anos = Math.floor(total / 365);
  const resto = total - anos * 365;
  const meses = Math.floor(resto / 30);
  return { dias: total, anos, meses, diasResto: resto - meses * 30, diasConvertidos: convertidos };
}

/** Carência: meses com contribuição, contados uma vez cada (Lei 8.213/1991, art. 25). */
export function carencia(vinculos: Vinculo[], ate: string): number {
  const meses = new Set<string>();
  for (const v of vinculos) {
    if (!v.contaCarencia) continue;
    const fim = v.fim && v.fim < ate ? v.fim : ate;
    if (v.inicio > fim) continue;
    for (let m = mesDe(v.inicio); m <= mesDe(fim); m = proximoMes(m)) meses.add(m);
  }
  return meses.size;
}

export function proximoMes(m: string): string {
  const [a, mm] = m.split('-').map(Number) as [number, number];
  return mm === 12 ? `${a + 1}-01` : `${a}-${String(mm + 1).padStart(2, '0')}`;
}

const EC103 = '2019-11-13';           // a reforma entrou em vigor
const anoDe = (iso: string) => Number(iso.slice(0, 4));
const emAnosMeses = (t: Tempo) => `${t.anos} ano(s), ${t.meses} mês(es) e ${t.diasResto} dia(s)`;
const idadeTexto = (i: { anos: number; meses: number }) => `${i.anos} ano(s) e ${i.meses} mês(es)`;

/** Pontos exigidos no ano (EC 103, art. 15): 86/96 em 2019, mais um por ano, até 100/105. */
export function pontosExigidos(sexo: Sexo, ano: number): number {
  const base = sexo === 'f' ? 86 : 96;
  const teto = sexo === 'f' ? 100 : 105;
  return Math.min(teto, base + Math.max(0, ano - 2019));
}

/** Idade mínima progressiva em meses (EC 103, art. 16): 56/61 em 2019, mais 6 meses por ano. */
export function idadeProgressivaMeses(sexo: Sexo, ano: number): number {
  const base = sexo === 'f' ? 56 * 12 : 61 * 12;
  const teto = sexo === 'f' ? 62 * 12 : 65 * 12;
  return Math.min(teto, base + Math.max(0, ano - 2019) * 6);
}

const mesesDa = (i: { anos: number; meses: number }) => i.anos * 12 + i.meses;

/**
 * As regras de aposentadoria que cabem no caso, cada uma com o que exige, o que a pessoa tem e o
 * que falta. Nenhuma regra é "a melhor": a tela mostra todas e quem assina escolhe.
 */
export function regras(seg: Segurado, vinculos: Vinculo[], data: string): Regra[] {
  const t = tempoContribuicao(vinculos, data);
  const c = carencia(vinculos, data);
  const idade = idadeEm(seg.nascimento, data);
  const tNa = tempoContribuicao(vinculos, EC103);
  const ano = anoDe(data);
  const minTC = seg.sexo === 'f' ? 30 : 35;
  const r: Regra[] = [];

  const exig = (o_que: string, exigido: string, tem: string, cumpre: boolean) => ({ o_que, exigido, tem, cumpre });
  const fechar = (codigo: string, nome: string, fundamento: string, exigencias: Regra['exigencias']): Regra => {
    const cumpre = exigencias.every((e) => e.cumpre);
    const pendentes = exigencias.filter((e) => !e.cumpre);
    return {
      codigo, nome, fundamento, exigencias, cumpre,
      falta: cumpre ? null : pendentes.map((e) => `${e.o_que}: falta chegar a ${e.exigido} (hoje ${e.tem})`).join('; '),
    };
  };

  // 1. Idade, regra permanente da EC 103.
  const idadeMin = seg.sexo === 'f' ? 62 : 65;
  r.push(fechar('idade', 'Aposentadoria por idade', 'EC 103/2019, art. 19; Lei 8.213/1991, art. 25, II', [
    exig('Idade', `${idadeMin} anos`, idadeTexto(idade), idade.anos >= idadeMin),
    exig('Tempo de contribuição', seg.sexo === 'f' ? '15 anos' : '20 anos', emAnosMeses(t), t.anos >= (seg.sexo === 'f' ? 15 : 20)),
    exig('Carência', '180 contribuições', `${c} contribuições`, c >= 180),
  ]));

  // 2. Direito adquirido antes da reforma: quem já tinha o tempo em 13/11/2019 não perde.
  r.push(fechar('adquirido', 'Direito adquirido antes da EC 103', 'EC 103/2019, art. 3º (regra anterior: Lei 8.213/1991, art. 201, § 7º, I)', [
    exig('Tempo de contribuição em 13/11/2019', `${minTC} anos`, emAnosMeses(tNa), tNa.anos >= minTC),
    exig('Carência', '180 contribuições', `${c} contribuições`, c >= 180),
  ]));

  // 3. Transição por pontos.
  const pontosTem = idade.anos + t.anos;
  const pontosPrecisa = pontosExigidos(seg.sexo, ano);
  r.push(fechar('pontos', 'Transição por pontos', 'EC 103/2019, art. 15', [
    exig('Tempo de contribuição', `${minTC} anos`, emAnosMeses(t), t.anos >= minTC),
    exig('Pontos (idade + tempo)', `${pontosPrecisa} pontos em ${ano}`, `${pontosTem} pontos`, pontosTem >= pontosPrecisa),
    exig('Carência', '180 contribuições', `${c} contribuições`, c >= 180),
  ]));

  // 4. Transição por idade mínima progressiva.
  const progMeses = idadeProgressivaMeses(seg.sexo, ano);
  const progTexto = `${Math.floor(progMeses / 12)} anos${progMeses % 12 ? ` e ${progMeses % 12} meses` : ''}`;
  r.push(fechar('progressiva', 'Transição por idade mínima progressiva', 'EC 103/2019, art. 16', [
    exig('Tempo de contribuição', `${minTC} anos`, emAnosMeses(t), t.anos >= minTC),
    exig('Idade mínima', `${progTexto} em ${ano}`, idadeTexto(idade), mesesDa(idade) >= progMeses),
    exig('Carência', '180 contribuições', `${c} contribuições`, c >= 180),
  ]));

  // 5 e 6. Pedágios: só para quem já contribuía em 13/11/2019.
  const faltavaDias = Math.max(0, minTC * 365 - tNa.dias);
  if (tNa.dias > 0) {
    // Pedágio de 50%: só quem estava a até 2 anos do tempo mínimo na data da reforma.
    const cabe50 = faltavaDias <= 2 * 365;
    const exige50 = minTC * 365 + Math.round(faltavaDias * 0.5);
    r.push(fechar('pedagio50', 'Pedágio de 50%', 'EC 103/2019, art. 17', [
      exig('Faltar até 2 anos em 13/11/2019', 'até 2 anos', `${(faltavaDias / 365).toFixed(1).replace('.', ',')} ano(s)`, cabe50),
      exig('Tempo de contribuição', `${(exige50 / 365).toFixed(2).replace('.', ',')} anos (${minTC} + metade do que faltava)`, emAnosMeses(t), t.dias >= exige50),
      exig('Carência', '180 contribuições', `${c} contribuições`, c >= 180),
    ]));

    // Pedágio de 100%: dobra o que faltava, com idade mínima fixa.
    const idade100 = seg.sexo === 'f' ? 57 : 60;
    const exige100 = minTC * 365 + faltavaDias;
    r.push(fechar('pedagio100', 'Pedágio de 100%', 'EC 103/2019, art. 20', [
      exig('Idade mínima', `${idade100} anos`, idadeTexto(idade), idade.anos >= idade100),
      exig('Tempo de contribuição', `${(exige100 / 365).toFixed(2).replace('.', ',')} anos (${minTC} + o que faltava)`, emAnosMeses(t), t.dias >= exige100),
      exig('Carência', '180 contribuições', `${c} contribuições`, c >= 180),
    ]));
  }

  // 7. Idade rural, quando o CNIS tem vínculo rural.
  if (vinculos.some((v) => v.tipo === 'rural') || seg.especie === 'rural') {
    const idadeRural = seg.sexo === 'f' ? 55 : 60;
    const mesesRurais = carencia(vinculos.filter((v) => v.tipo === 'rural'), data);
    r.push(fechar('rural', 'Aposentadoria por idade do trabalhador rural', 'Lei 8.213/1991, arts. 48, § 1º, e 143', [
      exig('Idade', `${idadeRural} anos`, idadeTexto(idade), idade.anos >= idadeRural),
      exig('Atividade rural', '180 meses', `${mesesRurais} meses`, mesesRurais >= 180),
    ]));
  }

  return r;
}

/** Quando a pessoa passa a cumprir cada regra, procurando mês a mês até 25 anos à frente. */
export function quandoCumpre(seg: Segurado, vinculos: Vinculo[], de: string): Record<string, string | null> {
  const saida: Record<string, string | null> = {};
  const emCurso = vinculos.some((v) => !v.fim);
  for (const r of regras(seg, vinculos, de)) {
    if (r.cumpre) { saida[r.codigo] = de; continue; }
    saida[r.codigo] = null;
    if (!emCurso) continue;   // sem contribuição em curso, o tempo não anda
    let m = mesDe(de);
    for (let i = 0; i < 300; i++) {
      m = proximoMes(m);
      const dia = `${m}-28`;
      const achou = regras(seg, vinculos, dia).find((x) => x.codigo === r.codigo);
      if (achou?.cumpre) { saida[r.codigo] = dia; break; }
    }
  }
  return saida;
}

// --- RMI e atrasados (362) ----------------------------------------------------------------------

export interface ParametrosRmi {
  sexo: Sexo;
  dib: string;                                  // data de início do benefício
  /** Salários de contribuição por mês, já corrigidos para a data do cálculo. */
  salarios: Record<string, number>;
  tempoDias: number;                            // tempo de contribuição na DIB
  salarioMinimo: number | null;
  tetoInss: number | null;
  /** O que o INSS concedeu, para a conferência (362). */
  rmiDoInss?: number | null;
}

export interface ResultadoRmi {
  mesesUsados: number;
  media: number;
  coeficiente: number;                          // em %
  rmi: number;
  limitada: 'piso' | 'teto' | null;
  diferencaInss: number | null;                 // rmi − o que o INSS deu
  avisos: string[];
  memoria: string[];
}

const centavos = (v: number) => Math.round(v * 100) / 100;
const dinheiro = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * RMI pela EC 103: média de 100% dos salários desde 07/1994, coeficiente de 60% mais 2% por ano
 * acima de 20 (homem) ou 15 (mulher), limitada ao piso e ao teto.
 */
export function calcularRmi(p: ParametrosRmi): ResultadoRmi {
  const avisos: string[] = [];
  const meses = Object.keys(p.salarios).filter((m) => m >= '1994-07' && m <= mesDe(p.dib)).sort();
  const fora = Object.keys(p.salarios).filter((m) => m < '1994-07').length;
  if (fora) avisos.push(`${fora} mês(es) antes de julho de 1994 ficaram fora da média (EC 103/2019, art. 26).`);
  if (!meses.length) {
    return {
      mesesUsados: 0, media: 0, coeficiente: 0, rmi: 0, limitada: null, diferencaInss: null,
      avisos: [...avisos, 'Sem salário de contribuição de julho de 1994 em diante: não há como calcular a média.'],
      memoria: [],
    };
  }
  const soma = meses.reduce((s, m) => s + (p.salarios[m] ?? 0), 0);
  const media = soma / meses.length;
  const anosBase = p.sexo === 'f' ? 15 : 20;
  const anos = Math.floor(p.tempoDias / 365);
  const coeficiente = Math.min(100, 60 + Math.max(0, anos - anosBase) * 2);
  let rmi = media * (coeficiente / 100);
  let limitada: 'piso' | 'teto' | null = null;
  if (p.tetoInss && rmi > p.tetoInss) { rmi = p.tetoInss; limitada = 'teto'; }
  else if (p.salarioMinimo && rmi < p.salarioMinimo) { rmi = p.salarioMinimo; limitada = 'piso'; }
  if (!p.tetoInss || !p.salarioMinimo) avisos.push(`Piso e teto do ano da DIB (${p.dib.slice(0, 4)}) não estão cadastrados: a RMI saiu sem limite.`);

  const memoria = [
    `Média: soma de ${meses.length} salário(s) de contribuição de ${br(`${meses[0]!}-01`).slice(3)} a ${br(`${meses.at(-1)!}-01`).slice(3)} (${dinheiro(centavos(soma))}) dividida por ${meses.length} = ${dinheiro(centavos(media))}.`,
    `Coeficiente: 60% mais 2% por ano acima de ${anosBase} (tem ${anos} anos) = ${coeficiente}%.`,
    `RMI: ${dinheiro(centavos(media))} × ${coeficiente}% = ${dinheiro(centavos(media * (coeficiente / 100)))}.`,
  ];
  if (limitada === 'teto') memoria.push(`Limitada ao teto do INSS (${dinheiro(p.tetoInss!)}).`);
  if (limitada === 'piso') memoria.push(`Elevada ao salário mínimo (${dinheiro(p.salarioMinimo!)}).`);

  const diferencaInss = p.rmiDoInss ? centavos(centavos(rmi) - p.rmiDoInss) : null;
  if (diferencaInss !== null) {
    memoria.push(diferencaInss > 0
      ? `O INSS concedeu ${dinheiro(p.rmiDoInss!)}: ${dinheiro(diferencaInss)} a menos do que esta conta.`
      : diferencaInss < 0
        ? `O INSS concedeu ${dinheiro(p.rmiDoInss!)}: ${dinheiro(-diferencaInss)} a mais do que esta conta — confira os salários antes de pedir revisão.`
        : `O INSS concedeu exatamente o que esta conta dá (${dinheiro(p.rmiDoInss!)}).`);
  }
  return { mesesUsados: meses.length, media: centavos(media), coeficiente, rmi: centavos(rmi), limitada, diferencaInss, avisos, memoria };
}

/** Atrasados da DIB até a data do cálculo: uma parcela por mês, mais o 13º de cada ano. */
export function parcelasAtrasadas(dib: string, ate: string, rmi: number, pagoPeloInss = 0): { descricao: string; valor: number; data: string }[] {
  const saida: { descricao: string; valor: number; data: string }[] = [];
  const diferenca = centavos(rmi - pagoPeloInss);
  if (diferenca <= 0) return saida;
  const porAno = new Map<string, number>();
  for (let m = mesDe(dib); m <= mesDe(ate); m = proximoMes(m)) {
    const primeiro = m === mesDe(dib);
    // No mês da DIB, a parcela é proporcional aos dias a partir dela.
    const dias = primeiro ? 30 - Number(dib.slice(8, 10)) + 1 : 30;
    const valor = centavos((diferenca * Math.min(30, dias)) / 30);
    // A parcela é devida no próprio mês da competência: a data é o último dia dele, que é o termo
    // inicial da correção monetária de cada parcela.
    const ultimoDia = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
    if (valor > 0) saida.push({ descricao: `Competência ${br(`${m}-01`).slice(3)}`, valor, data: `${m}-${ultimoDia}` });
    porAno.set(m.slice(0, 4), (porAno.get(m.slice(0, 4)) ?? 0) + Math.min(30, dias) / 30);
  }
  for (const [ano, mesesDoAno] of porAno) {
    const avos = Math.min(12, Math.round(mesesDoAno));
    if (avos < 1) continue;
    saida.push({ descricao: `13º de ${ano} (${avos}/12)`, valor: centavos((diferenca * avos) / 12), data: `${ano}-12-20` });
  }
  return saida.filter((p) => p.data <= ate).sort((a, b) => (a.data < b.data ? -1 : 1));
}
