import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';

// OCR de documentos digitalizados (backlog 80): imagens (PNG, JPEG) e PDFs que são só imagem.
// Tudo neste computador (tesseract.js em WebAssembly, idioma português junto do app): o arquivo
// do escritório não sai daqui. Lento (alguns segundos por página): roda em segundo plano.

const MAX_PAGINAS = Number(process.env.SCIADV_OCR_MAX_PAGINAS) || 40;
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

/** Imagens grandes de cada página do PDF (as páginas escaneadas), na ordem. */
export async function imagensDoPdf(dados: Buffer): Promise<Buffer[]> {
  const { getDocumentProxy, getResolvedPDFJS } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(dados));
  const { OPS } = await getResolvedPDFJS();
  const saida: Buffer[] = [];
  for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGINAS); n++) {
    const pagina = await pdf.getPage(n);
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
        if (p) saida.push(p);
      }
    }
  }
  return saida;
}

// --- Reconhecimento ---------------------------------------------------------------------

type Trabalhador = { recognize: (img: Buffer) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> };
let trabalhador: Promise<Trabalhador> | null = null;
let ocioso: NodeJS.Timeout | null = null;

function pastaIdioma(): string {
  const req = createRequire(import.meta.url);
  return join(dirname(req.resolve('@tesseract.js-data/por/package.json')), '4.0.0_best_int');
}

async function obterTrabalhador(): Promise<Trabalhador> {
  if (!trabalhador) {
    trabalhador = (async () => {
      const { createWorker } = await import('tesseract.js');
      // Idioma lido da pasta do app (nunca baixado da internet); nada é gravado em cache.
      return createWorker('por', 1, { langPath: pastaIdioma(), gzip: true, cacheMethod: 'none' }) as unknown as Trabalhador;
    })();
    trabalhador.catch(() => { trabalhador = null; });
  }
  return trabalhador;
}

/** Libera a memória do OCR depois de 2 minutos sem uso. */
function agendarFim() {
  if (ocioso) clearTimeout(ocioso);
  ocioso = setTimeout(() => {
    const t = trabalhador;
    trabalhador = null;
    void t?.then((w) => w.terminate()).catch(() => undefined);
  }, OCIOSO_MS);
  ocioso.unref();
}

/** Texto de uma ou mais imagens (PNG/JPEG), na ordem. */
export async function reconhecer(imagens: Buffer[]): Promise<string> {
  const w = await obterTrabalhador();
  try {
    const partes: string[] = [];
    for (const img of imagens) partes.push((await w.recognize(img)).data.text.trim());
    return partes.filter(Boolean).join('\n\n').trim();
  } finally {
    agendarFim();
  }
}

/** OCR do arquivo: imagem direto; PDF pelas imagens das páginas. */
export async function ocrDoArquivo(dados: Buffer, mime: string): Promise<string> {
  const ehPdf = dados.subarray(0, 5).toString('latin1') === '%PDF-';
  const imagens = ehPdf ? await imagensDoPdf(dados) : /^image\/(png|jpe?g|bmp|tiff|webp)$/i.test(mime) ? [dados] : [];
  if (!imagens.length) return '';
  return reconhecer(imagens);
}
