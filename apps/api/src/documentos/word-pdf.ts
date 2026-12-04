import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { PDFDocument, type PDFFont, StandardFonts } from 'pdf-lib';
import { lerZip } from './texto.js';

// Word (.docx) para PDF no próprio app (backlog 168), para assinatura e protocolo. Se o LibreOffice
// estiver instalado no servidor, ele converte (fiel ao original); senão, a conversão própria monta
// o PDF com o texto, os títulos, o negrito, o itálico, o alinhamento e as quebras de página.
// Tabelas saem como parágrafos; imagens, cabeçalho e rodapé do Word não entram.

type Run = { texto: string; negrito: boolean; italico: boolean };
type Paragrafo = { runs: Run[]; alinhamento: 'esquerda' | 'centro' | 'direita' | 'justificado'; titulo: number; quebraAntes: boolean };

const entidades = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const ligado = (rPr: string, tag: string) => new RegExp(`<w:${tag}(?:\\s+w:val="(?!0|false|none)[^"]*")?\\s*/>`).test(rPr);

/** Lê os parágrafos do word/document.xml. */
export function paragrafosDoDocx(dados: Buffer): Paragrafo[] {
  const xml = lerZip(dados).get('word/document.xml')?.toString('utf8');
  if (!xml) throw new Error('O arquivo não parece ser um documento do Word (.docx).');
  const corpo = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? xml;
  const saida: Paragrafo[] = [];
  let quebraPendente = false;
  for (const p of corpo.match(/<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g) ?? []) {
    const pPr = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(p)?.[1] ?? '';
    const jc = /<w:jc w:val="([a-z]+)"/.exec(pPr)?.[1];
    const estilo = /<w:pStyle w:val="([^"]+)"/.exec(pPr)?.[1] ?? '';
    const nivel = /^(?:heading|ttulo|titulo|title)\s*(\d)?$/i.exec(estilo.replace(/[^a-z0-9]/gi, ''));
    const runs: Run[] = [];
    let quebraAntes = quebraPendente || /<w:pageBreakBefore(?:\s+w:val="(?:1|true|on)")?\s*\/>/.test(pPr);
    quebraPendente = false;
    for (const r of p.match(/<w:r[ >][\s\S]*?<\/w:r>/g) ?? []) {
      const rPr = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(r)?.[1] ?? '';
      const negrito = ligado(rPr, 'b');
      const italico = ligado(rPr, 'i');
      for (const pedaco of r.match(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>|<w:tab\/>|<w:br(?:\s[^>]*)?\/>/g) ?? []) {
        if (pedaco.startsWith('<w:tab')) runs.push({ texto: '    ', negrito, italico });
        else if (pedaco.startsWith('<w:br')) {
          if (/w:type="page"/.test(pedaco)) {
            if (runs.length) quebraPendente = true; else quebraAntes = true;
          } else runs.push({ texto: '\n', negrito, italico });
        } else runs.push({ texto: entidades(pedaco.replace(/<[^>]+>/g, '')), negrito, italico });
      }
    }
    saida.push({
      runs,
      alinhamento: jc === 'center' ? 'centro' : jc === 'right' || jc === 'end' ? 'direita' : jc === 'both' || jc === 'distribute' ? 'justificado' : 'esquerda',
      titulo: nivel ? Number(nivel[1] ?? 1) : 0,
      quebraAntes,
    });
  }
  return saida;
}

// As fontes padrão do PDF só têm o alfabeto latino (WinAnsi): o resto vira "?".
const WINANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const seguro = (t: string) => [...t.normalize('NFC')].map((ch) => {
  const c = ch.codePointAt(0)!;
  if (c === 0x09) return '    ';
  if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WINANSI_EXTRA.has(ch)) return ch;
  if (c === 0x2212) return '-';
  return '?';
}).join('');

/** Monta o PDF a partir dos parágrafos (A4, margens de 3 cm à esquerda e em cima e 2 cm nas outras). */
export async function pdfDosParagrafos(paragrafos: Paragrafo[], titulo?: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  if (titulo) doc.setTitle(titulo);
  doc.setProducer('SciAdv');
  const fontes = {
    rr: await doc.embedFont(StandardFonts.TimesRoman), br: await doc.embedFont(StandardFonts.TimesRomanBold),
    ri: await doc.embedFont(StandardFonts.TimesRomanItalic), bi: await doc.embedFont(StandardFonts.TimesRomanBoldItalic),
  };
  const fonteDe = (r: { negrito: boolean; italico: boolean }): PDFFont => (r.negrito ? (r.italico ? fontes.bi : fontes.br) : (r.italico ? fontes.ri : fontes.rr));
  const [L, A] = [595.28, 841.89];
  const [esq, dir, topo, base] = [85, 57, 85, 57];
  const largura = L - esq - dir;
  let pagina = doc.addPage([L, A]);
  let y = A - topo;
  const novaPagina = () => { pagina = doc.addPage([L, A]); y = A - topo; };
  let primeira = true;

  for (const p of paragrafos) {
    if (p.quebraAntes && !primeira) novaPagina();
    primeira = false;
    const tamanho = p.titulo ? Math.max(12, 18 - (p.titulo - 1) * 2) : 12;
    const altura = tamanho * 1.5;
    // Palavras com a fonte de cada uma; "\n" força a quebra de linha.
    type Palavra = { texto: string; fonte: PDFFont; quebra?: boolean };
    const palavras: Palavra[] = [];
    for (const r of p.runs) {
      const fonte = fonteDe({ negrito: r.negrito || p.titulo > 0, italico: r.italico });
      for (const pedaco of seguro(r.texto).split(/(\n| +)/)) {
        if (pedaco === '\n') palavras.push({ texto: '', fonte, quebra: true });
        else if (pedaco.startsWith(' ')) palavras.push({ texto: ' ', fonte });
        else if (pedaco) {
          // Palavra colada na anterior (mudança de negrito no meio): junta como um pedaço só.
          palavras.push({ texto: pedaco, fonte });
        }
      }
    }
    if (!palavras.length) { y -= altura; if (y < base) novaPagina(); continue; }
    // Quebra em linhas.
    type Linha = { itens: Palavra[]; ultima: boolean };
    const linhas: Linha[] = [];
    let atual: Palavra[] = [];
    let usado = 0;
    const w = (x: Palavra) => x.fonte.widthOfTextAtSize(x.texto, tamanho);
    for (const x of palavras) {
      if (x.quebra) { linhas.push({ itens: atual, ultima: true }); atual = []; usado = 0; continue; }
      if (x.texto === ' ' && !atual.length) continue;
      const lx = w(x);
      if (x.texto !== ' ' && usado + lx > largura && atual.length) {
        while (atual.length && atual[atual.length - 1]!.texto === ' ') atual.pop();
        linhas.push({ itens: atual, ultima: false });
        atual = []; usado = 0;
      }
      atual.push(x); usado += lx;
    }
    while (atual.length && atual[atual.length - 1]!.texto === ' ') atual.pop();
    linhas.push({ itens: atual, ultima: true });

    if (p.titulo) y -= tamanho * 0.5;
    for (const linha of linhas) {
      if (y - altura < base) novaPagina();
      y -= altura;
      const total = linha.itens.reduce((s, x) => s + w(x), 0);
      const espacos = linha.itens.filter((x) => x.texto === ' ').length;
      let x = esq;
      let extra = 0;
      if (p.alinhamento === 'centro') x += (largura - total) / 2;
      else if (p.alinhamento === 'direita') x += largura - total;
      else if (p.alinhamento === 'justificado' && !linha.ultima && espacos) extra = (largura - total) / espacos;
      for (const item of linha.itens) {
        if (item.texto !== ' ') pagina.drawText(item.texto, { x, y: y + tamanho * 0.25, size: tamanho, font: item.fonte });
        x += w(item) + (item.texto === ' ' ? extra : 0);
      }
    }
    y -= p.titulo ? tamanho * 0.5 : 6;
  }
  return Buffer.from(await doc.save());
}

const run = promisify(execFile);

/** Caminho do LibreOffice, se houver (SCIADV_SOFFICE ou o lugar padrão da instalação). */
export function caminhoLibreOffice(): string | null {
  const candidatos = [process.env.SCIADV_SOFFICE, 'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe', '/usr/bin/soffice', '/usr/bin/libreoffice',
    '/Applications/LibreOffice.app/Contents/MacOS/soffice'].filter((c): c is string => !!c);
  if (process.env.SCIADV_SOFFICE === 'desligado') return null;
  return candidatos.find((c) => existsSync(c)) ?? null;
}

/**
 * Converte; devolve também como foi convertido, para a tela avisar quando foi a conversão simples.
 * Com `pdfa` (backlog 243), o LibreOffice exporta em PDF/A-2b (fontes embutidas, perfil de cor),
 * o formato que alguns tribunais exigem. Sem LibreOffice não há PDF/A: `pdfa` volta falso.
 */
export async function wordParaPdf(dados: Buffer, nome: string, o: { pdfa?: boolean } = {}): Promise<{ pdf: Buffer; fiel: boolean; pdfa: boolean }> {
  const soffice = caminhoLibreOffice();
  if (soffice) {
    const pasta = mkdtempSync(join(tmpdir(), 'sciadv-pdf-'));
    try {
      const entrada = join(pasta, 'documento.docx');
      writeFileSync(entrada, dados);
      const formato = o.pdfa ? 'pdf:writer_pdf_Export:{"SelectPdfVersion":{"type":"long","value":"2"}}' : 'pdf';
      await run(soffice, ['--headless', '--norestore', `-env:UserInstallation=file:///${pasta.replace(/\\/g, '/')}/perfil`, '--convert-to', formato, '--outdir', pasta, entrada], { timeout: 120_000 });
      return { pdf: readFileSync(join(pasta, 'documento.pdf')), fiel: true, pdfa: Boolean(o.pdfa) };
    } catch {
      // Se o LibreOffice falhar, a conversão própria ainda entrega o texto.
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
  }
  return { pdf: await pdfDosParagrafos(paragrafosDoDocx(dados), nome.replace(/\.docx$/i, '')), fiel: false, pdfa: false };
}
