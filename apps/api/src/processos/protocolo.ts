// Protocolo eletrônico assistido (backlog 160) e carimbo de páginas por padrão cadastrado (431):
// limites por sistema e preparo dos PDFs. Sem banco.
import { BadRequestException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { carimbosDe, conferirPadrao, type PadraoCarimbo } from './carimbo.js';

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

const sanear = (t: string) => t.normalize('NFC').replace(/[^\x20-\x7e -ÿ]/g, '?');

/**
 * Junta vários PDFs num só para protocolo (backlog 242): primeira página com o índice (cada documento
 * e as páginas onde está) e todas as páginas numeradas no rodapé ("Página N de M").
 */
export async function juntarPdfs(
  itens: { nome: string; pdf: Buffer }[],
  titulo: string,
  /** Padrão de carimbo do escritório (431). Sem ele, vale o rodapé "Página N de M" de sempre. */
  padrao?: PadraoCarimbo,
): Promise<{ pdf: Buffer; indice: { nome: string; de: number; ate: number }[] }> {
  if (!itens.length) throw new BadRequestException('Escolha pelo menos um documento.');
  const { StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(titulo);
  doc.setProducer('SciAdv');
  doc.setCreator('SciAdv');
  const fonte = await doc.embedFont(StandardFonts.Helvetica);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  // Uma página de índice para cada 30 documentos.
  const paginasIndice = Math.ceil(itens.length / 30);
  for (let i = 0; i < paginasIndice; i++) doc.addPage([595.28, 841.89]);
  const indice: { nome: string; de: number; ate: number }[] = [];
  for (const it of itens) {
    let origem: PDFDocument;
    try {
      origem = await PDFDocument.load(it.pdf);
    } catch {
      throw new BadRequestException(`"${it.nome}" não abre como PDF (protegido por senha ou danificado).`);
    }
    const de = doc.getPageCount() + 1;
    for (const p of await doc.copyPages(origem, origem.getPageIndices())) doc.addPage(p);
    indice.push({ nome: it.nome, de, ate: doc.getPageCount() });
  }
  // Índice.
  const paginas = doc.getPages();
  for (let i = 0; i < paginasIndice; i++) {
    const pg = paginas[i]!;
    let y = 790;
    if (i === 0) {
      pg.drawText(sanear(titulo).slice(0, 90), { x: 56, y, size: 14, font: negrito });
      y -= 30;
      pg.drawText('Índice', { x: 56, y, size: 12, font: negrito });
      y -= 22;
    }
    for (const [k, it] of indice.slice(i * 30, (i + 1) * 30).entries()) {
      const n = i * 30 + k + 1;
      pg.drawText(`${n}. ${sanear(it.nome).slice(0, 70)}`, { x: 56, y, size: 10, font: fonte });
      const pags = it.de === it.ate ? `p. ${it.de}` : `p. ${it.de} a ${it.ate}`;
      pg.drawText(pags, { x: 539 - fonte.widthOfTextAtSize(pags, 10), y, size: 10, font: fonte });
      y -= 22;
    }
  }
  // Numeração e carimbo (431). Sem padrão cadastrado, continua o rodapé de sempre: mudar o que já
  // está protocolado em centenas de PDFs porque agora existe cadastro seria troca gratuita.
  if (!padrao) {
    const total = doc.getPageCount();
    for (const [i, pg] of doc.getPages().entries()) {
      const { width } = pg.getSize();
      const rotulo = `Página ${i + 1} de ${total}`;
      pg.drawText(rotulo, { x: width - 36 - fonte.widthOfTextAtSize(rotulo, 8), y: 16, size: 8, font: fonte, color: rgb(0.25, 0.25, 0.25) });
    }
    return { pdf: Buffer.from(await doc.save()), indice };
  }

  const problemas = conferirPadrao(padrao);
  if (problemas.length) throw new BadRequestException(`O padrão de carimbo tem problema: ${problemas.join(' ')}`);

  // As medidas são as da página como o PDF a guarda, e não como o leitor a vê: `drawText` desenha no
  // espaço não rotacionado, então usar a largura e a altura trocadas jogaria o carimbo para fora do
  // papel. Numa página com /Rotate o carimbo acompanha o giro do conteúdo — fica no canto certo do
  // papel, ainda que não seja o canto que o leitor esperaria na tela.
  const medidas = doc.getPages().map((pg) => {
    const { width, height } = pg.getSize();
    return { largura: width, altura: height };
  });

  for (const c of carimbosDe(medidas, padrao)) {
    const pg = doc.getPages()[c.pagina - 1];
    if (!pg) continue;
    const m = medidas[c.pagina - 1]!;
    // O módulo puro decide o texto e qual folha recebe qual número — a parte que erra feio se
    // errar. A posição horizontal é recalculada aqui porque aqui existe a fonte de verdade:
    // `larguraAproximada` serve para quem não a tem, e este não é o caso.
    const largura = fonte.widthOfTextAtSize(c.texto, c.tamanhoFonte);
    const x = padrao.canto.endsWith('_esquerdo') ? padrao.margem
      : padrao.canto.endsWith('_centro') ? (m.largura - largura) / 2
      : m.largura - padrao.margem - largura;
    pg.drawText(c.texto, {
      x: Math.min(Math.max(x, 0), Math.max(m.largura - largura, 0)),
      y: c.y, size: c.tamanhoFonte, font: fonte, color: rgb(0.25, 0.25, 0.25),
    });
  }
  return { pdf: Buffer.from(await doc.save()), indice };
}
