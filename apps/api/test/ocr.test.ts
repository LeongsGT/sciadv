// OCR de documentos digitalizados (backlog 80): imagem e PDF escaneado, no próprio computador.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { imagensDoPdf, ocrDoArquivo, png } from '../src/documentos/ocr.js';
import { pdfComImagem } from './ambiente.js';

const pasta = join(import.meta.dirname, 'fixtures');
const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

describe('OCR', () => {
  it('monta um PNG válido a partir de pixels', () => {
    const p = png(new Uint8Array([0, 255, 0, 255]), 2, 2, 1);
    expect(p.subarray(1, 4).toString()).toBe('PNG');
  });

  it('lê o texto de uma imagem', async () => {
    const texto = normal(await ocrDoArquivo(readFileSync(join(pasta, 'ocr-teste.png')), 'image/png'));
    expect(texto).toContain('contrato de honorarios');
    expect(texto).toContain('marcos pereira');
  }, 120_000);

  it('lê o texto de um PDF escaneado (só imagem)', async () => {
    const pdf = pdfComImagem(readFileSync(join(pasta, 'ocr-teste.jpg')), 1400, 420);
    expect(await imagensDoPdf(pdf)).toHaveLength(1);
    const texto = normal(await ocrDoArquivo(pdf, 'application/pdf'));
    expect(texto).toContain('vinte por cento');
  }, 120_000);
});
