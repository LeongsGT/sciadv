// Leitura das respostas da IA nos recursos de documentos (backlog 161, 166 e 167). Sem banco:
// testado em documentos2.test.ts.

export type Situacao = 'ok' | 'atencao' | 'ausente';
export interface PontoRevisado { ponto: string; situacao: Situacao; trecho: string | null; comentario: string }

const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const sem = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Revisão de contrato: a IA devolve um JSON com um item por ponto da lista do escritório. Pontos
 * que ela não devolveu entram como "não analisado" (atenção), para ninguém achar que foi conferido.
 */
export function lerRevisao(resposta: string, pontos: string[]): { pontos: PontoRevisado[]; resumo: string | null } {
  const json = /\{[\s\S]*\}/.exec(resposta)?.[0];
  let bruto: { pontos?: unknown; resumo?: unknown };
  try {
    bruto = JSON.parse(json ?? '') as typeof bruto;
  } catch {
    throw new Error('O assistente não devolveu a revisão no formato esperado.');
  }
  const itens = Array.isArray(bruto.pontos) ? bruto.pontos as Record<string, unknown>[] : [];
  const saida = pontos.map((ponto): PontoRevisado => {
    const achado = itens.find((i) => typeof i.ponto === 'string' && sem(i.ponto) === sem(ponto))
      ?? itens.find((i) => typeof i.ponto === 'string' && (sem(ponto).startsWith(sem(i.ponto)) || sem(i.ponto).startsWith(sem(ponto).slice(0, 25))));
    if (!achado) return { ponto, situacao: 'atencao', trecho: null, comentario: 'O assistente não analisou este ponto: confira à mão.' };
    const situacao: Situacao = achado.situacao === 'ok' || achado.situacao === 'ausente' ? achado.situacao : 'atencao';
    return { ponto, situacao, trecho: str(achado.trecho, 600), comentario: str(achado.comentario, 800) ?? '' };
  });
  return { pontos: saida, resumo: str(bruto.resumo, 1500) };
}

const VAZIAS = new Set(('a o as os um uma uns umas de da do das dos em na no nas nos por para com sem que qual quais quem como onde quando '
  + 'pelo pela pelos pelas do dos num numa e ou se mais menos ha tem têm ter sao são é foi ser este esta estes estas esse essa isso aquilo me nos lhe acima abaixo entre sobre ate até '
  + 'documento documentos contrato contratos clausula clausulas cláusula cláusulas acervo escritorio escritório').split(' ').map(sem));

/** Palavras da pergunta para escolher os documentos candidatos pela busca de texto. */
export function palavrasDaPergunta(pergunta: string): string[] {
  const palavras = sem(pergunta).split(' ').filter((p) => p.length > 2 && !VAZIAS.has(p) && !/^\d+$/.test(p));
  return [...new Set(palavras)].slice(0, 10);
}

/** Números [1], [2] citados na resposta (para a tela ligar ao documento). */
export function citacoes(resposta: string, total: number): number[] {
  const ns = [...resposta.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1])).filter((n) => n >= 1 && n <= total);
  return [...new Set(ns)].sort((a, b) => a - b);
}

/** O rascunho volta no formato dos modelos; tira cercas de código e o texto antes do título, se vierem. */
export function limparRascunho(resposta: string): string {
  let t = resposta.replace(/^```[a-z]*\n?|\n?```$/gim, '').trim();
  const titulo = t.search(/^# /m);
  if (titulo > 0 && titulo < 400) t = t.slice(titulo);
  return t.slice(0, 200_000);
}
