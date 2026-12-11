import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';

// OCR de documentos digitalizados (backlog 80): imagens (PNG, JPEG) e PDFs que são só imagem.
// Tudo neste computador (tesseract.js em WebAssembly, idioma português junto do app): o arquivo
// do escritório não sai daqui. Lento (alguns segundos por página): roda em segundo plano.

const MAX_PAGINAS = Number(process.env.SCIADV_OCR_MAX_PAGINAS) || 40;

/** Quantas páginas de PDF o OCR processa de uma vez. Quem for trocar o arquivo precisa saber. */
export const OCR_MAX_PAGINAS = MAX_PAGINAS;

const OCIOSO_MS = 2 * 60 * 1000;

// --- PNG (para entregar ao OCR as imagens tiradas do PDF) -----------------------------

const TABELA_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (const x of b) c = TABELA_CRC[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function bloco(tipo: string, dados: Buffer): Buffer {
  const t = Buffer.from(tipo, 'latin1');
  const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, dados])));
  return Buffer.concat([tam, t, dados, crc]);
}

/** PNG a partir de pixels: 1 canal (cinza), 3 (RGB) ou 4 (RGBA). */
export function png(pixels: Uint8Array | Uint8ClampedArray, largura: number, altura: number, canais: 1 | 3 | 4): Buffer {
  const cab = Buffer.alloc(13);
  cab.writeUInt32BE(largura, 0); cab.writeUInt32BE(altura, 4);
  cab[8] = 8; cab[9] = canais === 1 ? 0 : canais === 3 ? 2 : 6; cab[10] = 0; cab[11] = 0; cab[12] = 0;
  const linha = largura * canais;
  const bruto = Buffer.alloc((linha + 1) * altura);
  for (let y = 0; y < altura; y++) {
    bruto[y * (linha + 1)] = 0;
    bruto.set(pixels.subarray(y * linha, (y + 1) * linha), y * (linha + 1) + 1);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco('IHDR', cab), bloco('IDAT', deflateSync(bruto)), bloco('IEND', Buffer.alloc(0))]);
}

type ImagemPdf = { width: number; height: number; kind?: number; data?: Uint8Array | Uint8ClampedArray };

/** Converte a imagem do pdf.js (1 bit, RGB ou RGBA) em PNG. */
function pngDaImagem(i: ImagemPdf): Buffer | null {
  if (!i?.data || !i.width || !i.height) return null;
  if (i.kind === 1) { // 1 bit por pixel, linhas completadas até o byte; 1 = branco
    const porLinha = Math.ceil(i.width / 8);
    const cinza = new Uint8Array(i.width * i.height);
    for (let y = 0; y < i.height; y++) {
      for (let x = 0; x < i.width; x++) cinza[y * i.width + x] = (i.data[y * porLinha + (x >> 3)]! >> (7 - (x & 7))) & 1 ? 255 : 0;
    }
    return png(cinza, i.width, i.height, 1);
  }
  const canais = i.data.length / (i.width * i.height);
  if (canais === 3 || canais === 4 || canais === 1) return png(i.data, i.width, i.height, canais);
  return null;
}

/** O que foi encontrado em cada página, para quem precisa saber se o PDF é um escaneado simples. */
export interface PdfLido {
  /** As imagens grandes, de todas as páginas, na ordem. */
  imagens: Buffer[];
  /** Quantas imagens grandes saíram de cada página lida. */
  porPagina: number[];
  /** Páginas com texto selecionável (PDF nascido digital, ou escaneado com OCR embutido). */
  paginasComTexto: number;
  /** Total de páginas do arquivo, mesmo as que o OCR não processou. */
  paginas: number;
}

/** Imagens grandes de cada página do PDF (as páginas escaneadas), na ordem. */
export async function imagensDoPdf(dados: Buffer): Promise<Buffer[]> {
  return (await lerPdf(dados)).imagens;
}

/**
 * Lê o PDF uma vez e conta o que há nele.
 *
 * Importa saber mais do que "quais imagens": quem troca o arquivo pelo endireitado precisa saber se
 * o PDF é um escaneado simples (uma imagem grande por página e nada de texto) ou se tem outra coisa
 * em cima — texto selecionável, assinatura visual, duas imagens numa página. Nesses casos, montar o
 * arquivo novo só com as imagens extraídas perde conteúdo ou muda a quantidade de páginas.
 */
export async function lerPdf(dados: Buffer): Promise<PdfLido> {
  const { getDocumentProxy, getResolvedPDFJS } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(dados));
  const { OPS } = await getResolvedPDFJS();
  const saida: Buffer[] = [];
  const porPagina: number[] = [];
  let paginasComTexto = 0;
  for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGINAS); n++) {
    const pagina = await pdf.getPage(n);
    let daPagina = 0;
    const ops = await pagina.getOperatorList();
    for (let k = 0; k < ops.fnArray.length; k++) {
      if (ops.fnArray[k] !== OPS.paintImageXObject) continue;
      const chave = String((ops.argsArray[k] as unknown[])[0]);
      const objs = chave.startsWith('g_') ? pagina.commonObjs : pagina.objs;
      const img = await new Promise<ImagemPdf | null>((resolve) => {
        try { objs.get(chave, (v: ImagemPdf) => resolve(v)); } catch { resolve(null); }
      });
      // Ignora logotipos e ícones: página escaneada é uma imagem grande.
      if (img && img.width * img.height >= 300 * 300) {
        const p = pngDaImagem(img);
        if (p) { saida.push(p); daPagina++; }
      }
    }
    porPagina.push(daPagina);
    try {
      const texto = await pagina.getTextContent();
      if (texto.items.some((i: unknown) => typeof (i as { str?: unknown }).str === 'string' && (i as { str: string }).str.trim())) {
        paginasComTexto++;
      }
    } catch {
      // PDF que não entrega o texto: trata como sem texto, e a conferência de imagens já basta.
    }
  }
  return { imagens: saida, porPagina, paginasComTexto, paginas: pdf.numPages };
}

// --- Reconhecimento ---------------------------------------------------------------------

/**
 * Posições do OCR (backlog 426). Cada página guarda o tamanho da imagem, a inclinação medida e as
 * palavras com a caixa [texto, x0, y0, x1, y1] em pixels da página já endireitada: é com elas que a
 * busca acha "dentro da foto" e que a tabela é remontada. Compacto de propósito (vai em jsonb).
 */
export type PalavraOcr = [string, number, number, number, number];
export interface PaginaOcr { largura: number; altura: number; inclinacao: number; palavras: PalavraOcr[] }

type Caixa = { x0: number; y0: number; x1: number; y1: number };
type ResultadoOcr = {
  data: {
    text: string; rotateRadians?: number | null; imageColor?: string | null;
    blocks?: { paragraphs: { lines: { words: { text: string; bbox: Caixa }[] }[] }[] }[] | null;
  };
};
type Trabalhador = {
  recognize: (img: Buffer, opcoes?: Record<string, unknown>, saida?: Record<string, boolean>) => Promise<ResultadoOcr>;
  terminate: () => Promise<unknown>;
};
let trabalhador: Promise<Trabalhador> | null = null;
let ocioso: NodeJS.Timeout | null = null;

function pastaIdioma(): string {
  const req = createRequire(import.meta.url);
  return join(dirname(req.resolve('@tesseract.js-data/por/package.json')), '4.0.0_best_int');
}

/** Quantos trabalhos estão em andamento agora. Ver o comentário de agendarFim. */
let emAndamento = 0;

async function obterTrabalhador(): Promise<Trabalhador> {
  // Pegar o trabalhador cancela o prazo de ociosidade pendente: o cronômetro foi marcado quando o
  // trabalho ANTERIOR acabou, e não sabe que começou outro.
  if (ocioso) { clearTimeout(ocioso); ocioso = null; }
  if (!trabalhador) {
    trabalhador = (async () => {
      const { createWorker } = await import('tesseract.js');
      // Idioma lido da pasta do app (nunca baixado da internet); nada é gravado em cache.
      return createWorker('por', 1, { langPath: pastaIdioma(), gzip: true, cacheMethod: 'none' }) as unknown as Trabalhador;
    })();
    trabalhador.catch(() => { trabalhador = null; });
  }
  // O contador sobe só depois de ter o trabalhador em mão. Se a criação falhar, quem chamou recebe
  // o erro sem entrar no try/finally do trabalho — contar antes deixaria o contador preso em 1 para
  // sempre, e aí o trabalhador nunca mais seria desligado por ociosidade.
  const w = await trabalhador;
  emAndamento++;
  return w;
}

/**
 * Libera a memória do OCR depois de 2 minutos sem uso.
 *
 * O cronômetro é marcado quando um trabalho termina, então ele não sabe que outro começou: um OCR
 * que entrasse perto do fim do prazo era interrompido no meio, e o documento ficava marcado como
 * "já passou pelo OCR" sem texto nenhum — ou seja, nunca mais era tentado. Por isso quem pega o
 * trabalhador cancela o prazo pendente, e aqui o desligamento só acontece com a casa vazia.
 */
function agendarFim() {
  emAndamento = Math.max(0, emAndamento - 1);
  if (emAndamento > 0) return;
  if (ocioso) clearTimeout(ocioso);
  ocioso = setTimeout(() => {
    ocioso = null;
    // Segunda conferência: entre marcar e disparar, outro trabalho pode ter começado.
    if (emAndamento > 0) return;
    const t = trabalhador;
    trabalhador = null;
    void t?.then((w) => w.terminate()).catch(() => undefined);
  }, OCIOSO_MS);
  ocioso.unref();
}

/** Largura e altura de PNG ou JPEG lidas do cabeçalho; null nos outros formatos. */
export function dimensoes(img: Buffer): { largura: number; altura: number } | null {
  if (img.length > 24 && img.readUInt32BE(0) === 0x89504e47) return { largura: img.readUInt32BE(16), altura: img.readUInt32BE(20) };
  if (img[0] === 0xff && img[1] === 0xd8) {
    let i = 2;
    while (i + 9 < img.length) {
      if (img[i] !== 0xff) { i++; continue; }
      const m = img[i + 1]!;
      // SOF0 a SOF15, menos DHT (C4), JPG (C8) e DAC (CC): é ali que estão as dimensões.
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { altura: img.readUInt16BE(i + 5), largura: img.readUInt16BE(i + 7) };
      i += 2 + img.readUInt16BE(i + 2);
    }
  }
  return null;
}

const GRAUS = 180 / Math.PI;

/**
 * Lê uma página com a inclinação corrigida. O endireitamento é do próprio Tesseract (Leptonica, já
 * dentro do app): ele mede o ângulo das linhas e gira a imagem antes de ler; abaixo de ~0,3° não gira.
 */
async function lerPagina(w: Trabalhador, img: Buffer): Promise<{ texto: string; pagina: PaginaOcr }> {
  const { data } = await w.recognize(img, { rotateAuto: true }, { text: true, blocks: true });
  const palavras: PalavraOcr[] = [];
  for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) for (const x of l.words) {
    const t = x.text.trim();
    if (t) palavras.push([t, x.bbox.x0, x.bbox.y0, x.bbox.x1, x.bbox.y1]);
  }
  const dim = dimensoes(img) ?? {
    largura: Math.max(1, ...palavras.map((x) => x[3])), altura: Math.max(1, ...palavras.map((x) => x[4])),
  };
  return { texto: data.text.trim(), pagina: { ...dim, inclinacao: Math.round((data.rotateRadians ?? 0) * GRAUS * 100) / 100, palavras } };
}

/** Texto e posições de uma ou mais imagens (PNG/JPEG), na ordem. */
export async function reconhecerComPosicoes(imagens: Buffer[]): Promise<{ texto: string; paginas: PaginaOcr[] }> {
  const w = await obterTrabalhador();
  try {
    const textos: string[] = [];
    const paginas: PaginaOcr[] = [];
    for (const img of imagens) {
      const r = await lerPagina(w, img);
      textos.push(r.texto);
      paginas.push(r.pagina);
    }
    return { texto: textos.filter(Boolean).join('\n\n').trim(), paginas };
  } finally {
    agendarFim();
  }
}

/** Texto de uma ou mais imagens (PNG/JPEG), na ordem. */
export async function reconhecer(imagens: Buffer[]): Promise<string> {
  const w = await obterTrabalhador();
  try {
    const partes: string[] = [];
    for (const img of imagens) partes.push((await w.recognize(img, { rotateAuto: true }, { text: true })).data.text.trim());
    return partes.filter(Boolean).join('\n\n').trim();
  } finally {
    agendarFim();
  }
}

/**
 * A página endireitada como PNG, sem reconhecer o texto (rápido: só acha as linhas e gira). Com o
 * ângulo já medido no OCR, gira exatamente por ele, para as caixas guardadas caírem no lugar.
 */
export async function endireitar(img: Buffer, inclinacaoGraus?: number): Promise<{ png: Buffer; inclinacao: number }> {
  const w = await obterTrabalhador();
  try {
    const opcoes = inclinacaoGraus === undefined ? { rotateAuto: true } : { rotateRadians: inclinacaoGraus / GRAUS };
    const { data } = await w.recognize(img, opcoes, { text: false, imageColor: true });
    const b64 = (data.imageColor ?? '').replace(/^data:image\/\w+;base64,/, '');
    if (!b64) throw new Error('O OCR não devolveu a imagem da página.');
    return { png: Buffer.from(b64, 'base64'), inclinacao: Math.round((data.rotateRadians ?? 0) * GRAUS * 100) / 100 };
  } finally {
    agendarFim();
  }
}

const EH_IMAGEM = /^image\/(png|jpe?g|bmp|tiff|webp)$/i;

/** As páginas do arquivo como imagem: a própria imagem, ou as imagens das páginas do PDF. */
export async function paginasDoArquivo(dados: Buffer, mime: string): Promise<Buffer[]> {
  const ehPdf = dados.subarray(0, 5).toString('latin1') === '%PDF-';
  return ehPdf ? imagensDoPdf(dados) : EH_IMAGEM.test(mime) ? [dados] : [];
}

/** OCR do arquivo com as posições: imagem direto; PDF pelas imagens das páginas. */
export async function ocrComPosicoes(dados: Buffer, mime: string): Promise<{ texto: string; paginas: PaginaOcr[] }> {
  const imagens = await paginasDoArquivo(dados, mime);
  if (!imagens.length) return { texto: '', paginas: [] };
  return reconhecerComPosicoes(imagens);
}

/** OCR do arquivo: imagem direto; PDF pelas imagens das páginas. */
export async function ocrDoArquivo(dados: Buffer, mime: string): Promise<string> {
  return (await ocrComPosicoes(dados, mime)).texto;
}
