import { cnjValido } from './texto.js';

// Procura OABs e nomes monitorados no texto de um diário em PDF (backlog 45) e recorta o trecho de
// cada publicação. Diários não têm marcação de onde começa cada publicação: o recorte vai do número
// de processo (CNJ) anterior à menção até o próximo número de processo, com limites de tamanho.

export type AlvoOab = { id: string; numero: string; uf: string };
export type AlvoNome = { id: string; nome: string };
export type Trecho = { pagina: number; texto: string; numeroCnj: string | null; oabIds: string[]; nomeIds: string[] };

const ANTES_MAX = 2500;
const DEPOIS_MAX = 3000;
const TRECHO_MAX = 6000;

/** Minúsculas sem acento, mantendo o tamanho (cada posição continua apontando para o original). */
export function normalizar(t: string): string {
  let r = '';
  for (const ch of t) {
    const base = (ch.normalize('NFD')[0] ?? ch).toLowerCase();
    r += base.length === ch.length ? base : ch;
  }
  return r;
}

const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RE_CNJ = /\b\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}\b/g;

/** Posições das menções a uma OAB: "OAB/MG 123.456", "123456/MG", "OAB-MG nº 123456", "123.456-MG". */
export function posicoesOab(texto: string, oab: AlvoOab): number[] {
  const alvo = oab.numero.toLowerCase();
  const uf = oab.uf.toLowerCase();
  const achadas: number[] = [];
  const re = /\b(\d{1,3}(?:\.\d{3})+|\d{1,7})([a-z])?\b/g;
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    if (`${m[1]!.replace(/\./g, '')}${m[2] ?? ''}` !== alvo) continue;
    const antes = texto.slice(Math.max(0, m.index - 40), m.index);
    const depois = texto.slice(m.index + m[0].length, m.index + m[0].length + 6);
    const ufDepois = new RegExp(`^\\s?[/-]\\s?${uf}\\b`).test(depois);
    const ufAntes = new RegExp(`oab\\s?[/-]?\\s?${uf}\\b[^\\d]{0,12}$`).test(antes) || (/oab[^\d]{0,15}$/.test(antes) && new RegExp(`^\\s?${uf}\\b`).test(depois));
    if (ufDepois || ufAntes) achadas.push(m.index);
  }
  return achadas;
}

/** Posições de um nome, com espaços flexíveis e sem diferenciar acento ou maiúscula. */
export function posicoesNome(texto: string, nome: string): number[] {
  const partes = normalizar(nome).split(/\s+/).filter(Boolean).map(escapar);
  if (!partes.length) return [];
  const re = new RegExp(`(?<![\\p{L}\\d])${partes.join('\\s+')}(?![\\p{L}\\d])`, 'gu');
  return [...texto.matchAll(re)].map((m) => m.index);
}

const limpar = (t: string) => t.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n').trim();

/** Trechos com menções, um por publicação (menções no mesmo trecho são somadas). */
export function localizar(paginas: string[], oabs: AlvoOab[], nomes: AlvoNome[]): Trecho[] {
  const inicios: number[] = [];
  let original = '';
  for (const p of paginas) { inicios.push(original.length); original += `${p}\n`; }
  const texto = normalizar(original);
  const paginaDe = (pos: number) => { let i = 0; while (i + 1 < inicios.length && inicios[i + 1]! <= pos) i++; return i + 1; };
  const cnjs = [...texto.matchAll(RE_CNJ)].map((m) => ({ pos: m.index, numero: cnjValido(m[0]) }));

  const mencoes: { pos: number; oab?: string; nome?: string }[] = [
    ...oabs.flatMap((o) => posicoesOab(texto, o).map((pos) => ({ pos, oab: o.id }))),
    ...nomes.flatMap((n) => posicoesNome(texto, n.nome).map((pos) => ({ pos, nome: n.id }))),
  ].sort((a, b) => a.pos - b.pos);

  const blocos = new Map<number, { fim: number; numero: string | null; oabIds: Set<string>; nomeIds: Set<string> }>();
  for (const m of mencoes) {
    const anterior = [...cnjs].reverse().find((c) => c.pos <= m.pos && m.pos - c.pos <= ANTES_MAX);
    let inicio = anterior ? anterior.pos : Math.max(0, m.pos - 1500);
    // Começa na linha do número do processo ("Processo nº 0001234-..."), se ela começa logo antes.
    const quebra = texto.lastIndexOf('\n', inicio - 1);
    if (anterior ? inicio - (quebra + 1) <= 100 : quebra >= 0 && m.pos - quebra <= 2000) inicio = quebra + 1;
    const proximo = cnjs.find((c) => c.pos > m.pos && c.pos > inicio + 30);
    let fim = Math.min(proximo ? proximo.pos : m.pos + DEPOIS_MAX, m.pos + DEPOIS_MAX, inicio + TRECHO_MAX, texto.length);
    if (fim <= m.pos) fim = Math.min(texto.length, m.pos + 500);
    const b = blocos.get(inicio) ?? { fim, numero: anterior?.numero ?? null, oabIds: new Set<string>(), nomeIds: new Set<string>() };
    b.fim = Math.max(b.fim, fim);
    if (m.oab) b.oabIds.add(m.oab);
    if (m.nome) b.nomeIds.add(m.nome);
    blocos.set(inicio, b);
  }
  return [...blocos.entries()].map(([inicio, b]) => ({
    pagina: paginaDe(inicio), texto: limpar(original.slice(inicio, b.fim)), numeroCnj: b.numero, oabIds: [...b.oabIds], nomeIds: [...b.nomeIds],
  }));
}

/** Endereço da edição de uma data: {AAAA}, {AA}, {MM}, {DD}, {DDMMAAAA}, {AAAAMMDD}. */
export function urlDaEdicao(modelo: string, data: string): string {
  const [a, m, d] = data.split('-') as [string, string, string];
  return modelo.replace(/\{AAAAMMDD\}/g, `${a}${m}${d}`).replace(/\{DDMMAAAA\}/g, `${d}${m}${a}`)
    .replace(/\{AAAA\}/g, a).replace(/\{AA\}/g, a.slice(2)).replace(/\{MM\}/g, m).replace(/\{DD\}/g, d);
}

export class ErroDiario extends Error {}

/** Texto de cada página do PDF. */
export async function paginasDoPdf(dados: Buffer): Promise<string[]> {
  if (dados.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ErroDiario('O arquivo não é um PDF.');
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(dados));
  const { text } = await extractText(pdf, { mergePages: false });
  return text;
}
