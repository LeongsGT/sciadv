// Contas do financeiro da terceira rodada, sem banco (backlog 252, 257, 259 e 260): impostos pelo
// regime, risco de inadimplência, distribuição de lucros e leitura da fatura do cartão.
// Testado em financeiro3.test.ts.

const centavos = (v: number) => Math.round(v * 100);
const reais = (c: number) => c / 100;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dataUtc = (a: number, m: number, d: number) => new Date(Date.UTC(a, m - 1, d));
const fimDeSemana = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;

/** Sábado ou domingo: antecipa (para o dia útil anterior) ou prorroga (para o seguinte). Feriados não entram. */
export function ajustarDiaUtil(data: string, sentido: 'antecipa' | 'prorroga'): string {
  const d = new Date(`${data}T00:00:00Z`);
  while (fimDeSemana(d)) d.setUTCDate(d.getUTCDate() + (sentido === 'antecipa' ? -1 : 1));
  return iso(d);
}

const diaDoMes = (ano: number, mes: number, dia: number) => {
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return iso(dataUtc(ano, mes, Math.min(dia, ultimo)));
};
const mesSeguinte = (ano: number, mes: number): [number, number] => (mes === 12 ? [ano + 1, 1] : [ano, mes + 1]);

// --- 252: impostos ---------------------------------------------------------------------------

export interface ConfigImpostos {
  regime: 'simples' | 'presumido';
  /** Simples Nacional: alíquota efetiva do DAS, em %. */
  aliquotaSimples?: number | null;
  /** ISS fora do Simples: em % da receita, ou valor fixo por mês (sociedade de profissionais). */
  issAliquota?: number | null;
  issFixoMensal?: number | null;
  issDia?: number | null;
}
export interface Tributo { tributo: string; nome: string; base: number; valor: number; vencimento: string; observacao?: string }

// Lucro presumido para serviços (advocacia): presunção de 32% para IRPJ e CSLL.
const PRESUNCAO = 0.32;
const ADICIONAL_LIMITE_TRIMESTRE = 60_000;

/**
 * Tributos de uma competência (receita recebida no mês, regime de caixa). `receitaTrimestre` é a
 * receita dos três meses do trimestre, usada só no último mês dele (IRPJ e CSLL são trimestrais).
 * As datas são de referência: sábado e domingo ajustados, feriados não. Confira com o contador.
 */
export function impostosDoMes(cfg: ConfigImpostos, competencia: string, receita: number, receitaTrimestre: number | null): Tributo[] {
  const [ano, mes] = competencia.split('-').map(Number) as [number, number];
  const [aS, mS] = mesSeguinte(ano, mes);
  const base = reais(centavos(receita));
  const pct = (v: number, p: number) => reais(Math.round(centavos(v) * p));
  if (cfg.regime === 'simples') {
    const aliq = Number(cfg.aliquotaSimples ?? 0);
    if (!(aliq > 0)) return [];
    return [{ tributo: 'das', nome: 'DAS (Simples Nacional)', base, valor: pct(base, aliq / 100), vencimento: ajustarDiaUtil(diaDoMes(aS, mS, 20), 'prorroga') }];
  }
  const saida: Tributo[] = [
    { tributo: 'pis', nome: 'PIS (0,65%)', base, valor: pct(base, 0.0065), vencimento: ajustarDiaUtil(diaDoMes(aS, mS, 25), 'antecipa') },
    { tributo: 'cofins', nome: 'COFINS (3%)', base, valor: pct(base, 0.03), vencimento: ajustarDiaUtil(diaDoMes(aS, mS, 25), 'antecipa') },
  ];
  const issDia = Number(cfg.issDia ?? 10);
  if (cfg.issFixoMensal && cfg.issFixoMensal > 0) {
    saida.push({ tributo: 'iss', nome: 'ISS (valor fixo)', base, valor: reais(centavos(cfg.issFixoMensal)), vencimento: ajustarDiaUtil(diaDoMes(aS, mS, issDia), 'prorroga') });
  } else if (cfg.issAliquota && cfg.issAliquota > 0) {
    saida.push({ tributo: 'iss', nome: `ISS (${String(cfg.issAliquota).replace('.', ',')}%)`, base, valor: pct(base, cfg.issAliquota / 100), vencimento: ajustarDiaUtil(diaDoMes(aS, mS, issDia), 'prorroga') });
  }
  if (mes % 3 === 0 && receitaTrimestre !== null) {
    const lucro = reais(Math.round(centavos(receitaTrimestre) * PRESUNCAO));
    const adicional = Math.max(0, lucro - ADICIONAL_LIMITE_TRIMESTRE);
    // Último dia útil do mês seguinte ao fim do trimestre.
    const vence = ajustarDiaUtil(diaDoMes(aS, mS, 31), 'antecipa');
    saida.push({ tributo: 'irpj', nome: 'IRPJ do trimestre', base: reais(centavos(receitaTrimestre)), valor: reais(Math.round(centavos(lucro) * 0.15) + Math.round(centavos(adicional) * 0.10)), vencimento: vence,
      observacao: adicional > 0 ? `inclui o adicional de 10% sobre ${adicional.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : undefined });
    saida.push({ tributo: 'csll', nome: 'CSLL do trimestre', base: reais(centavos(receitaTrimestre)), valor: reais(Math.round(centavos(lucro) * 0.09)), vencimento: vence });
  }
  return saida;
}

// --- 257: risco de inadimplência ---------------------------------------------------------------

export interface HistoricoCobranca { vencimento: string; pago_em: string | null; valor: number }
export interface Risco { nivel: 'baixo' | 'medio' | 'alto' | 'sem_historico'; pontos: number; pagos: number; pagosComAtraso: number; atrasoMedio: number; vencidos: number; valorVencido: number; motivo: string }

/**
 * Pela história de pagamentos do cliente: pagamentos com atraso (mais de 5 dias), atraso médio e
 * o que está vencido agora. Só receitas, só as que já venceram.
 */
export function riscoInadimplencia(historico: HistoricoCobranca[], hoje: string): Risco {
  const vencidas = historico.filter((h) => h.vencimento < hoje || h.pago_em);
  const pagos = vencidas.filter((h) => h.pago_em);
  const atrasos = pagos.map((h) => Math.max(0, Math.round((Date.parse(h.pago_em!) - Date.parse(h.vencimento)) / 86_400_000)));
  const pagosComAtraso = atrasos.filter((a) => a > 5).length;
  const atrasoMedio = atrasos.length ? Math.round(atrasos.reduce((s, a) => s + a, 0) / atrasos.length) : 0;
  const abertos = vencidas.filter((h) => !h.pago_em);
  const valorVencido = reais(abertos.reduce((s, h) => s + centavos(h.valor), 0));
  const maiorAtrasoAberto = abertos.reduce((m, h) => Math.max(m, Math.round((Date.parse(hoje) - Date.parse(h.vencimento)) / 86_400_000)), 0);
  if (!vencidas.length) return { nivel: 'sem_historico', pontos: 0, pagos: 0, pagosComAtraso: 0, atrasoMedio: 0, vencidos: 0, valorVencido: 0, motivo: 'Ainda sem cobranças vencidas.' };
  let pontos = 0;
  pontos += Math.round((pagosComAtraso / Math.max(1, vencidas.length)) * 40);
  pontos += Math.min(25, atrasoMedio);
  pontos += abertos.length ? 15 + Math.min(20, Math.floor(maiorAtrasoAberto / 15) * 5) : 0;
  pontos = Math.min(100, pontos);
  const nivel = pontos >= 50 ? 'alto' : pontos >= 25 ? 'medio' : 'baixo';
  const motivos = [
    abertos.length ? `${abertos.length} vencida(s) em aberto, a mais antiga há ${maiorAtrasoAberto} dia(s)` : null,
    pagosComAtraso ? `${pagosComAtraso} de ${pagos.length} paga(s) com atraso` : null,
    atrasoMedio > 0 ? `atraso médio de ${atrasoMedio} dia(s)` : null,
  ].filter(Boolean);
  return { nivel, pontos, pagos: pagos.length, pagosComAtraso, atrasoMedio, vencidos: abertos.length, valorVencido, motivo: motivos.length ? motivos.join('; ') : 'Paga em dia.' };
}

// --- 259: distribuição de lucros ---------------------------------------------------------------

export interface Quota { usuarioId: string; nome: string; percentual: number }
export interface Distribuicao { resultado: number; reserva: number; distribuido: number; itens: (Quota & { valor: number })[] }

/** Resultado do período menos a reserva, dividido pelas quotas (somam 100%); o centavo que sobra vai ao primeiro. */
export function distribuirLucros(receitas: number, despesas: number, reservaPercentual: number, quotas: Quota[]): Distribuicao {
  const soma = quotas.reduce((s, q) => s + Math.round(q.percentual * 100), 0);
  if (!quotas.length || soma !== 10_000) throw new Error('As quotas dos sócios precisam somar 100%.');
  if (!(reservaPercentual >= 0 && reservaPercentual <= 100)) throw new Error('A reserva vai de 0% a 100%.');
  const resultado = centavos(receitas) - centavos(despesas);
  if (resultado <= 0) return { resultado: reais(resultado), reserva: 0, distribuido: 0, itens: quotas.map((q) => ({ ...q, valor: 0 })) };
  const reserva = Math.round(resultado * reservaPercentual / 100);
  const aDistribuir = resultado - reserva;
  const valores = quotas.map((q) => Math.floor(aDistribuir * Math.round(q.percentual * 100) / 10_000));
  valores[0]! += aDistribuir - valores.reduce((s, v) => s + v, 0);
  return { resultado: reais(resultado), reserva: reais(reserva), distribuido: reais(aDistribuir), itens: quotas.map((q, i) => ({ ...q, valor: reais(valores[i]!) })) };
}

// --- 260: fatura do cartão em planilha (CSV) ---------------------------------------------------

export interface ItemFatura { chave: string; data: string; descricao: string; valor: number; parcela: string | null }

const numeroBr = (t: string) => {
  const s = t.replace(/[R$\s]/g, '');
  const n = Number(/,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const dataBr = (t: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t.trim()) ?? null;
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(t.trim()) ? t.trim() : null;
};

/**
 * Lê a fatura exportada pelo banco em CSV (data; descrição; valor), com ou sem cabeçalho, separada
 * por ";" ou ",". Compras ficam positivas; pagamentos e estornos (valor negativo), negativos.
 * Parcelas ("2/10" na descrição) ficam anotadas.
 */
export function lerFaturaCsv(texto: string): ItemFatura[] {
  const linhas = texto.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const sep = (linhas[0] ?? '').split(';').length >= 3 ? ';' : ',';
  const itens: ItemFatura[] = [];
  const vistos = new Map<string, number>();
  for (const l of linhas) {
    const cols = l.split(sep).map((c) => c.replace(/^"|"$/g, '').trim());
    if (cols.length < 3) continue;
    const data = dataBr(cols[0]!);
    const valor = numeroBr(cols[cols.length - 1]!);
    if (!data || valor === null || valor === 0) continue;
    const descricao = cols.slice(1, -1).join(' ').replace(/\s+/g, ' ').slice(0, 300);
    const parcela = /\b(\d{1,2}\/\d{1,2})\b/.exec(descricao)?.[1] ?? null;
    const base = `${data}|${valor}|${descricao}`.slice(0, 250);
    const n = (vistos.get(base) ?? 0) + 1;
    vistos.set(base, n);
    itens.push({ chave: n > 1 ? `${base}#${n}` : base, data, descricao, valor, parcela });
  }
  return itens;
}

/** Mês da fatura em que a compra cai: depois do fechamento (dias antes do vencimento), vai para a seguinte. */
export function mesDaFatura(dataCompra: string, diaVencimento: number, diasFechamento = 7): string {
  const [a, m, d] = dataCompra.split('-').map(Number) as [number, number, number];
  // Fechamento da fatura que vence neste mês e no seguinte.
  const vencimentoNoMes = (ano: number, mes: number) => dataUtc(ano, mes, Math.min(diaVencimento, new Date(Date.UTC(ano, mes, 0)).getUTCDate()));
  for (const [ano, mes] of [[a, m], mesSeguinte(a, m), mesSeguinte(...mesSeguinte(a, m))] as [number, number][]) {
    const fecha = vencimentoNoMes(ano, mes);
    fecha.setUTCDate(fecha.getUTCDate() - diasFechamento);
    if (iso(dataUtc(a, m, d)) < iso(fecha)) return `${ano}-${String(mes).padStart(2, '0')}-01`;
  }
  const [ano, mes] = mesSeguinte(...mesSeguinte(a, m));
  return `${ano}-${String(mes).padStart(2, '0')}-01`;
}
