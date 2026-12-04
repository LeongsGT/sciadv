// Protocolo eletrônico assistido (backlog 160): limites por sistema e preparo dos PDFs. Sem banco.
import { BadRequestException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';

/** Limites por sistema de peticionamento (o escritório ajusta ao que o seu tribunal aceita). */
export const PERFIS_PADRAO: Record<string, { nome: string; limiteMb: number }> = {
  pje: { nome: 'PJe', limiteMb: 10 },
  esaj: { nome: 'eSAJ', limiteMb: 30 },
  eproc: { nome: 'eproc', limiteMb: 11 },
  projudi: { nome: 'Projudi', limiteMb: 10 },
};

/** Divide um PDF em partes de até `limite` bytes (por páginas). Devolve as partes já salvas. */
export async function dividirPdf(dados: Buffer, limite: number): Promise<Buffer[]> {
  if (dados.length <= limite) return [dados];
  const origem = await PDFDocument.load(dados, { ignoreEncryption: false });
  const paginas = origem.getPageCount();
  const montar = async (de: number, ate: number) => {
    const novo = await PDFDocument.create();
    const copias = await novo.copyPages(origem, Array.from({ length: ate - de }, (_, i) => de + i));
    for (const p of copias) novo.addPage(p);
    return Buffer.from(await novo.save());
  };
  const partes: Buffer[] = [];
  const dividir = async (de: number, ate: number): Promise<void> => {
    const pdf = await montar(de, ate);
    if (pdf.length <= limite || ate - de === 1) {
      if (pdf.length > limite) throw new BadRequestException(`A página ${de + 1} sozinha passa do limite do sistema. Reduza a resolução do arquivo.`);
      partes.push(pdf);
      return;
    }
    const meio = de + Math.ceil((ate - de) / 2);
    await dividir(de, meio);
    await dividir(meio, ate);
  };
  // Primeiro chute: o número de partes pelo tamanho; cada parte que ainda passar é dividida ao meio.
  const n = Math.min(paginas, Math.ceil((dados.length / limite) * 1.15));
  const porParte = Math.ceil(paginas / n);
  for (let de = 0; de < paginas; de += porParte) await dividir(de, Math.min(paginas, de + porParte));
  return partes;
}

/** Imagem (JPG ou PNG) em PDF de uma página A4. */
export async function imagemParaPdf(dados: Buffer, mime: string): Promise<Buffer> {
  return imagensParaPdf([{ dados, mime }]);
}

/**
 * Várias imagens num PDF só, uma por página A4 (deitada quando a foto é deitada). Também usada na
 * digitalização pelo celular (backlog 169). Aceita PNG e JPEG; o tipo é conferido pelos bytes.
 */
export async function imagensParaPdf(imagens: { dados: Buffer; mime?: string }[], titulo?: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  if (titulo) doc.setTitle(titulo);
  doc.setProducer('SciAdv');
  for (const { dados } of imagens) {
    const png = dados.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const jpg = dados[0] === 0xff && dados[1] === 0xd8;
    if (!png && !jpg) throw new Error('A imagem precisa ser JPG ou PNG.');
    // Cópia própria: um Buffer pequeno do Node fica dentro de um bloco compartilhado (byteOffset > 0),
    // e o leitor de JPEG da pdf-lib lê o bloco desde o começo.
    const bytes = Uint8Array.from(dados);
    const img = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    const deitada = img.width > img.height;
    const a4 = deitada ? { w: 841.89, h: 595.28 } : { w: 595.28, h: 841.89 };
    const escala = Math.min((a4.w - 40) / img.width, (a4.h - 40) / img.height, 1);
    const pag = doc.addPage([a4.w, a4.h]);
    pag.drawImage(img, { x: (a4.w - img.width * escala) / 2, y: (a4.h - img.height * escala) / 2, width: img.width * escala, height: img.height * escala });
  }
  return Buffer.from(await doc.save());
}
