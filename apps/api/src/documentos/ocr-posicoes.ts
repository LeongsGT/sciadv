import { celulaCsv } from '../csv.js';
import type { PaginaOcr, PalavraOcr } from './ocr.js';

// Uso das posições do OCR (backlog 426): achar o termo dentro da foto e remontar tabelas.
// Funções puras, sem banco e sem OCR: recebem as páginas como ficaram guardadas.

const normal = (t: string) => t.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '');

/** Palavras do termo do jeito da busca do acervo: sem acento, sem símbolo, até 8. */
export function palavrasDoTermo(termo: string): string[] {
  return termo.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/).filter((x) => x.length > 1).slice(0, 8);
}

export interface Ocorrencia {
  pagina: number;
  /** Caixas de cada palavra achada, em % da página (para desenhar por cima da imagem em qualquer tamanho). */
  caixas: { x: number; y: number; l: number; a: number }[];
  trecho: string;
}

const pct = (v: number, total: number) => Math.round((v / total) * 10000) / 100;

/**
 * Onde o termo aparece dentro da foto. Cada palavra do termo é prefixo da palavra lida, em sequência
 * ("contest" acha "contestação"), como na busca do acervo. Páginas contadas a partir de 1.
 */
export function acharNaFoto(paginas: PaginaOcr[], termo: string, limite = 50): Ocorrencia[] {
  const alvo = palavrasDoTermo(termo);
  if (!alvo.length) return [];
  const saida: Ocorrencia[] = [];
  paginas.forEach((p, i) => {
    const lidas = p.palavras.map((w) => normal(w[0]));
    for (let k = 0; k + alvo.length <= lidas.length && saida.length < limite; k++) {
      if (!alvo.every((a, j) => lidas[k + j]!.startsWith(a))) continue;
      const achadas = p.palavras.slice(k, k + alvo.length);
      saida.push({
        pagina: i + 1,
        caixas: achadas.map(([, x0, y0, x1, y1]) => ({ x: pct(x0, p.largura), y: pct(y0, p.altura), l: pct(x1 - x0, p.largura), a: pct(y1 - y0, p.altura) })),
        trecho: p.palavras.slice(Math.max(0, k - 6), k + alvo.length + 6).map((w) => w[0]).join(' '),
      });
      k += alvo.length - 1;
    }
  });
  return saida;
}

export interface TabelaOcr {
  pagina: number;
  linhas: string[][];
  /** Onde a tabela está na página, em %. */
  caixa: { x: number; y: number; l: number; a: number };
}

type Celula = { texto: string; x0: number; x1: number };
type Linha = { y0: number; y1: number; palavras: PalavraOcr[] };

const mediana = (v: number[]) => {
  const o = [...v].sort((a, b) => a - b);
  return o.length ? o[Math.floor(o.length / 2)]! : 0;
};

/** Agrupa as palavras em linhas pela altura, ignorando os blocos do Tesseract (ele costuma ler cada coluna como um bloco). */
function linhasDaPagina(palavras: PalavraOcr[]): Linha[] {
  const ordem = [...palavras].sort((a, b) => (a[2] + a[4]) - (b[2] + b[4]));
  const linhas: Linha[] = [];
  for (const w of ordem) {
    const meio = (w[2] + w[4]) / 2;
    const l = linhas.find((x) => meio >= x.y0 && meio <= x.y1);
    if (l) {
      l.palavras.push(w);
      l.y0 = Math.min(l.y0, w[2]); l.y1 = Math.max(l.y1, w[4]);
    } else {
      linhas.push({ y0: w[2], y1: w[4], palavras: [w] });
    }
  }
  for (const l of linhas) l.palavras.sort((a, b) => a[1] - b[1]);
  return linhas.sort((a, b) => a.y0 - b.y0);
}

/** Separa a linha em células onde há um vão bem maior que o espaço entre palavras. */
function celulas(l: Linha, vao: number): Celula[] {
  const saida: Celula[] = [];
  for (const w of l.palavras) {
    const ult = saida[saida.length - 1];
    if (ult && w[1] - ult.x1 < vao) {
      ult.texto += ` ${w[0]}`; ult.x1 = w[3];
    } else {
      saida.push({ texto: w[0], x0: w[1], x1: w[3] });
    }
  }
  return saida;
}

/** Colunas: união dos intervalos horizontais das células que se sobrepõem, de todas as linhas. */
function colunas(linhas: Celula[][]): [number, number][] {
  const iv = linhas.flat().map((c) => [c.x0, c.x1] as [number, number]).sort((a, b) => a[0] - b[0]);
  const saida: [number, number][] = [];
  for (const [a, b] of iv) {
    const ult = saida[saida.length - 1];
    if (ult && a <= ult[1]) ult[1] = Math.max(ult[1], b);
    else saida.push([a, b]);
  }
  return saida;
}

/**
 * Tabelas da página por heurística de colunas: linhas seguidas com dois ou mais vãos largos cujas
 * células caem nas mesmas colunas. Texto corrido não tem vão largo e quebra a sequência. Uma tabela
 * precisa de ao menos 2 linhas e 2 colunas; célula vazia sai como "".
 */
export function tabelasDaPagina(p: PaginaOcr, numero = 1): TabelaOcr[] {
  if (p.palavras.length < 4) return [];
  const altura = mediana(p.palavras.map((w) => w[4] - w[2])) || 10;
  const vao = altura * 1.6;
  const linhas = linhasDaPagina(p.palavras);
  const tabelas: TabelaOcr[] = [];
  let corrida: { linha: Linha; cel: Celula[] }[] = [];
  const fechar = () => {
    if (corrida.length >= 2) {
      const cols = colunas(corrida.map((r) => r.cel));
      if (cols.length >= 2) {
        const grade = corrida.map((r) => {
          const lin = cols.map(() => '');
          for (const c of r.cel) {
            const k = cols.findIndex(([a, b]) => c.x0 <= b && c.x1 >= a);
            lin[k] = lin[k] ? `${lin[k]} ${c.texto}` : c.texto;
          }
          return lin;
        });
        // Precisa de colunas de verdade: a maioria das linhas com duas ou mais células preenchidas.
        if (grade.filter((l) => l.filter(Boolean).length >= 2).length >= Math.ceil(grade.length * 0.6)) {
          const x0 = cols[0]![0], x1 = cols[cols.length - 1]![1];
          const y0 = corrida[0]!.linha.y0, y1 = corrida[corrida.length - 1]!.linha.y1;
          tabelas.push({ pagina: numero, linhas: grade, caixa: { x: pct(x0, p.largura), y: pct(y0, p.altura), l: pct(x1 - x0, p.largura), a: pct(y1 - y0, p.altura) } });
        }
      }
    }
    corrida = [];
  };
  for (const linha of linhas) {
    const cel = celulas(linha, vao);
    if (cel.length >= 2) corrida.push({ linha, cel });
    else fechar();
  }
  fechar();
  return tabelas;
}

export function tabelasDoDocumento(paginas: PaginaOcr[]): TabelaOcr[] {
  return paginas.flatMap((p, i) => tabelasDaPagina(p, i + 1));
}

/**
 * CSV com ponto e vírgula (o Excel em português abre direto), pela `celulaCsv` como os outros
 * geradores do sistema: o texto vem de uma foto de documento, e uma célula reconhecida que comece
 * com = ou @ seria executada pela planilha de quem baixa.
 */
export function tabelaParaCsv(t: Pick<TabelaOcr, 'linhas'>): string {
  return t.linhas.map((l) => l.map((v) => celulaCsv(v, ';')).join(';')).join('\r\n');
}
