import { describe, expect, it } from 'vitest';
import { valorPorExtenso } from '../src/financeiro/extenso.js';

describe('valor por extenso', () => {
  it.each([
    [1, 'um real'],
    [0.01, 'um centavo'],
    [0.5, 'cinquenta centavos'],
    [100, 'cem reais'],
    [101, 'cento e um reais'],
    [1000, 'mil reais'],
    [1001, 'mil e um reais'],
    [1100, 'mil e cem reais'],
    [1234.5, 'mil, duzentos e trinta e quatro reais e cinquenta centavos'],
    [2000.99, 'dois mil reais e noventa e nove centavos'],
    [15000, 'quinze mil reais'],
    [215310.05, 'duzentos e quinze mil, trezentos e dez reais e cinco centavos'],
    [1000000, 'um milhão de reais'],
    [2500000, 'dois milhões e quinhentos mil reais'],
  ])('%s → %s', (v, esperado) => {
    expect(valorPorExtenso(v)).toBe(esperado);
  });
});
