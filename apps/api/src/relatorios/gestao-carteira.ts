// Gestão da carteira (backlog 442, 444, 445 e 448).
// Módulo puro (sem NestJS e sem banco): adversário recorrente, previsão de entrada de trabalho,
// simulação de crescimento e o relatório anual para a reunião de sócios.
//
// Vale aqui a mesma regra dos outros números do SciAdv: nada de estimativa sem base. Abaixo do
// mínimo de amostra, cada conta diz que não tem base em vez de devolver um número que ninguém
// consegue defender numa reunião.

import { AMOSTRA_MINIMA, mediana, percentil } from './jurimetria.js';

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const brl = (n: number) => `R$ ${r2(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const semAcentoMinusculo = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// --- 442: Carteira do adversário recorrente ---------------------------------------------------

export type Desfecho = 'favoravel' | 'parcial' | 'desfavoravel' | 'acordo' | 'sem_julgamento' | 'em_andamento';

export interface Confronto {
  /** Nome do adversário como consta no tribunal. */
  nome: string;
  processoId: string;
  numeroCnj: string;
  area: string | null;
  classe: string | null;
  desfecho: Desfecho;
}

/**
 * Traduz o resultado gravado no processo para o desfecho do ponto de vista do escritório.
 *
 * Procedente só é vitória quando o cliente está no polo ativo: para o cliente réu, procedente é
 * derrota. Sem esta inversão a taxa de êxito de quem defende sai exatamente de cabeça para baixo.
 */
export function desfechoDeProcesso(resultado: string | null, polo: string): Desfecho {
  if (!resultado) return 'em_andamento';
  if (resultado === 'parcialmente_procedente') return 'parcial';
  if (resultado === 'acordo') return 'acordo';
  if (resultado === 'procedente' || resultado === 'improcedente') {
    return (resultado === 'procedente') !== (polo === 'passivo') ? 'favoravel' : 'desfavoravel';
  }
  return 'sem_julgamento';
}

export interface Adversario {
  nome: string;
  /** Todos os nomes diferentes que o tribunal usou para o mesmo adversário. */
  nomesVistos: string[];
  confrontos: number;
  emAndamento: number;
  encerrados: number;
  favoraveis: number;
  parciais: number;
  desfavoraveis: number;
  acordos: number;
  semJulgamento: number;
  temBase: boolean;
  exitoPct: number | null;
  /** O recorte (classe ou área) em que o escritório se deu melhor contra este adversário. */
  oQueFuncionou: { recorte: string; valor: string; casos: number; exitoPct: number } | null;
  aviso: string;
}

/**
 * Agrupa pelo nome do adversário sem acento e sem a pontuação de razão social, porque o mesmo banco
 * aparece como "BANCO X S.A.", "Banco X S/A" e "BANCO X SA" em varas diferentes — contar como três
 * adversários diferentes é justamente o que faz o escritório não perceber que enfrenta o mesmo réu
 * trinta vezes.
 */
export const chaveAdversario = (nome: string) =>
  semAcentoMinusculo(nome)
    .replace(/[.,/\-]/g, ' ')
    .replace(/\b(s\s?a|sa|ltda|eireli|me|epp|s\s?s|cia)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const EXITO: Record<Desfecho, number | null> = {
  favoravel: 1,
  parcial: 0.5,
  // Acordo não é vitória nem derrota: entra na contagem de encerrados como meio resultado, do mesmo
  // jeito que o parcialmente procedente, porque acordo bom e acordo ruim não se distinguem daqui.
  acordo: 0.5,
  desfavoravel: 0,
  // Extinto sem mérito, desistência e "outro" encerram o processo sem dizer quem ganhou: entram na
  // contagem de confrontos, mas ficam fora da taxa de êxito, que seria falseada nos dois sentidos.
  sem_julgamento: null,
  em_andamento: null,
};

function exitoDe(lista: Confronto[]) {
  const julgados = lista.filter((c) => EXITO[c.desfecho] !== null);
  if (!julgados.length) return { n: 0, pct: null as number | null };
  const soma = julgados.reduce((s, c) => s + (EXITO[c.desfecho] ?? 0), 0);
  return { n: julgados.length, pct: r1((soma / julgados.length) * 100) };
}

function melhorRecorte(encerrados: Confronto[], minimo: number) {
  const candidatos: { recorte: string; valor: string; casos: number; exitoPct: number }[] = [];
  for (const [recorte, campo] of [['classe', 'classe'], ['área', 'area']] as const) {
    const grupos = new Map<string, Confronto[]>();
    for (const c of encerrados) {
      const v = (c[campo] ?? '').trim();
      if (!v) continue;
      const g = grupos.get(v);
      if (g) g.push(c); else grupos.set(v, [c]);
    }
    for (const [valor, lista] of grupos) {
      const e = exitoDe(lista);
      if (e.n >= minimo && e.pct !== null) candidatos.push({ recorte, valor, casos: e.n, exitoPct: e.pct });
    }
  }
  candidatos.sort((a, b) => b.exitoPct - a.exitoPct || b.casos - a.casos);
  return candidatos[0] ?? null;
}

export function montarCarteiraAdversarios(confrontos: Confronto[], minimo = AMOSTRA_MINIMA): { amostraMinima: number; adversarios: Adversario[] } {
  const grupos = new Map<string, Confronto[]>();
  for (const c of confrontos) {
    const chave = chaveAdversario(c.nome);
    if (!chave) continue;
    const g = grupos.get(chave);
    if (g) g.push(c); else grupos.set(chave, [c]);
  }

  const adversarios: Adversario[] = [];
  for (const lista of grupos.values()) {
    const processos = new Set(lista.map((c) => c.processoId));
    const nomesVistos = [...new Set(lista.map((c) => c.nome.trim()))].sort();
    // O nome mostrado é o mais frequente; empate fica com o mais longo, que costuma ser o completo.
    const contagem = new Map<string, number>();
    for (const c of lista) contagem.set(c.nome.trim(), (contagem.get(c.nome.trim()) ?? 0) + 1);
    const nome = [...contagem.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]![0];

    const encerrados = lista.filter((c) => c.desfecho !== 'em_andamento');
    const e = exitoDe(lista);
    const temBase = e.n >= minimo;
    adversarios.push({
      nome,
      nomesVistos,
      confrontos: processos.size,
      emAndamento: lista.filter((c) => c.desfecho === 'em_andamento').length,
      encerrados: encerrados.length,
      favoraveis: lista.filter((c) => c.desfecho === 'favoravel').length,
      desfavoraveis: lista.filter((c) => c.desfecho === 'desfavoravel').length,
      parciais: lista.filter((c) => c.desfecho === 'parcial').length,
      acordos: lista.filter((c) => c.desfecho === 'acordo').length,
      semJulgamento: lista.filter((c) => c.desfecho === 'sem_julgamento').length,
      temBase,
      exitoPct: temBase ? e.pct : null,
      oQueFuncionou: temBase ? melhorRecorte(encerrados, minimo) : null,
      aviso: temBase
        ? `${e.n} caso(s) encerrado(s) contra este adversário. Parcialmente procedente e acordo contam como meio êxito.`
        : `Apenas ${e.n} caso(s) encerrado(s) contra este adversário: pouco para falar de taxa de êxito (mínimo de ${minimo}).`,
    });
  }

  adversarios.sort((a, b) => b.confrontos - a.confrontos || a.nome.localeCompare(b.nome, 'pt-BR'));
  return { amostraMinima: minimo, adversarios };
}

// --- 444: Previsão de entrada de trabalho -----------------------------------------------------

/** Mínimo de semanas inteiras observadas para falar de semana típica. */
export const SEMANAS_MINIMAS = 6;

export interface SemanaObservada {
  /** Segunda-feira da semana, em ISO (só para a tela mostrar a série). */
  inicio: string;
  intimacoes: number;
  prazos: number;
}

export interface PrevisaoTipo {
  tipo: 'intimacoes' | 'prazos';
  titulo: string;
  semanas: number;
  temBase: boolean;
  tipicaSemana: number | null;
  faixaMin: number | null;
  faixaMax: number | null;
  menor: number | null;
  maior: number | null;
  aviso: string;
}

export interface Previsao {
  semanasObservadas: number;
  semanasMinimas: number;
  serie: SemanaObservada[];
  previsoes: PrevisaoTipo[];
  equipeAtiva: number;
  /** Quanto cada pessoa recebe numa semana típica, somando intimação e prazo. */
  porPessoa: number | null;
  aviso: string;
}

/**
 * A "semana típica" é a mediana das semanas inteiras observadas, com a faixa dos quartis — e não a
 * média com desvio. Semana de recesso e semana de mutirão são as duas comuns no foro, e a média
 * entre elas descreve uma semana que nunca acontece; a mediana descreve a semana que acontece.
 *
 * Nada aqui projeta tendência: o número é "o que costuma entrar", não "o que vai entrar". Dizer à
 * pessoa que na semana que vem entram 38 intimações seria inventar.
 */
export function preverEntradaSemanal(semanas: SemanaObservada[], equipeAtiva: number, minimo = SEMANAS_MINIMAS): Previsao {
  const n = semanas.length;
  const base = n >= minimo;
  const previsoes: PrevisaoTipo[] = ([
    ['intimacoes', 'Intimações na semana'],
    ['prazos', 'Prazos novos na semana'],
  ] as const).map(([tipo, titulo]) => {
    const valores = semanas.map((s) => s[tipo]).filter((v) => Number.isFinite(v));
    if (!base || !valores.length) {
      return {
        tipo, titulo, semanas: n, temBase: false,
        tipicaSemana: null, faixaMin: null, faixaMax: null, menor: null, maior: null,
        aviso: `Só ${n} semana(s) inteira(s) de histórico: é pouco para falar de semana típica (mínimo de ${minimo}).`,
      };
    }
    const tipica = Math.round(mediana(valores)!);
    const p25 = Math.round(percentil(valores, 0.25)!);
    const p75 = Math.round(percentil(valores, 0.75)!);
    return {
      tipo, titulo, semanas: n, temBase: true,
      tipicaSemana: tipica, faixaMin: p25, faixaMax: p75,
      menor: Math.min(...valores), maior: Math.max(...valores),
      aviso: `Em metade das ${n} semanas observadas entraram entre ${p25} e ${p75}; a semana típica tem ${tipica}.`,
    };
  });

  const somaTipica = previsoes.every((p) => p.temBase && p.tipicaSemana !== null)
    ? previsoes.reduce((s, p) => s + (p.tipicaSemana ?? 0), 0)
    : null;

  return {
    semanasObservadas: n,
    semanasMinimas: minimo,
    serie: semanas,
    previsoes,
    equipeAtiva,
    porPessoa: somaTipica !== null && equipeAtiva > 0 ? r1(somaTipica / equipeAtiva) : null,
    aviso: base
      ? 'A semana típica é a mediana das semanas inteiras observadas, com a faixa dos quartis. Não é projeção de tendência: é o que costuma entrar.'
      : `Histórico curto: ${n} semana(s) inteira(s) observada(s), de ${minimo} necessárias.`,
  };
}

// --- 445: Simulação de crescimento da carteira ------------------------------------------------

export interface BaseSimulacao {
  processosAtivos: number;
  prazosPorSemana: number;
  pontosPorMes: number;
  receitaMes: number;
  despesaMes: number;
  equipeAtiva: number;
}

export interface LinhaSimulacao {
  id: string;
  titulo: string;
  unidade: 'numero' | 'moeda';
  hoje: number;
  simulado: number;
  diferenca: number;
}

export interface Simulacao {
  crescimentoPct: number;
  temBase: boolean;
  carga: LinhaSimulacao[];
  /** Dois cenários de caixa, porque despesa fixa e despesa proporcional dão respostas opostas. */
  caixa: { cenario: string; explicacao: string; receita: number; despesa: number; resultado: number }[];
  equipeAtiva: number;
  pessoasNecessarias: number | null;
  gargalo: string;
  premissas: string[];
  aviso: string;
}

/**
 * Simulação, não previsão. O crescimento é aplicado em proporção direta ao que o escritório vive
 * hoje: 30% mais processos geram 30% mais prazos, 30% mais pontos e 30% mais honorário. É a única
 * premissa que os dados internos sustentam — e ela está escrita na resposta, em `premissas`, para
 * ninguém levar o número à reunião como se fosse projeção financeira.
 *
 * A despesa aparece em dois cenários em vez de um: se nada mudar na estrutura, a despesa do mês
 * continua a mesma e o resultado melhora; se a estrutura crescer junto, ela acompanha e o resultado
 * só cresce na mesma proporção. Entregar um número do meio seria escolher um cenário pelo sócio.
 */
export function simularCrescimento(base: BaseSimulacao, crescimentoPct: number): Simulacao {
  const pct = Math.max(-90, Math.min(300, Math.round(crescimentoPct)));
  const fator = 1 + pct / 100;
  const temBase = base.processosAtivos > 0;

  /**
   * Arredonda do mesmo jeito os três números da linha, senão a tela mostra o absurdo de hoje 0,
   * simulado 0 e diferença −0,3: "prazos por semana" é taxa (0,3 prazo por semana), e arredondar a
   * taxa para inteiro apaga justamente o que a linha quer mostrar. Contagem inteira continua
   * inteira; taxa fica com uma casa.
   */
  const linha = (id: string, titulo: string, unidade: 'numero' | 'moeda', hoje: number): LinhaSimulacao => {
    const arred = (v: number) => (unidade === 'moeda' ? r2(v) : Number.isInteger(hoje) ? Math.round(v) : r1(v));
    const a = arred(hoje);
    const b = arred(hoje * fator);
    return { id, titulo, unidade, hoje: a, simulado: b, diferenca: r2(b - a) };
  };

  const carga = [
    linha('processos', 'Processos ativos', 'numero', base.processosAtivos),
    linha('prazos', 'Prazos por semana', 'numero', base.prazosPorSemana),
    linha('pontos', 'Pontos entregues por mês', 'numero', base.pontosPorMes),
  ];

  const receita = r2(base.receitaMes * fator);
  const caixa = [
    {
      cenario: 'Estrutura igual',
      explicacao: 'A equipe e as despesas do mês continuam as mesmas, e a carteira maior é absorvida pelo time atual.',
      receita, despesa: r2(base.despesaMes), resultado: r2(receita - base.despesaMes),
    },
    {
      cenario: 'Estrutura acompanhando',
      explicacao: `A despesa do mês cresce os mesmos ${pct}% da carteira (mais gente, mais custo).`,
      receita, despesa: r2(base.despesaMes * fator), resultado: r2((receita - base.despesaMes * fator)),
    },
  ];

  // Manter a carga de hoje por pessoa faz a equipe crescer na mesma proporção da carteira — e é só
  // isso que esta conta diz. Escrever o cálculo como divisão da carga nova pela carga por pessoa
  // dava o mesmo resultado com aparência de precisão que ele não tem, e pior: devolvia número
  // mesmo num escritório sem prazo nenhum medido. Sem carga medida, não há o que dizer.
  const temCargaMedida = base.prazosPorSemana > 0 && base.equipeAtiva > 0;
  const cargaPorPessoa = temCargaMedida ? r1(base.prazosPorSemana / base.equipeAtiva) : null;
  const pessoasNecessarias = temCargaMedida ? Math.ceil(base.equipeAtiva * fator) : null;

  const faltam = pessoasNecessarias !== null ? pessoasNecessarias - base.equipeAtiva : null;
  return {
    crescimentoPct: pct,
    temBase,
    carga,
    caixa,
    equipeAtiva: base.equipeAtiva,
    pessoasNecessarias,
    gargalo: !temBase
      ? 'Sem carteira ativa para simular.'
      : faltam === null
        ? base.equipeAtiva > 0
          ? 'Sem prazo nenhum registrado nas últimas 12 semanas, não há carga medida: daqui não se diz de quantas pessoas a carteira maior precisaria.'
          : 'Sem equipe ativa registrada: não é possível dizer quantas pessoas a carteira maior exigiria.'
        : faltam > 0
          ? `Mantendo a carga de hoje por pessoa (${cargaPorPessoa} prazo(s) por semana), a carteira ${pct}% maior pediria ${pessoasNecessarias} pessoa(s): ${faltam} além das ${base.equipeAtiva} de hoje.`
          : `A carga por pessoa de hoje (${cargaPorPessoa} prazo(s) por semana) caberia nas ${base.equipeAtiva} pessoa(s) atuais.`,
    premissas: [
      `Crescimento aplicado em proporção direta: ${pct}% mais processos, ${pct}% mais prazos, ${pct}% mais pontos e ${pct}% mais honorário recebido.`,
      'A carga por pessoa é a de hoje: o cálculo não supõe ganho de produtividade nem perda por coordenação.',
      'A receita simulada é o recebimento dos últimos 30 dias crescido na mesma proporção, sem reajuste de preço e sem mudança de mix.',
      'Isto é uma simulação do que os dados internos sustentam, não uma previsão de mercado.',
    ],
    aviso: temBase
      ? 'Nenhum número aqui é previsão: é a carteira de hoje multiplicada, com as premissas acima escritas.'
      : 'Sem processos ativos na carteira, não há base para simular crescimento.',
  };
}

// --- 448: Relatório anual para a reunião de sócios --------------------------------------------

export interface MesDoAno {
  /** 1 a 12. */
  mes: number;
  entradas: number;
  encerrados: number;
  receita: number;
  despesa: number;
}

export interface DadosAno {
  ano: number;
  meses: MesDoAno[];
  carteiraNoFim: number;
  prazosCumpridos: number;
  prazosNoPrazo: number;
  intimacoesTriadas: number;
  pontos: number;
  porArea: { area: string; processos: number }[];
  porResultado: { resultado: string; processos: number }[];
  inadimplenciaNoFim: number;
  /** Quantos meses do ano já aconteceram por inteiro (num ano em curso, menos de 12). */
  mesesFechados: number;
}

export const NOMES_MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export interface RelatorioAnual {
  ano: number;
  anoCompleto: boolean;
  totais: {
    entradas: number; encerrados: number; receita: number; despesa: number; resultado: number;
    carteiraNoFim: number; pontos: number; inadimplenciaNoFim: number;
    prazosCumpridos: number; prazosNoPrazoPct: number | null; intimacoesTriadas: number;
  };
  meses: (MesDoAno & { nome: string; resultado: number })[];
  melhorMes: { nome: string; resultado: number } | null;
  piorMes: { nome: string; resultado: number } | null;
  porArea: { area: string; processos: number; participacaoPct: number }[];
  porResultado: { resultado: string; processos: number }[];
  /** O texto pronto para a ata, montado só com os números acima. */
  texto: string[];
}

/**
 * Monta o relatório do ano a partir dos números do próprio escritório. O texto é montado por
 * composição dos fatos — não há frase que afirme causa ("crescemos porque..."), porque daqui não se
 * sabe a causa, e uma frase dessas numa ata de reunião de sócios vira decisão.
 */
export function montarRelatorioAnual(d: DadosAno): RelatorioAnual {
  const meses = d.meses
    .slice()
    .sort((a, b) => a.mes - b.mes)
    .map((m) => ({ ...m, nome: NOMES_MES[m.mes - 1] ?? String(m.mes), resultado: r2(m.receita - m.despesa) }));

  const soma = (f: (m: MesDoAno) => number) => r2(meses.reduce((s, m) => s + f(m), 0));
  const receita = soma((m) => m.receita);
  const despesa = soma((m) => m.despesa);
  const entradas = Math.round(soma((m) => m.entradas));
  const encerrados = Math.round(soma((m) => m.encerrados));

  const comMovimento = meses.filter((m) => m.receita > 0 || m.despesa > 0);
  const ordenados = comMovimento.slice().sort((a, b) => b.resultado - a.resultado);
  const melhorMes = ordenados[0] ? { nome: ordenados[0].nome, resultado: ordenados[0].resultado } : null;
  const piorMes = ordenados.length > 1 ? { nome: ordenados[ordenados.length - 1]!.nome, resultado: ordenados[ordenados.length - 1]!.resultado } : null;

  const totalArea = d.porArea.reduce((s, a) => s + a.processos, 0);
  const porArea = d.porArea
    .slice()
    .sort((a, b) => b.processos - a.processos)
    .map((a) => ({ ...a, participacaoPct: totalArea > 0 ? r1((a.processos / totalArea) * 100) : 0 }));

  const prazosNoPrazoPct = d.prazosCumpridos > 0 ? r1((d.prazosNoPrazo / d.prazosCumpridos) * 100) : null;
  const anoCompleto = d.mesesFechados >= 12;

  const texto = [
    anoCompleto
      ? `Relatório do ano de ${d.ano}, com os doze meses fechados.`
      : `Relatório de ${d.ano} com ${d.mesesFechados} mês(es) fechado(s): o ano ainda está em curso, e os totais abaixo são do período já ocorrido.`,
    `A carteira terminou o período com ${d.carteiraNoFim} processo(s) ativo(s). Entraram ${entradas} e foram encerrados ${encerrados}.`,
    `O recebimento somou ${brl(receita)} e as despesas pagas ${brl(despesa)}, com resultado de ${brl(receita - despesa)}.`,
    melhorMes && piorMes
      ? `O melhor mês foi ${melhorMes.nome} (${brl(melhorMes.resultado)}) e o mais apertado foi ${piorMes.nome} (${brl(piorMes.resultado)}).`
      : melhorMes
        ? `Houve movimento financeiro em um único mês: ${melhorMes.nome} (${brl(melhorMes.resultado)}).`
        : 'Não houve recebimento nem despesa paga registrada no período.',
    prazosNoPrazoPct !== null
      ? `Foram baixados ${d.prazosCumpridos} prazo(s), ${prazosNoPrazoPct}% deles sem atraso.`
      : 'Nenhum prazo foi baixado no período, então não há percentual de cumprimento a informar.',
    d.intimacoesTriadas > 0
      ? `A equipe triou ${d.intimacoesTriadas} intimação(ões) e entregou ${d.pontos} ponto(s) de trabalho.`
      : `A equipe entregou ${d.pontos} ponto(s) de trabalho no período.`,
    porArea.length
      ? `A carteira se concentra em ${porArea[0]!.area} (${porArea[0]!.participacaoPct}% dos processos)${porArea[1] ? `, seguida de ${porArea[1].area} (${porArea[1].participacaoPct}%)` : ''}.`
      : 'Os processos da carteira não têm área do direito preenchida, então não há distribuição por área a mostrar.',
    d.inadimplenciaNoFim > 0
      ? `Ficaram ${brl(d.inadimplenciaNoFim)} de receita vencida e não paga no fim do período.`
      : 'Não havia receita vencida e não paga no fim do período.',
  ];

  return {
    ano: d.ano,
    anoCompleto,
    totais: {
      entradas, encerrados, receita, despesa, resultado: r2(receita - despesa),
      carteiraNoFim: d.carteiraNoFim, pontos: d.pontos, inadimplenciaNoFim: r2(d.inadimplenciaNoFim),
      prazosCumpridos: d.prazosCumpridos, prazosNoPrazoPct, intimacoesTriadas: d.intimacoesTriadas,
    },
    meses,
    melhorMes,
    piorMes,
    porArea,
    porResultado: d.porResultado.slice().sort((a, b) => b.processos - a.processos),
    texto,
  };
}
