// Contas do financeiro sem banco (backlog 171, 172, 176 e 178): sugestão de conciliação, DRE,
// fluxo de caixa projetado, rateio por centro de custo e exportação para o contador.
// Testado em financeiro2.test.ts.

import { txidDoLancamento } from './pix.js';

const sem = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
const dias = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const centavos = (v: number) => Math.round(v * 100);
const reais = (c: number) => c / 100;

// --- 171: conciliação -------------------------------------------------------------------

export interface ItemExtrato { data: string; valor: number; descricao: string }
export interface CandidatoConciliacao {
  id: string; natureza: 'receita' | 'despesa'; valor: number; vencimento: string; pago_em: string | null; valor_pago: number | null;
  descricao: string; pessoa: string | null;
}
export interface Sugestao { id: string; pontos: number; motivo: string; jaBaixado: boolean }

/**
 * Pontua os lançamentos que podem ser o item do extrato. Valor exato é obrigatório (entrada casa
 * com receita, saída com despesa); a data perto do vencimento (ou do pagamento já registrado) e o
 * nome do cliente na descrição do banco somam pontos.
 */
export function sugerirConciliacao(item: ItemExtrato, candidatos: CandidatoConciliacao[]): Sugestao[] {
  const natureza = item.valor > 0 ? 'receita' : 'despesa';
  const alvo = centavos(Math.abs(item.valor));
  const texto = ` ${sem(item.descricao)} `;
  const saida: Sugestao[] = [];
  const colado = texto.replace(/ /g, '');
  for (const c of candidatos) {
    if (c.natureza !== natureza) continue;
    const jaBaixado = c.pago_em !== null;
    if (centavos(jaBaixado ? c.valor_pago ?? c.valor : c.valor) !== alvo) continue;
    // O identificador do PIX da cobrança no extrato (backlog 255) vale mais que a data.
    const comTxid = colado.includes(txidDoLancamento(c.id).toLowerCase());
    const distancia = Math.abs(dias(item.data, jaBaixado ? c.pago_em! : c.vencimento));
    if (distancia > (jaBaixado ? 5 : comTxid ? 120 : 45)) continue;
    let pontos = 50 + Math.max(0, 30 - distancia * (jaBaixado ? 6 : 1));
    const motivos = ['mesmo valor'];
    if (comTxid) {
      pontos += 40;
      motivos.push('identificador do PIX da cobrança');
    }
    if (distancia <= 3) motivos.push(jaBaixado ? 'baixado na mesma data' : 'perto do vencimento');
    const nomes = sem(c.pessoa ?? '').split(' ').filter((p) => p.length > 3);
    const comuns = nomes.filter((p) => texto.includes(` ${p} `)).length;
    if (comuns) {
      pontos += Math.min(20, comuns * 10);
      motivos.push('nome do cliente no extrato');
    }
    saida.push({ id: c.id, pontos, motivo: motivos.join(', '), jaBaixado });
  }
  return saida.sort((a, b) => b.pontos - a.pontos).slice(0, 5);
}

/** Casamento automático só quando não há dúvida: um único candidato já baixado, com data e valor iguais. */
export function conciliacaoAutomatica(sugestoes: Sugestao[]): string | null {
  const baixados = sugestoes.filter((s) => s.jaBaixado && s.pontos >= 74);
  return baixados.length === 1 && sugestoes.filter((s) => s.pontos >= 74).length === 1 ? baixados[0]!.id : null;
}

// --- 172: DRE e fluxo projetado -----------------------------------------------------------

export interface LancamentoResumo { natureza: 'receita' | 'despesa'; categoria: string; valor: number; mes: string }

/** DRE simples pelo regime de caixa: receitas e despesas pagas, por mês e por categoria. */
export function montarDre(pagos: LancamentoResumo[], meses: string[]) {
  const linhas = new Map<string, { natureza: string; categoria: string; porMes: number[]; total: number }>();
  for (const l of pagos) {
    const i = meses.indexOf(l.mes);
    if (i < 0) continue;
    const k = `${l.natureza}:${l.categoria}`;
    const linha = linhas.get(k) ?? { natureza: l.natureza, categoria: l.categoria, porMes: meses.map(() => 0), total: 0 };
    linha.porMes[i] = reais(centavos(linha.porMes[i]!) + centavos(l.valor));
    linha.total = reais(centavos(linha.total) + centavos(l.valor));
    linhas.set(k, linha);
  }
  const soma = (nat: string) => meses.map((_, i) => reais([...linhas.values()].filter((l) => l.natureza === nat).reduce((s, l) => s + centavos(l.porMes[i]!), 0)));
  const receitas = soma('receita');
  const despesas = soma('despesa');
  const ordenar = (nat: string) => [...linhas.values()].filter((l) => l.natureza === nat).sort((a, b) => b.total - a.total);
  return {
    meses,
    receitas: ordenar('receita'), despesas: ordenar('despesa'),
    totalReceitas: receitas, totalDespesas: despesas,
    resultado: meses.map((_, i) => reais(centavos(receitas[i]!) - centavos(despesas[i]!))),
  };
}

/** Os N meses a partir de "AAAA-MM". */
export function mesesAPartir(inicio: string, n: number): string[] {
  const [a, m] = inicio.split('-').map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(a, m - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

export interface EntradaProjecao {
  abertos: { natureza: 'receita' | 'despesa'; valor: number; mes: string; vencido: boolean }[];
  /** Contratos mensais ativos: o valor entra nos meses que ainda não têm parcela lançada. */
  mensais: { valor: number; mesesLancados: string[]; ate?: string | null }[];
  /** Êxito e sucumbência previstos, já ponderados pela chance de êxito. */
  previstos: { valor: number; chance: number | null; mes: string | null }[];
  /** Despesas fixas pagas nos últimos 3 meses (média por mês). */
  fixasUltimos3Meses: number;
  saldoInicial: number;
}

/**
 * Fluxo de caixa dos próximos 12 meses: o que está lançado (vencidos entram no primeiro mês), as
 * mensalidades dos contratos ainda não lançadas, os êxitos previstos (ponderados pela chance) e a
 * média das despesas fixas quando o mês ainda não tem despesas lançadas.
 */
export function projetarFluxo(meses: string[], e: EntradaProjecao) {
  const linha = () => meses.map(() => 0);
  const entradas = linha(), mensalidades = linha(), exito = linha(), saidas = linha(), fixas = linha();
  for (const l of e.abertos) {
    const i = l.vencido || l.mes < meses[0]! ? 0 : meses.indexOf(l.mes);
    if (i < 0) continue;
    (l.natureza === 'receita' ? entradas : saidas)[i]! += centavos(l.valor);
  }
  for (const c of e.mensais) {
    meses.forEach((m, i) => {
      if (!c.mesesLancados.includes(m) && (!c.ate || m <= c.ate)) mensalidades[i]! += centavos(c.valor);
    });
  }
  for (const p of e.previstos) {
    if (!p.mes) continue;
    const i = p.mes < meses[0]! ? 0 : meses.indexOf(p.mes);
    if (i >= 0) exito[i]! += Math.round(centavos(p.valor) * (p.chance ?? 50) / 100);
  }
  meses.forEach((_, i) => { if (saidas[i] === 0) fixas[i] = centavos(e.fixasUltimos3Meses); });
  let saldo = centavos(e.saldoInicial);
  const saldos = meses.map((_, i) => {
    saldo += entradas[i]! + mensalidades[i]! + exito[i]! - saidas[i]! - fixas[i]!;
    return reais(saldo);
  });
  const r = (xs: number[]) => xs.map(reais);
  return { meses, entradas: r(entradas), mensalidades: r(mensalidades), exito: r(exito), saidas: r(saidas), fixasEstimadas: r(fixas), saldo: saldos };
}

// --- 176: rateio por centro de custo --------------------------------------------------------

/** O rateio de um lançamento soma 100% (com tolerância de centavos de percentual). */
export function validarRateio(partes: { centroId: string; percentual: number }[]): string | null {
  if (!partes.length) return null;
  if (new Set(partes.map((p) => p.centroId)).size !== partes.length) return 'Um centro de custo aparece duas vezes.';
  if (partes.some((p) => !(p.percentual > 0) || p.percentual > 100)) return 'Cada parte precisa ter entre 0,01% e 100%.';
  const total = Math.round(partes.reduce((s, p) => s + p.percentual * 100, 0));
  return total === 10_000 ? null : `O rateio soma ${(total / 100).toLocaleString('pt-BR')}%: precisa somar 100%.`;
}

/** Divide o valor pelos percentuais; os centavos que sobram vão para a maior parte. */
export function ratear(valor: number, partes: { centroId: string; percentual: number }[]): Map<string, number> {
  const total = centavos(valor);
  const fatias = partes.map((p) => ({ id: p.centroId, c: Math.floor(total * p.percentual / 100), p: p.percentual }));
  const sobra = total - fatias.reduce((s, f) => s + f.c, 0);
  if (fatias.length) fatias.sort((a, b) => b.p - a.p)[0]!.c += sobra;
  return new Map(fatias.map((f) => [f.id, reais(f.c)]));
}

// --- 178: exportação para o contador --------------------------------------------------------

/** Plano de contas padrão (o escritório troca pelos códigos do seu contador). */
export const PLANO_PADRAO: Record<string, string> = {
  caixa: '1.1.1.02', clientes: '1.1.2.01',
  honorarios: '3.1.1.01', exito: '3.1.1.02', sucumbencia: '3.1.1.03', reembolso: '1.1.2.02',
  custas: '1.1.2.02', pericia: '1.1.2.02', deslocamento: '4.1.2.05', copias: '4.1.2.06',
  aluguel: '4.1.2.01', salarios: '4.1.1.01', impostos: '4.1.3.01', sistemas: '4.1.2.03', repasse: '4.1.1.05',
  tarifas: '4.1.4.01', outros: '4.1.9.99',
};

export interface LancamentoContabil {
  pago_em: string; natureza: 'receita' | 'despesa'; categoria: string; valor_pago: number; descricao: string;
  pessoa: string | null; documento: string | null; id: string;
}

const campoCsv = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * Lançamentos pagos no formato de importação mais comum dos sistemas contábeis: data; conta de
 * débito; conta de crédito; valor; histórico; documento. Receita: débito no caixa, crédito na
 * conta da categoria; despesa: o contrário. Separado por ponto e vírgula, com BOM (abre no Excel).
 */
export function csvContabil(lancamentos: LancamentoContabil[], plano: Record<string, string>): string {
  const conta = (k: string) => plano[k] ?? PLANO_PADRAO[k] ?? PLANO_PADRAO.outros!;
  const linhas = ['Data;Debito;Credito;Valor;Historico;Documento;Participante;CPF/CNPJ'];
  for (const l of [...lancamentos].sort((a, b) => a.pago_em.localeCompare(b.pago_em))) {
    const [deb, cre] = l.natureza === 'receita' ? [conta('caixa'), conta(l.categoria)] : [conta(l.categoria), conta('caixa')];
    const data = `${l.pago_em.slice(8, 10)}/${l.pago_em.slice(5, 7)}/${l.pago_em.slice(0, 4)}`;
    linhas.push([data, deb, cre, l.valor_pago.toFixed(2).replace('.', ','), campoCsv(l.descricao), l.id.slice(0, 8),
      campoCsv(l.pessoa ?? ''), l.documento ?? ''].join(';'));
  }
  return `﻿${linhas.join('\r\n')}\r\n`;
}
