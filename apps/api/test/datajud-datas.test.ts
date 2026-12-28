import { describe, expect, it } from 'vitest';
import { dataDatajud } from '../src/andamentos/datajud.js';

describe('datas do DataJud', () => {
  it('converte o formato compacto para o horário de Brasília', () => {
    expect(dataDatajud('20231115103000')).toBe('2023-11-15T10:30:00-03:00');
    expect(dataDatajud('20231115')).toBe('2023-11-15T00:00:00-03:00');
  });

  it('deixa de fora a data que não existe no calendário (o Postgres recusaria e travaria a gravação)', () => {
    expect(dataDatajud('20230230')).toBeNull();
    expect(dataDatajud('2023-02-30T10:00:00Z')).toBeNull();
    expect(dataDatajud('20231115250000')).toBeNull();
    expect(dataDatajud('2024-02-29T10:00:00Z')).toBe('2024-02-29T10:00:00Z');
    expect(dataDatajud('texto')).toBeNull();
    expect(dataDatajud(undefined)).toBeNull();
  });
});
