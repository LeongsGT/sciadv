import { describe, expect, it } from 'vitest';
import { ehRuido, triarAndamentos } from '../src/ia/triagem.js';
import { temFallback } from '../src/ia/custo.js';

const a = (descricao: string, complemento: string | null = null, quando = '01/01/2026') => ({ quando, descricao, complemento });

describe('triagem de andamentos antes da IA', () => {
  it.each([
    ['Juntada de Petição', null, true],
    ['Conclusos para despacho', null, false],
    ['Conclusos para Sentença', null, false],
    ['Remetidos os Autos para Contadoria', null, true],
    ['Certidão expedida', null, true],
    ['Expedição de mandado', null, true],
    ['Juntada de Petição', 'Contestação', false],
    ['Recebidos os autos', null, true],
    ['Sentença de procedência', null, false],
    ['Audiência de conciliação designada', '10/03/2026 14:00', false],
    ['Decorrido prazo de RÉU', null, false],
    ['Trânsito em Julgado', null, false],
    ['Ato ordinatório praticado', null, false],
    ['Distribuído por sorteio', null, false],
    ['Algo que as regras não conhecem', null, false],
  ])('%s (%s) é ruído? %s', (descricao, complemento, esperado) => {
    expect(ehRuido({ descricao, complemento })).toBe(esperado);
  });

  it('mantém os mais recentes, tira expediente e repetidos, e conta o que saiu', () => {
    const lista = [
      a('Juntada de Petição', null, '10/01/2026'),
      a('Juntada de Petição', null, '10/01/2026'),
      ...Array.from({ length: 3 }, (_, i) => a('Recebidos os autos', null, `0${i + 1}/01/2026`)),
      a('Juntada de AR', null, '05/12/2025'),
      a('Sentença', 'julgo procedente', '01/12/2025'),
      a('Remessa', null, '30/11/2025'),
    ];
    const r = triarAndamentos(lista, { recentes: 2 });
    expect(r.mantidos.map((x) => x.descricao)).toEqual(['Juntada de Petição', 'Recebidos os autos', 'Sentença']);
    expect(r.omitidos).toBe(lista.length - 3);
  });

  it('respeita o máximo', () => {
    const lista = Array.from({ length: 80 }, (_, i) => a('Decisão', `n${i}`));
    expect(triarAndamentos(lista).mantidos).toHaveLength(40);
  });
});

describe('troca de modelo no servidor só onde existe', () => {
  it.each([
    ['claude-opus-5-5', false, true],
    ['claude-sonnet-5-5', false, true],
    ['claude-haiku-5-5', false, false],
    ['claude-opus-5-5', true, false],
    ['llama-local', true, false],
  ])('%s (local %s) → %s', (modelo, local, esperado) => {
    expect(temFallback(modelo, local)).toBe(esperado);
  });
});
