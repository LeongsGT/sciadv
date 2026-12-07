// Trabalhista (backlog 363): verbas rescisórias, horas extras, adicionais e FGTS, com a conta aberta
// para virar planilha de juntada. Funções puras.
//
// O que a conta segue, e está escrito na memória de cálculo:
// - CLT, arts. 477 e 487 (rescisão e aviso prévio) e Lei 12.506/2011 (3 dias por ano, até 90).
// - CLT, art. 487, § 1º: aviso indenizado projeta o tempo de serviço (conta nos avos do 13º e das férias).
// - CLT, arts. 129 a 146 e CF, art. 7º, XVII: férias e o terço constitucional.
// - Lei 4.090/1962: 13º proporcional, um avo por mês com 15 dias ou mais.
// - Lei 8.036/1990, arts. 15 e 18: FGTS de 8% e a multa de 40% (20% no acordo do art. 484-A da CLT).
// - CLT, art. 59 e CF, art. 7º, XVI: hora extra com adicional mínimo de 50%.
// - Súmula 172 do TST: a hora extra habitual repercute no descanso semanal remunerado.
// - CLT, art. 73 (adicional noturno de 20% e hora reduzida de 52min30s), art. 192 (insalubridade de
//   10%, 20% ou 40% do salário mínimo) e art. 193, § 1º (periculosidade de 30% do salário base).

export type Motivo = 'sem_justa_causa' | 'justa_causa' | 'pedido_demissao' | 'acordo_484a' | 'termino_contrato' | 'rescisao_indireta';

export interface ParametrosRescisao {
  salarioMensal: number;
  admissao: string;                 // AAAA-MM-DD
  saida: string;                    // AAAA-MM-DD (último dia trabalhado)
  motivo: Motivo;
  avisoCumprido?: boolean;          // trabalhou o aviso (não indenizado)
  feriasVencidasDias?: number;      // dias de férias vencidas em aberto
  saldoFgts?: number;               // saldo da conta, para a multa
  mediaVariaveis?: number;          // média de comissões, horas extras e adicionais habituais
}

export interface Verba { descricao: string; base: string; valor: number; fgts: boolean }
export interface ResultadoRescisao {
  verbas: Verba[];
  bruto: number;
  fgtsSobreVerbas: number;
  multaFgts: number;
  total: number;
  avisoDias: number;
  projecaoAte: string;
  memoria: string[];
  avisos: string[];
}

const DIA = 86_400_000;
const ts = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const maisDias = (iso: string, n: number) => new Date(ts(iso) + n * DIA).toISOString().slice(0, 10);
const centavos = (v: number) => Math.round(v * 100) / 100;
const dinheiro = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (iso: string) => iso.split('-').reverse().join('/');

/** Anos completos entre as duas datas. */
export function anosCompletos(de: string, ate: string): number {
  const [a1, m1, d1] = de.split('-').map(Number) as [number, number, number];
  const [a2, m2, d2] = ate.split('-').map(Number) as [number, number, number];
  let anos = a2 - a1;
  if (m2 < m1 || (m2 === m1 && d2 < d1)) anos -= 1;
  return Math.max(0, anos);
}

/** Aviso prévio: 30 dias mais 3 por ano completo, limitado a 90 (Lei 12.506/2011). */
export function diasAviso(admissao: string, saida: string): number {
  return Math.min(90, 30 + anosCompletos(admissao, saida) * 3);
}

/**
 * Avos de 13º e de férias: um avo por mês com 15 dias ou mais de trabalho, contados do início do
 * período aquisitivo até a data (com a projeção do aviso indenizado, quando houver).
 */
export function avos(de: string, ate: string): number {
  if (ate < de) return 0;
  let n = 0;
  const [a0, m0] = [Number(de.slice(0, 4)), Number(de.slice(5, 7))];
  const [a1, m1] = [Number(ate.slice(0, 4)), Number(ate.slice(5, 7))];
  for (let a = a0, m = m0; a < a1 || (a === a1 && m <= m1); m === 12 ? (a++, m = 1) : m++) {
    const primeiro = a === a0 && m === m0;
    const ultimo = a === a1 && m === m1;
    const diasNoMes = new Date(Date.UTC(a, m, 0)).getUTCDate();
    const inicio = primeiro ? Number(de.slice(8, 10)) : 1;
    const fim = ultimo ? Number(ate.slice(8, 10)) : diasNoMes;
    if (fim - inicio + 1 >= 15) n++;
  }
  return Math.min(12, n);
}

/** O começo do período aquisitivo de férias em curso: o último aniversário do contrato. */
export function inicioAquisitivo(admissao: string, data: string): string {
  const anos = anosCompletos(admissao, data);
  const a = Number(admissao.slice(0, 4)) + anos;
  return `${a}${admissao.slice(4)}`;
}

export function calcularRescisao(p: ParametrosRescisao): ResultadoRescisao {
  const avisos: string[] = [];
  const memoria: string[] = [];
  const salario = p.salarioMensal + (p.mediaVariaveis ?? 0);
  if (p.mediaVariaveis) memoria.push(`Base de cálculo: salário de ${dinheiro(p.salarioMensal)} mais a média de variáveis de ${dinheiro(p.mediaVariaveis)} (Súmula 347 do TST) = ${dinheiro(salario)}.`);
  const dia = salario / 30;
  const verbas: Verba[] = [];
  const add = (descricao: string, base: string, valor: number, fgts: boolean) => {
    if (valor > 0.004) verbas.push({ descricao, base, valor: centavos(valor), fgts });
  };

  // Quem recebe o quê, por motivo.
  const semJusta = p.motivo === 'sem_justa_causa' || p.motivo === 'rescisao_indireta';
  const acordo = p.motivo === 'acordo_484a';
  const temAvisoIndenizado = (semJusta || acordo) && !p.avisoCumprido;
  const temProporcionais = p.motivo !== 'justa_causa';
  const temMulta = semJusta || acordo;

  const avisoDias = temAvisoIndenizado ? (acordo ? Math.ceil(diasAviso(p.admissao, p.saida) / 2) : diasAviso(p.admissao, p.saida)) : 0;
  // O aviso indenizado projeta o contrato: os avos contam até o fim da projeção.
  const projecaoAte = avisoDias ? maisDias(p.saida, avisoDias) : p.saida;

  // 1. Saldo de salário: os dias trabalhados no mês da saída, nunca mais que o salário do mês.
  // (A divisão é sempre por 30, então um mês de 31 dias daria mais que o salário sem o limite.)
  const diasTrabalhados = Number(p.saida.slice(8, 10));
  add('Saldo de salário', `${diasTrabalhados} dia(s) × ${dinheiro(centavos(dia))}${diasTrabalhados > 30 ? ' (limitado ao salário do mês)' : ''}`,
    Math.min(salario, dia * diasTrabalhados), true);

  // 2. Aviso prévio indenizado.
  if (avisoDias) add('Aviso prévio indenizado', `${avisoDias} dia(s) × ${dinheiro(centavos(dia))}${acordo ? ' (metade, CLT art. 484-A)' : ''}`, dia * avisoDias, true);

  // 3. 13º proporcional (e o do ano anterior, se não foi pago).
  if (temProporcionais) {
    const a13 = avos(`${projecaoAte.slice(0, 4)}-01-01` > p.admissao ? `${projecaoAte.slice(0, 4)}-01-01` : p.admissao, projecaoAte);
    add('13º salário proporcional', `${a13}/12 de ${dinheiro(centavos(salario))}`, (salario * a13) / 12, true);
  }

  // 4. Férias vencidas e proporcionais, com o terço.
  const vencidas = p.feriasVencidasDias ?? 0;
  if (vencidas > 0) {
    const valor = dia * vencidas;
    add('Férias vencidas', `${vencidas} dia(s) × ${dinheiro(centavos(dia))}`, valor, false);
    add('Terço constitucional sobre as férias vencidas', '1/3', valor / 3, false);
  }
  if (temProporcionais) {
    const aq = inicioAquisitivo(p.admissao, projecaoAte);
    const af = avos(aq, projecaoAte);
    const valor = (salario * af) / 12;
    add('Férias proporcionais', `${af}/12 de ${dinheiro(centavos(salario))} (aquisitivo desde ${br(aq)})`, valor, false);
    add('Terço constitucional sobre as férias proporcionais', '1/3', valor / 3, false);
  }

  const bruto = centavos(verbas.reduce((s, v) => s + v.valor, 0));
  // 5. FGTS: 8% sobre as verbas de natureza salarial.
  const baseFgts = verbas.filter((v) => v.fgts).reduce((s, v) => s + v.valor, 0);
  const fgtsSobreVerbas = centavos(baseFgts * 0.08);
  // 6. Multa: 40% sem justa causa, 20% no acordo do art. 484-A.
  const saldo = (p.saldoFgts ?? 0) + fgtsSobreVerbas;
  const percentualMulta = temMulta ? (acordo ? 20 : 40) : 0;
  const multaFgts = centavos(saldo * (percentualMulta / 100));
  if (temMulta && !p.saldoFgts) avisos.push('Sem o saldo do FGTS informado, a multa saiu só sobre o FGTS desta rescisão: peça o extrato para a conta fechar.');
  if (p.motivo === 'justa_causa') avisos.push('Justa causa: só saldo de salário e férias vencidas. Se a justa causa cair, recalcule como dispensa sem justa causa.');
  if (p.motivo === 'rescisao_indireta') avisos.push('Rescisão indireta (CLT, art. 483): a conta é a da dispensa sem justa causa, mas depende do reconhecimento em juízo.');

  memoria.push(
    `Contrato de ${br(p.admissao)} a ${br(p.saida)} (${anosCompletos(p.admissao, p.saida)} ano(s) completo(s)).`,
    avisoDias ? `Aviso prévio indenizado de ${avisoDias} dia(s), projetando o contrato até ${br(projecaoAte)} (CLT, art. 487, § 1º).` : 'Sem aviso prévio indenizado.',
    `FGTS de 8% sobre ${dinheiro(centavos(baseFgts))} de verbas salariais = ${dinheiro(fgtsSobreVerbas)}.`,
    percentualMulta ? `Multa de ${percentualMulta}% sobre o saldo de ${dinheiro(centavos(saldo))} = ${dinheiro(multaFgts)}.` : 'Sem multa do FGTS neste motivo.',
  );
  return { verbas, bruto, fgtsSobreVerbas, multaFgts, total: centavos(bruto + fgtsSobreVerbas + multaFgts), avisoDias, projecaoAte, memoria, avisos };
}

// --- Horas extras (363) -------------------------------------------------------------------------

export interface MesHoras {
  mes: string;                      // AAAA-MM
  horas: number;                    // horas extras no mês
  adicional: number;                // % (50, 100...)
  diasUteis?: number;               // para o DSR; padrão 25
  domingosFeriados?: number;        // padrão 5
}

export interface ParametrosHoras {
  salarioMensal: number;
  divisor: number;                  // 220 (44h semanais), 200, 180...
  meses: MesHoras[];
  reflexos: boolean;                // 13º, férias + 1/3 e FGTS + multa
  multaFgts: number;                // 0, 20 ou 40
}

export interface ResultadoHoras {
  linhas: { mes: string; horas: number; adicional: number; valorHoras: number; dsr: number; total: number }[];
  horasExtras: number;
  dsr: number;
  decimoTerceiro: number;
  ferias: number;
  fgts: number;
  multa: number;
  total: number;
  memoria: string[];
}

export function calcularHorasExtras(p: ParametrosHoras): ResultadoHoras {
  const valorHora = p.salarioMensal / p.divisor;
  const linhas = p.meses.map((m) => {
    const valorHoras = m.horas * valorHora * (1 + m.adicional / 100);
    const uteis = m.diasUteis ?? 25;
    const descanso = m.domingosFeriados ?? 5;
    // Súmula 172 do TST: o reflexo no DSR é a extra do mês rateada pelos dias úteis.
    const dsr = (valorHoras / uteis) * descanso;
    return { mes: m.mes, horas: m.horas, adicional: m.adicional, valorHoras: centavos(valorHoras), dsr: centavos(dsr), total: centavos(valorHoras + dsr) };
  });
  const horasExtras = centavos(linhas.reduce((s, l) => s + l.valorHoras, 0));
  const dsr = centavos(linhas.reduce((s, l) => s + l.dsr, 0));
  const base = centavos(horasExtras + dsr);
  const decimoTerceiro = p.reflexos ? centavos(base / 12) : 0;
  const ferias = p.reflexos ? centavos((base / 12) * (4 / 3)) : 0;
  const fgts = p.reflexos ? centavos((base + decimoTerceiro + ferias) * 0.08) : 0;
  const multa = p.reflexos ? centavos(fgts * (p.multaFgts / 100)) : 0;
  const memoria = [
    `Valor da hora: ${dinheiro(p.salarioMensal)} ÷ ${p.divisor} = ${dinheiro(centavos(valorHora))}.`,
    `Horas extras: hora × (1 + adicional), mês a mês, somando ${dinheiro(horasExtras)}.`,
    `DSR: a extra do mês dividida pelos dias úteis e multiplicada pelos domingos e feriados (Súmula 172 do TST) = ${dinheiro(dsr)}.`,
    p.reflexos
      ? `Reflexos sobre ${dinheiro(base)}: 13º (1/12), férias com o terço (1/12 × 4/3), FGTS de 8% e multa de ${p.multaFgts}%.`
      : 'Sem reflexos em 13º, férias e FGTS.',
  ];
  return { linhas, horasExtras, dsr, decimoTerceiro, ferias, fgts, multa, total: centavos(base + decimoTerceiro + ferias + fgts + multa), memoria };
}

// --- Adicionais (363) ---------------------------------------------------------------------------

export interface ParametrosAdicional {
  tipo: 'noturno' | 'insalubridade' | 'periculosidade';
  salarioMensal: number;
  meses: number;
  grau?: 'minimo' | 'medio' | 'maximo';   // insalubridade: 10%, 20% ou 40%
  horasNoturnas?: number;                  // por mês
  divisor?: number;
  salarioMinimo?: number | null;           // base da insalubridade
}

export interface ResultadoAdicional { porMes: number; total: number; memoria: string[]; avisos: string[] }

export function calcularAdicional(p: ParametrosAdicional): ResultadoAdicional {
  const avisos: string[] = [];
  const memoria: string[] = [];
  let porMes = 0;
  if (p.tipo === 'periculosidade') {
    porMes = p.salarioMensal * 0.3;
    memoria.push(`Periculosidade: 30% do salário base (CLT, art. 193, § 1º) = ${dinheiro(centavos(porMes))} por mês.`);
  } else if (p.tipo === 'insalubridade') {
    const pc = p.grau === 'maximo' ? 40 : p.grau === 'medio' ? 20 : 10;
    const base = p.salarioMinimo ?? 0;
    porMes = base * (pc / 100);
    if (!p.salarioMinimo) avisos.push('Sem o salário mínimo do ano cadastrado, a insalubridade saiu zerada: cadastre o piso do ano em Áreas → Previdenciário.');
    memoria.push(`Insalubridade em grau ${p.grau ?? 'minimo'}: ${pc}% do salário mínimo de ${dinheiro(base)} (CLT, art. 192) = ${dinheiro(centavos(porMes))} por mês.`);
    memoria.push('A base é o salário mínimo porque é o que a CLT diz; há tese pela base no salário contratual (Súmula Vinculante 4 do STF trata do tema) — a escolha é de quem assina.');
  } else {
    const divisor = p.divisor ?? 220;
    const horas = p.horasNoturnas ?? 0;
    const valorHora = p.salarioMensal / divisor;
    // Hora noturna reduzida: 52min30s valem uma hora, ou seja, 7 horas trabalhadas = 8 pagas.
    const comReducao = horas * (60 / 52.5);
    porMes = comReducao * valorHora * 0.2;
    memoria.push(`Adicional noturno: ${horas} hora(s) por mês viram ${comReducao.toFixed(2).replace('.', ',')} com a hora reduzida de 52min30s (CLT, art. 73, § 1º), a 20% de ${dinheiro(centavos(valorHora))} = ${dinheiro(centavos(porMes))} por mês.`);
  }
  return { porMes: centavos(porMes), total: centavos(porMes * p.meses), memoria, avisos };
}
