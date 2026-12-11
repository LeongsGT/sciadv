import { dataDatajud, type ProcessoDatajud } from '../andamentos/datajud.js';

// Jurimetria e inteligência de dados (backlog 435 a 439 e 446).
// Módulo puro (sem NestJS e sem banco): estatísticas descritivas, intervalo de confiança de Wilson
// para chance de êxito, valor esperado contra custo de produção, análise de perda por caso e o
// painel do sócio com os seis números que importam.
//
// Regra de ouro do produto: nunca devolver estimativa solta sem base. Abaixo de AMOSTRA_MINIMA
// casos, o sistema diz explicitamente que não há base suficiente em vez de inventar número.

export const AMOSTRA_MINIMA = 5;

const CODIGOS_SENTENCA = new Set([193, 219, 220, 221, 466]);
const TEXTO_SENTENCA = /(sentenc|julgad[oa]s? (parcialmente )?(im)?procedente|julgo (parcialmente )?(im)?procedente|^procedencia|^improcedencia|homologad[oa] a? ?(transacao|acordo))/i;

const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function mediana(valores: number[]): number | null {
  if (!valores.length) return null;
  const ord = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ord.length / 2);
  return ord.length % 2 === 1 ? ord[meio]! : (ord[meio - 1]! + ord[meio]!) / 2;
}

export function percentil(valores: number[], p: number): number | null {
  if (!valores.length) return null;
  const ord = [...valores].sort((a, b) => a - b);
  const idx = (ord.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return ord[lo]!;
  return ord[lo]! + (ord[hi]! - ord[lo]!) * (idx - lo);
}

export function resumoDias(dias: number[], minimo = AMOSTRA_MINIMA) {
  const validos = dias.filter((d) => Number.isFinite(d) && d >= 0);
  const n = validos.length;
  if (!n) {
    return { n: 0, temBase: false, mediaDias: null, medianaDias: null, p25Dias: null, p75Dias: null, menorDias: null, maiorDias: null };
  }
  const soma = validos.reduce((a, b) => a + b, 0);
  return {
    n,
    temBase: n >= minimo,
    mediaDias: Math.round(soma / n),
    medianaDias: Math.round(mediana(validos)!),
    p25Dias: Math.round(percentil(validos, 0.25)!),
    p75Dias: Math.round(percentil(validos, 0.75)!),
    menorDias: Math.round(Math.min(...validos)),
    maiorDias: Math.round(Math.max(...validos)),
  };
}

// --- 435: Amostra externa do DataJud (CNJ) ----------------------------------------------------

export function resumirAmostraDatajud(processos: ProcessoDatajud[], minimo = AMOSTRA_MINIMA) {
  const duracoes: number[] = [];
  for (const pr of processos) {
    const inicioIso = dataDatajud(pr.dataAjuizamento);
    if (!inicioIso) continue;
    const inicioMs = Date.parse(inicioIso);
    const sentencas = (pr.movimentos ?? [])
      .filter((m) => (m.codigo !== undefined && CODIGOS_SENTENCA.has(m.codigo)) || (m.nome ? TEXTO_SENTENCA.test(semAcento(m.nome)) : false))
      .map((m) => dataDatajud(m.dataHora))
      .filter((x): x is string => !!x)
      .map((x) => Date.parse(x))
      .filter((ms) => Number.isFinite(ms) && ms >= inicioMs);
    if (!sentencas.length) continue;
    const primeira = Math.min(...sentencas);
    duracoes.push((primeira - inicioMs) / 86_400_000);
  }
  const r = resumoDias(duracoes, minimo);
  return {
    processosConsultados: processos.length,
    comSentenca: r.n,
    ...r,
    aviso: r.temBase
      ? null
      : `A amostra do DataJud trouxe ${r.n} processo(s) com sentença (mínimo de ${minimo} para estimativa confiável).`,
  };
}

// --- 436: Perfil do juízo (o que decide, tempo e pedidos frequentes antes de decidir) ---------

const PEDIDOS_ANTES_DECISAO: [string, RegExp][] = [
  ['Emenda da inicial', /emend(a|ar) (a )?(peticao )?inicial|emende a inicial/i],
  ['Especificação de provas', /especifi(que|car|cacao) (de )?provas|provas que pretende/i],
  ['Perícia técnica', /perici|perito|quesitos|laudo pericial/i],
  ['Audiência de conciliação ou instrução', /audiencia de (conciliacao|instrucao|mediacao)|designad[ao] audiencia/i],
  ['Juntada de documentos', /junt(e|ar|ada) (de )?(documentos?|comprovante|procuracao|declaracao)/i],
  ['Réplica ou impugnação', /replica|impugnacao a contestacao/i],
  ['Justiça gratuita (comprovação)', /justica gratuita|hipossuficiencia|comprovacao de renda/i],
];

export interface AndamentoJuizo {
  processoId: string;
  descricao: string;
  ehAntesSentenca: boolean;
}

/** Conta quantos processos distintos tiveram cada tipo de exigência/despacho antes da sentença. */
export function extrairPedidosFrequentes(andamentos: AndamentoJuizo[]): { pedido: string; processos: number }[] {
  const mapa = new Map<string, Set<string>>();
  for (const a of andamentos) {
    if (!a.ehAntesSentenca) continue;
    const limpo = semAcento(a.descricao);
    for (const [rotulo, re] of PEDIDOS_ANTES_DECISAO) {
      if (re.test(limpo)) {
        const set = mapa.get(rotulo) ?? new Set<string>();
        set.add(a.processoId);
        mapa.set(rotulo, set);
      }
    }
  }
  return [...mapa.entries()]
    .map(([pedido, set]) => ({ pedido, processos: set.size }))
    .sort((a, b) => b.processos - a.processos);
}

// --- 437: Chance de êxito com intervalo de confiança de Wilson (95%) --------------------------

export interface CasoEncerrado {
  area: string | null;
  classe: string | null;
  vara: string | null;
  desfecho: 'favoravel' | 'parcial' | 'desfavoravel';
}

export interface EstimativaExito {
  temBase: boolean;
  casos: number;
  nivel: 'vara_classe' | 'area_classe' | 'area' | 'carteira' | 'sem_base';
  estimativaPct: number | null;
  intervaloMinPct: number | null;
  intervaloMaxPct: number | null;
  favoraveis: number;
  parciais: number;
  desfavoraveis: number;
  aviso: string;
}

/**
 * Intervalo de confiança de Wilson (95%, z = 1,96) para proporção.
 * Muito superior ao intervalo normal simples em amostras pequenas (n = 5..30), porque nunca passa
 * de 0% ou 100% e alarga o intervalo honestamente quando há poucos casos.
 */
export function intervaloWilson95(sucessos: number, n: number): { estimativa: number; min: number; max: number } {
  const z = 1.959963984540054;
  const z2 = z * z;
  const p = sucessos / n;
  const denom = 1 + z2 / n;
  const centro = (p + z2 / (2 * n)) / denom;
  const margem = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return {
    estimativa: Math.round(p * 1000) / 10,
    min: Math.round(Math.max(0, centro - margem) * 1000) / 10,
    max: Math.round(Math.min(1, centro + margem) * 1000) / 10,
  };
}

export function estimarChanceExito(
  historico: CasoEncerrado[],
  filtro: { area?: string | null; classe?: string | null; vara?: string | null },
  minimo = AMOSTRA_MINIMA,
): EstimativaExito {
  const norm = (s?: string | null) => (s ? semAcento(s).trim() : '');
  const fArea = norm(filtro.area);
  const fClasse = norm(filtro.classe);
  const fVara = norm(filtro.vara);

  const candidatos: { nivel: EstimativaExito['nivel']; lista: CasoEncerrado[]; descricao: string }[] = [];
  if (fVara && fClasse) {
    candidatos.push({
      nivel: 'vara_classe',
      lista: historico.filter((c) => norm(c.vara) === fVara && norm(c.classe) === fClasse),
      descricao: 'na mesma vara e classe de ação',
    });
  }
  if (fArea && fClasse) {
    candidatos.push({
      nivel: 'area_classe',
      lista: historico.filter((c) => norm(c.area) === fArea && norm(c.classe) === fClasse),
      descricao: 'na mesma área e classe de ação',
    });
  }
  if (fArea) {
    candidatos.push({
      nivel: 'area',
      lista: historico.filter((c) => norm(c.area) === fArea),
      descricao: 'na mesma área do direito',
    });
  }
  candidatos.push({ nivel: 'carteira', lista: historico, descricao: 'em toda a carteira encerrada do escritório' });

  const escolhido = candidatos.find((c) => c.lista.length >= minimo);
  if (!escolhido) {
    const maior = candidatos[candidatos.length - 1]!.lista;
    const fav = maior.filter((c) => c.desfecho === 'favoravel').length;
    const parc = maior.filter((c) => c.desfecho === 'parcial').length;
    const desf = maior.filter((c) => c.desfecho === 'desfavoravel').length;
    return {
      temBase: false,
      casos: maior.length,
      nivel: 'sem_base',
      estimativaPct: null,
      intervaloMinPct: null,
      intervaloMaxPct: null,
      favoraveis: fav,
      parciais: parc,
      desfavoraveis: desf,
      aviso: `Sem base suficiente: há apenas ${maior.length} caso(s) encerrado(s) julgado(s) (mínimo de ${minimo} para estimar chance de êxito com honestidade).`,
    };
  }

  const fav = escolhido.lista.filter((c) => c.desfecho === 'favoravel').length;
  const parc = escolhido.lista.filter((c) => c.desfecho === 'parcial').length;
  const desf = escolhido.lista.filter((c) => c.desfecho === 'desfavoravel').length;
  const sucessos = fav + parc * 0.5;
  const w = intervaloWilson95(sucessos, escolhido.lista.length);
  return {
    temBase: true,
    casos: escolhido.lista.length,
    nivel: escolhido.nivel,
    estimativaPct: w.estimativa,
    intervaloMinPct: w.min,
    intervaloMaxPct: w.max,
    favoraveis: fav,
    parciais: parc,
    desfavoraveis: desf,
    aviso: `Baseado em ${escolhido.lista.length} caso(s) encerrado(s) ${escolhido.descricao} (intervalo de confiança de 95%: ${w.min}% a ${w.max}%). Parcialmente procedente conta como meio êxito.`,
  };
}

// --- 438: Valor esperado do caso --------------------------------------------------------------

export interface ValorEsperado {
  temBase: boolean;
  proveitoProvavel: number;
  custoProducao: number;
  valorEsperado: number | null;
  faixaMin: number | null;
  faixaMax: number | null;
  margemEsperada: number | null;
  faixaMargemMin: number | null;
  faixaMargemMax: number | null;
  sinal: 'favoravel' | 'atencao' | 'desfavoravel' | 'sem_base';
  aviso: string;
}

export function calcularValorEsperado(
  proveitoProvavel: number,
  exito: EstimativaExito,
  custoProducao: number,
): ValorEsperado {
  const arred = (v: number) => Math.round(v * 100) / 100;
  if (!exito.temBase || exito.estimativaPct === null || exito.intervaloMinPct === null || exito.intervaloMaxPct === null) {
    return {
      temBase: false,
      proveitoProvavel: arred(proveitoProvavel),
      custoProducao: arred(custoProducao),
      valorEsperado: null,
      faixaMin: null,
      faixaMax: null,
      margemEsperada: null,
      faixaMargemMin: null,
      faixaMargemMax: null,
      sinal: 'sem_base',
      aviso: exito.aviso,
    };
  }
  if (!(proveitoProvavel > 0)) {
    return {
      temBase: false,
      proveitoProvavel: 0,
      custoProducao: arred(custoProducao),
      valorEsperado: null,
      faixaMin: null,
      faixaMax: null,
      margemEsperada: null,
      faixaMargemMin: null,
      faixaMargemMax: null,
      sinal: 'sem_base',
      aviso: 'Informe o proveito econômico provável (em R$) para calcular o valor esperado do caso.',
    };
  }
  const ve = arred(proveitoProvavel * (exito.estimativaPct / 100));
  const min = arred(proveitoProvavel * (exito.intervaloMinPct / 100));
  const max = arred(proveitoProvavel * (exito.intervaloMaxPct / 100));
  const margem = arred(ve - custoProducao);
  const margemMin = arred(min - custoProducao);
  const margemMax = arred(max - custoProducao);
  const sinal: ValorEsperado['sinal'] =
    margemMin > 0 ? 'favoravel' : margem > 0 ? 'atencao' : 'desfavoravel';
  const aviso =
    sinal === 'favoravel'
      ? 'Mesmo no cenário conservador do intervalo, o retorno esperado supera o custo estimado de produção.'
      : sinal === 'atencao'
        ? 'O valor esperado central cobre o custo, mas o limite inferior do intervalo fica abaixo: avalie entrada fixa ou filtro de risco.'
        : 'O custo estimado de produção supera o retorno esperado pelo histórico do escritório.';
  return {
    temBase: true,
    proveitoProvavel: arred(proveitoProvavel),
    custoProducao: arred(custoProducao),
    valorEsperado: ve,
    faixaMin: min,
    faixaMax: max,
    margemEsperada: margem,
    faixaMargemMin: margemMin,
    faixaMargemMax: margemMax,
    sinal,
    aviso,
  };
}

// --- 439: Onde o escritório perde dinheiro (custo em pontos × honorário recebido) -------------

export interface CasoProducao {
  processoId: string;
  numeroCnj: string;
  cliente: string | null;
  area: string | null;
  pontos: number;
  honorariosRecebidos: number;
}

export interface CasoPerda extends CasoProducao {
  custoEstimado: number;
  saldo: number;
}

export function analisarPerdaPorCaso(casos: CasoProducao[], custoPorPonto: number | null) {
  if (custoPorPonto === null || !(custoPorPonto > 0)) {
    return {
      temBase: false,
      custoPorPonto: null,
      casosAnalisados: casos.length,
      deficitarios: [] as CasoPerda[],
      totalPrejuizo: 0,
      aviso: 'Sem custo por ponto calculável no período: é preciso ter despesas pagas e tarefas pontuadas concluídas.',
    };
  }
  const arred = (v: number) => Math.round(v * 100) / 100;
  const avaliados: CasoPerda[] = casos
    .filter((c) => c.pontos > 0)
    .map((c) => {
      const custoEstimado = arred(c.pontos * custoPorPonto);
      const saldo = arred(c.honorariosRecebidos - custoEstimado);
      return { ...c, custoEstimado, saldo };
    });
  const deficitarios = avaliados.filter((c) => c.saldo < 0).sort((a, b) => a.saldo - b.saldo);
  const totalPrejuizo = arred(deficitarios.reduce((s, c) => s + Math.abs(c.saldo), 0));
  return {
    temBase: true,
    custoPorPonto: arred(custoPorPonto),
    casosAnalisados: avaliados.length,
    deficitarios,
    totalPrejuizo,
    aviso: deficitarios.length
      ? `${deficitarios.length} caso(s) custaram mais em pontos (a R$ ${arred(custoPorPonto).toFixed(2)}/ponto) do que o honorário recebido até aqui.`
      : 'Nenhum caso analisado apresentou custo em pontos acima do honorário recebido.',
  };
}

// --- 446: Painel do sócio em uma tela só (seis números + motivo de cada mudança) --------------

export interface NumeroSocio {
  id: string;
  titulo: string;
  unidade: 'numero' | 'percentual' | 'moeda';
  atual: number | null;
  anterior: number | null;
  diferenca: number | null;
  motivo: string;
}

export interface DadosPainelSocio {
  carteiraAtiva: number;
  carteiraAnterior: number;
  entradasMes: number;
  encerradosMes: number;
  prazosCumpridosMes: number;
  prazosNoPrazoMes: number;
  prazosCumpridosAnt: number;
  prazosNoPrazoAnt: number;
  receitaMes: number;
  receitaAnt: number;
  despesaMes: number;
  despesaAnt: number;
  pontosMes: number;
  pontosAnt: number;
  inadimplenciaAtual: number;
  inadimplenciaAnterior: number;
  titulosVencidos: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const brl = (n: number) => `R$ ${r2(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function montarPainelSocio(d: DadosPainelSocio): NumeroSocio[] {
  const pct = (ok: number, tot: number) => (tot > 0 ? Math.round((ok / tot) * 1000) / 10 : null);
  const prazosAtual = pct(d.prazosNoPrazoMes, d.prazosCumpridosMes);
  const prazosAnt = pct(d.prazosNoPrazoAnt, d.prazosCumpridosAnt);
  const resAtual = r2(d.receitaMes - d.despesaMes);
  const resAnt = r2(d.receitaAnt - d.despesaAnt);
  const cppAtual = d.pontosMes > 0 && d.despesaMes > 0 ? r2(d.despesaMes / d.pontosMes) : null;
  const cppAnt = d.pontosAnt > 0 && d.despesaAnt > 0 ? r2(d.despesaAnt / d.pontosAnt) : null;

  return [
    {
      id: 'carteira',
      titulo: 'Carteira ativa',
      unidade: 'numero',
      atual: d.carteiraAtiva,
      anterior: d.carteiraAnterior,
      diferenca: d.carteiraAtiva - d.carteiraAnterior,
      motivo: `${d.entradasMes} entrada(s) e ${d.encerradosMes} encerramento(s) nos últimos 30 dias.`,
    },
    {
      id: 'prazos',
      titulo: 'Prazos no prazo',
      unidade: 'percentual',
      atual: prazosAtual,
      anterior: prazosAnt,
      diferenca: prazosAtual !== null && prazosAnt !== null ? r2(prazosAtual - prazosAnt) : null,
      motivo: d.prazosCumpridosMes > 0
        ? `${d.prazosNoPrazoMes} de ${d.prazosCumpridosMes} prazo(s) cumprido(s) sem atraso no mês.`
        : 'Nenhum prazo baixado nos últimos 30 dias.',
    },
    {
      id: 'caixa',
      titulo: 'Caixa recebido no mês',
      unidade: 'moeda',
      atual: r2(d.receitaMes),
      anterior: r2(d.receitaAnt),
      diferenca: r2(d.receitaMes - d.receitaAnt),
      motivo: d.receitaMes >= d.receitaAnt
        ? `Recebimentos subiram ${brl(d.receitaMes - d.receitaAnt)} frente aos 30 dias anteriores.`
        : `Recebimentos caíram ${brl(d.receitaAnt - d.receitaMes)} frente aos 30 dias anteriores.`,
    },
    {
      id: 'resultado',
      titulo: 'Resultado do mês',
      unidade: 'moeda',
      atual: resAtual,
      anterior: resAnt,
      diferenca: r2(resAtual - resAnt),
      motivo: `Receitas de ${brl(d.receitaMes)} contra despesas pagas de ${brl(d.despesaMes)}.`,
    },
    {
      id: 'custo_ponto',
      titulo: 'Custo por ponto',
      unidade: 'moeda',
      atual: cppAtual,
      anterior: cppAnt,
      diferenca: cppAtual !== null && cppAnt !== null ? r2(cppAtual - cppAnt) : null,
      motivo: d.pontosMes > 0
        ? `${d.pontosMes} ponto(s) entregue(s) no mês (mês anterior: ${d.pontosAnt}).`
        : 'Sem tarefas pontuadas concluídas nos últimos 30 dias.',
    },
    {
      id: 'inadimplencia',
      titulo: 'Inadimplência em aberto',
      unidade: 'moeda',
      atual: r2(d.inadimplenciaAtual),
      anterior: r2(d.inadimplenciaAnterior),
      diferenca: r2(d.inadimplenciaAtual - d.inadimplenciaAnterior),
      motivo: d.titulosVencidos > 0
        ? `${d.titulosVencidos} lançamento(s) de receita vencido(s) e não pago(s).`
        : 'Nenhuma receita vencida em aberto.',
    },
  ];
}
