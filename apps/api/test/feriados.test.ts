// Unidades do catálogo de feriados (backlog 143) e da caixa de intimações (146).
import { describe, expect, it } from 'vitest';
import { dataNoAno, pascoa } from '../src/calendario/datas-moveis.js';
import { numerosCnj, remetenteAceito } from '../src/captura/remetentes.js';

describe('datas móveis', () => {
  it('Páscoa e os feriados que dependem dela', () => {
    expect(['2024', '2025', '2026', '2027', '2028'].map((a) => pascoa(Number(a)))).toEqual(['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2028-04-16']);
    expect(dataNoAno({ dia: null, mes: null, regra: 'carnaval_segunda' }, 2026)).toBe('2026-02-16');
    expect(dataNoAno({ dia: null, mes: null, regra: 'carnaval_terca' }, 2026)).toBe('2026-02-17');
    expect(dataNoAno({ dia: null, mes: null, regra: 'quinta_santa' }, 2026)).toBe('2026-04-02');
    expect(dataNoAno({ dia: null, mes: null, regra: 'corpus_christi' }, 2026)).toBe('2026-06-04');
    expect(dataNoAno({ dia: 9, mes: 7, regra: null }, 2027)).toBe('2027-07-09');
  });
});

describe('caixa de intimações', () => {
  it('remetente aceito por domínio ou endereço exato', () => {
    expect(remetenteAceito('Secretaria@TJMG.jus.br', ['@tjmg.jus.br'])).toBe(true);
    expect(remetenteAceito('vara1@trt3.jus.br', ['trt3.jus.br'])).toBe(true);
    expect(remetenteAceito('x@tjmg.jus.br.golpe.com', ['@tjmg.jus.br'])).toBe(false);
    expect(remetenteAceito('a@b.com', ['c@b.com'])).toBe(false);
    expect(remetenteAceito('c@b.com', ['c@b.com'])).toBe(true);
  });

  it('números CNJ com e sem pontuação, sem repetir', () => {
    expect(numerosCnj('Processo 0001234-56.2026.8.13.0024 e 00012345620268130024; outro 5000001-02.2026.4.01.3800'))
      .toEqual(['00012345620268130024', '50000010220264013800']);
  });
});
