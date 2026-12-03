import { degrees, PDFDocument, rgb, StandardFonts } from 'pdf-lib';

// Marca d'água nos PDFs baixados por quem não é sócio (backlog 134): nome de quem baixou e a data,
// na diagonal de cada página e no rodapé. Desestimula repassar o documento e identifica a origem.

/** Só os caracteres que as fontes padrão do PDF (WinAnsi) desenham. */
const latin1 = (t: string) => t.normalize('NFC').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');

/** Devolve o PDF marcado, ou null se não deu (PDF protegido por senha ou danificado). */
export async function marcarPdf(pdf: Buffer, texto: string): Promise<Buffer | null> {
  try {
    const doc = await PDFDocument.load(pdf, { updateMetadata: false });
    const fonte = await doc.embedFont(StandardFonts.Helvetica);
    const t = latin1(texto);
    for (const p of doc.getPages()) {
      const { width, height } = p.getSize();
      const tam = Math.max(10, Math.min(width, height) / 24);
      const largura = fonte.widthOfTextAtSize(t, tam);
      // Diagonal, centralizada.
      const ang = Math.atan2(height, width);
      p.drawText(t, {
        x: width / 2 - (largura / 2) * Math.cos(ang), y: height / 2 - (largura / 2) * Math.sin(ang),
        size: tam, font: fonte, color: rgb(0.55, 0.55, 0.55), opacity: 0.22, rotate: degrees((ang * 180) / Math.PI),
      });
      p.drawText(t, { x: 18, y: 10, size: 7, font: fonte, color: rgb(0.4, 0.4, 0.4), opacity: 0.7 });
    }
    return Buffer.from(await doc.save());
  } catch {
    return null;
  }
}
