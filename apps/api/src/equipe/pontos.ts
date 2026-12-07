// Produtividade por peso, não por presença (backlog 341 a 347). Contas sem banco, para serem
// fáceis de conferir e de testar. Testado em pontos.test.ts.

/** Como a pessoa está em relação à meta do período. */
export type Situacao = 'sem_meta' | 'no_caminho' | 'abaixo' | 'acima' | 'muito_abaixo' | 'muito_acima';

/**
 * A comparação é com o esperado ATÉ AQUI, não com a meta inteira do mês: no dia 5 ninguém devia ter
 * feito a meta do mês, e dizer que a pessoa está "20% da meta" no dia 5 não ajuda ninguém.
 */
export function situacao(pontos: number, meta: number | null, diasCorridos: number, diasTotais: number): { situacao: Situacao; esperado: number | null; razao: number | null } {
  if (!meta || diasTotais <= 0) return { situacao: 'sem_meta', esperado: null, razao: null };
  const fracao = Math.min(1, Math.max(0, diasCorridos / diasTotais));
  const esperado = Math.round(meta * fracao);
  if (esperado <= 0) return { situacao: 'no_caminho', esperado, razao: null };
  const razao = pontos / esperado;
  const s: Situacao = razao < 0.6 ? 'muito_abaixo' : razao < 0.9 ? 'abaixo' : razao > 1.4 ? 'muito_acima' : razao > 1.1 ? 'acima' : 'no_caminho';
  return { situacao: s, esperado, razao: Math.round(razao * 100) / 100 };
}

/**
 * 343: quanto custa um ponto. As despesas pagas do período divididas pelos pontos entregues. Sem
 * pontos no período, não há conta: devolve null em vez de dividir por zero ou inventar número.
 */
export function custoPorPonto(despesasCentavos: number, pontos: number): number | null {
  if (pontos <= 0) return null;
  return Math.round((despesasCentavos / pontos) * 100) / 100;
}

/** 346: o peso combinado contra o tempo que a tarefa levou de verdade. */
export interface PesoReal {
  tipo: string;
  pontos: number;
  minutosTipicos: number | null;
  amostras: number;
  minutosMedianos: number | null;
}

export interface AjustePeso extends PesoReal {
  pontosPorHoraDoTipo: number | null;
  pontosPorHoraDoEscritorio: number | null;
  sugestao: number | null;
  diferencaPct: number | null;
}

/**
 * Compara o peso de cada tipo com o tempo apontado. A sugestão é o peso que deixaria o tipo na
 * mesma "pontos por hora" do escritório — um ponto de partida para a conversa, não uma ordem.
 * Só sugere com amostra suficiente (5 tarefas cronometradas).
 */
export function ajustarPesos(tipos: PesoReal[], minimoAmostras = 5): AjustePeso[] {
  const comTempo = tipos.filter((t) => t.amostras >= minimoAmostras && t.minutosMedianos && t.minutosMedianos > 0);
  const totalPontos = comTempo.reduce((s, t) => s + t.pontos * t.amostras, 0);
  const totalHoras = comTempo.reduce((s, t) => s + (t.minutosMedianos! / 60) * t.amostras, 0);
  const geral = totalHoras > 0 ? totalPontos / totalHoras : null;
  return tipos.map((t) => {
    const horas = t.minutosMedianos ? t.minutosMedianos / 60 : null;
    const doTipo = horas && horas > 0 ? Math.round((t.pontos / horas) * 100) / 100 : null;
    const sugestao = geral && horas && t.amostras >= minimoAmostras ? Math.max(1, Math.round(geral * horas)) : null;
    return {
      ...t,
      pontosPorHoraDoTipo: doTipo,
      pontosPorHoraDoEscritorio: geral ? Math.round(geral * 100) / 100 : null,
      sugestao,
      diferencaPct: sugestao ? Math.round(((sugestao - t.pontos) / t.pontos) * 100) : null,
    };
  });
}

// --- 347: o que cabe no dia ---------------------------------------------------------------------

export interface ItemDoDia {
  tipo: 'prazo' | 'tarefa';
  id: string;
  titulo: string;
  pontos: number;
  /** Prazo fatal de hoje ou atrasado: entra sempre, nem que estoure o dia. */
  inadiavel: boolean;
  quando: string | null;
}

export interface DiaMontado {
  cabe: ItemDoDia[];
  empurrado: ItemDoDia[];
  capacidade: number;
  usado: number;
  estourou: boolean;
}

/**
 * Monta o dia até a capacidade da pessoa: primeiro o que não dá para empurrar (prazo de hoje ou
 * atrasado), depois o resto, na ordem que chegou. O que não cabe é dito, em vez de virar uma lista
 * infinita que ninguém lê.
 */
export function montarDia(itens: ItemDoDia[], capacidade: number): DiaMontado {
  const inadiaveis = itens.filter((i) => i.inadiavel);
  const resto = itens.filter((i) => !i.inadiavel);
  const cabe = [...inadiaveis];
  let usado = inadiaveis.reduce((s, i) => s + i.pontos, 0);
  const empurrado: ItemDoDia[] = [];
  for (const i of resto) {
    if (usado + i.pontos <= capacidade) {
      cabe.push(i);
      usado += i.pontos;
    } else {
      empurrado.push(i);
    }
  }
  return { cabe, empurrado, capacidade, usado, estourou: usado > capacidade };
}

// --- 345: bônus por pontos e por resultado ------------------------------------------------------

export interface ParteBonus { usuarioId: string; nome: string; pontos: number; prazosNoPrazo: number }

/**
 * Divide o total entre as pessoas, misturando o que elas produziram (pontos) e o que cumpriram
 * (prazos no prazo), nos pesos que o escritório escolher. Sem ninguém com pontos nem prazos,
 * devolve lista vazia: não há o que dividir.
 */
export function dividirBonus(
  partes: ParteBonus[],
  totalCentavos: number,
  pesos: { pontos: number; prazos: number } = { pontos: 0.7, prazos: 0.3 },
): { usuarioId: string; nome: string; pontos: number; prazosNoPrazo: number; parte: number; valorCentavos: number }[] {
  const somaPontos = partes.reduce((s, p) => s + p.pontos, 0);
  const somaPrazos = partes.reduce((s, p) => s + p.prazosNoPrazo, 0);
  if (!somaPontos && !somaPrazos) return [];
  const pesoPontos = somaPontos ? pesos.pontos : 0;
  const pesoPrazos = somaPrazos ? pesos.prazos : 0;
  const normal = pesoPontos + pesoPrazos;
  const calculadas = partes.map((p) => {
    const parte = normal
      ? ((somaPontos ? (p.pontos / somaPontos) * pesoPontos : 0) + (somaPrazos ? (p.prazosNoPrazo / somaPrazos) * pesoPrazos : 0)) / normal
      : 0;
    return { ...p, usuarioId: p.usuarioId, parte: Math.round(parte * 10_000) / 10_000, valorCentavos: Math.round(totalCentavos * parte) };
  });
  // O arredondamento sobra ou falta: a diferença vai para quem tem a maior parte, para a soma fechar.
  const soma = calculadas.reduce((s, c) => s + c.valorCentavos, 0);
  const resto = totalCentavos - soma;
  if (resto !== 0 && calculadas.length) {
    const maior = calculadas.reduce((a, b) => (b.parte > a.parte ? b : a));
    maior.valorCentavos += resto;
  }
  return calculadas;
}
