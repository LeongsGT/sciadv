// OCR melhor (backlog 426): posições das palavras, busca dentro da foto, tabela lida como tabela e
// página endireitada. As medições usam o OCR de verdade (tesseract.js local), não valores inventados.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { dimensoes, endireitar, png, reconhecerComPosicoes, type PaginaOcr } from '../src/documentos/ocr.js';
import { acharNaFoto, palavrasDoTermo, tabelaParaCsv, tabelasDaPagina, tabelasDoDocumento } from '../src/documentos/ocr-posicoes.js';

const pasta = join(import.meta.dirname, 'fixtures');
const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9 ]/g, '');

/** PNG de 8 bits (cinza, RGB ou RGBA, sem entrelaçamento) para cinza: só para montar imagens de teste. */
function cinzaDoPng(b: Buffer): { px: Uint8Array; l: number; a: number } {
  const l = b.readUInt32BE(16), a = b.readUInt32BE(20), tipo = b[25]!;
  const canais = tipo === 6 ? 4 : tipo === 2 ? 3 : 1;
  const idat: Buffer[] = [];
  for (let i = 8; i < b.length;) {
    const n = b.readUInt32BE(i), t = b.toString('latin1', i + 4, i + 8);
    if (t === 'IDAT') idat.push(b.subarray(i + 8, i + 8 + n));
    i += 12 + n;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const linha = l * canais;
  const out = new Uint8Array(linha * a);
  for (let y = 0; y < a; y++) {
    const f = raw[y * (linha + 1)]!;
    for (let x = 0; x < linha; x++) {
      const v = raw[y * (linha + 1) + 1 + x]!;
      const esq = x >= canais ? out[y * linha + x - canais]! : 0;
      const cima = y ? out[(y - 1) * linha + x]! : 0;
      const diag = y && x >= canais ? out[(y - 1) * linha + x - canais]! : 0;
      const p = esq + cima - diag, pa = Math.abs(p - esq), pb = Math.abs(p - cima), pc = Math.abs(p - diag);
      const pred = [0, esq, cima, (esq + cima) >> 1, pa <= pb && pa <= pc ? esq : pb <= pc ? cima : diag][f]!;
      out[y * linha + x] = (v + pred) & 0xff;
    }
  }
  const px = new Uint8Array(l * a);
  for (let i = 0; i < l * a; i++) px[i] = canais === 1 ? out[i]! : Math.round((out[i * canais]! + out[i * canais + 1]! + out[i * canais + 2]!) / 3);
  return { px, l, a };
}

describe('posições do OCR: regras puras', () => {
  const pagina: PaginaOcr = {
    largura: 1000, altura: 1000, inclinacao: 0,
    palavras: [
      ['Contrato', 100, 50, 260, 80], ['de', 270, 50, 300, 80], ['honorários', 310, 50, 480, 80],
      // Texto corrido: sem vão largo, não é tabela.
      ['O', 100, 120, 115, 150], ['cliente', 125, 120, 230, 150], ['Marcos', 240, 120, 340, 150], ['Pereira', 350, 120, 460, 150], ['contrata.', 470, 120, 600, 150],
      // Tabela de 3 linhas e 3 colunas, uma célula vazia e uma célula de duas palavras.
      ['Parcela', 100, 300, 220, 330], ['Vencimento', 450, 300, 620, 330], ['Valor', 800, 300, 880, 330],
      ['1', 100, 360, 115, 390], ['10/01/2027', 450, 360, 600, 390], ['R$', 800, 360, 840, 390], ['1.000,00', 850, 360, 960, 390],
      ['2', 100, 420, 115, 450], ['R$', 800, 420, 840, 450], ['1.000,00', 850, 420, 960, 450],
    ],
  };

  it('acha o termo com a caixa em % da página, por prefixo e sem acento', () => {
    expect(palavrasDoTermo('"Honorário" e x')).toEqual(['honorario']);
    const a = acharNaFoto([pagina], 'marcos pere');
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ pagina: 1, caixas: [{ x: 24, y: 12, l: 10, a: 3 }, { x: 35, y: 12, l: 11, a: 3 }] });
    expect(a[0]!.trecho).toContain('cliente Marcos Pereira');
    expect(acharNaFoto([pagina, pagina], 'honorarios').map((x) => x.pagina)).toEqual([1, 2]);
    expect(acharNaFoto([pagina], 'inexistente')).toEqual([]);
    expect(acharNaFoto([pagina], '!')).toEqual([]);
    expect(acharNaFoto([pagina, pagina], 'vencimento', 1)).toHaveLength(1);
  });

  it('remonta a tabela pelas colunas e ignora o texto corrido', () => {
    const t = tabelasDaPagina(pagina);
    expect(t).toHaveLength(1);
    expect(t[0]!.linhas).toEqual([
      ['Parcela', 'Vencimento', 'Valor'],
      ['1', '10/01/2027', 'R$ 1.000,00'],
      ['2', '', 'R$ 1.000,00'],
    ]);
    expect(t[0]!.caixa).toEqual({ x: 10, y: 30, l: 86, a: 15 });
    expect(tabelaParaCsv({ linhas: [['a;b', 'c"d'], ['e', '']] })).toBe('"a;b";"c""d"\r\ne;');
    expect(tabelasDoDocumento([{ ...pagina, palavras: pagina.palavras.slice(0, 8) }, pagina]).map((x) => x.pagina)).toEqual([2]);
    expect(tabelasDaPagina({ ...pagina, palavras: pagina.palavras.slice(0, 3) })).toEqual([]);
    // Uma linha só com vão largo não é tabela.
    expect(tabelasDaPagina({ largura: 100, altura: 100, inclinacao: 0, palavras: [['a', 0, 0, 5, 5], ['b', 40, 0, 45, 5], ['c', 0, 10, 5, 15], ['d', 0, 20, 5, 25], ['e', 0, 30, 5, 35]] })).toEqual([]);
  });

  it('lê as dimensões de PNG e JPEG pelo cabeçalho', () => {
    expect(dimensoes(readFileSync(join(pasta, 'ocr-teste.png')))).toEqual({ largura: 1400, altura: 420 });
    expect(dimensoes(readFileSync(join(pasta, 'ocr-teste.jpg')))).toEqual({ largura: 1400, altura: 420 });
    expect(dimensoes(Buffer.from('nada disso'))).toBeNull();
  });
});

describe('OCR com posições, tabela e endireitamento (medidos)', () => {
  const original = readFileSync(join(pasta, 'ocr-teste.png'));

  it('mede a inclinação de uma foto torta, lê o texto e o endireita', async () => {
    // Entorta a página em 3° pelo próprio Tesseract e confere que ele mede de volta. Medido: até ~3,4°
    // a medida bate; a partir de 4° ela falha ou oscila, por isso o limite fica registrado no backlog.
    const torta = (await endireitar(original, 3)).png;
    const r = await reconhecerComPosicoes([torta]);
    expect(normal(r.texto)).toContain('marcos pereira');
    const p = r.paginas[0]!;
    expect(p).toMatchObject({ largura: 1400, altura: 420 });
    expect(Math.abs(p.inclinacao + 3)).toBeLessThan(0.3);
    // As caixas ficam na página endireitada: "Marcos" na segunda linha, à esquerda.
    const marcos = acharNaFoto(r.paginas, 'marcos')[0]!;
    expect(marcos.caixas[0]!.y).toBeGreaterThan(25);
    expect(marcos.caixas[0]!.y).toBeLessThan(60);

    const reta = await endireitar(torta);
    expect(Math.abs(reta.inclinacao + 3)).toBeLessThan(0.3);
    // Medida de novo, a página endireitada sai reta (abaixo de 0,3°).
    const conferida = await reconhecerComPosicoes([reta.png]);
    expect(Math.abs(conferida.paginas[0]!.inclinacao)).toBeLessThan(0.3);
  }, 120_000);

  it('reconhece uma tabela montada com palavras de verdade', async () => {
    const lida = (await reconhecerComPosicoes([original])).paginas[0]!;
    const caixa = (t: string) => lida.palavras.find((w) => normal(w[0]) === t)!;
    const src = cinzaDoPng(original);
    const l = 1400, a = 360;
    const tela = new Uint8Array(l * a).fill(255);
    const colar = (t: string, x: number, y: number) => {
      const [, x0, y0, x1, y1] = caixa(t);
      for (let yy = y0 - 4; yy < y1 + 4; yy++) for (let xx = x0 - 4; xx < x1 + 4; xx++) tela[(y + yy - y0) * l + x + xx - x0] = src.px[yy * src.l + xx]!;
    };
    [['cliente', 'marcos', 'pereira'], ['clausula', 'vinte', 'cento']].forEach((linha, i) => linha.forEach((t, j) => colar(t, 80 + j * 450, 80 + i * 140)));
    const r = await reconhecerComPosicoes([png(tela, l, a, 1)]);
    const tabelas = tabelasDoDocumento(r.paginas);
    expect(tabelas).toHaveLength(1);
    expect(tabelas[0]!.linhas.map((x) => x.map(normal))).toEqual([['cliente', 'marcos', 'pereira'], ['clausula', 'vinte', 'cento']]);
  }, 120_000);
});
