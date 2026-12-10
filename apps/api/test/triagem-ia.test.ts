import { describe, expect, it } from 'vitest';
import { avisoTriagem, ehRuido, triarAndamentos } from '../src/ia/triagem.js';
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
    ['Vista ao autor por 5 dias', null, false],
    ['Vista à parte ré', null, false],
    ['Vista ao Ministério Público', null, false],
    ['Expedição de carta', 'para cumprimento em 10 (dez) dias', false],
    ['Vista à Fazenda Pública', null, false],
    ['Vista ao INSS', null, false],
    ['Remetidos os autos ao Tribunal', null, false],
    ['Remetidos os Autos (outros motivos) para o TRF', null, false],
    ['Remetidos os Autos para Contadoria', null, true],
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
    expect(r).toMatchObject({ ruido: 4, repetidos: 1, cortados: 0 });
    expect(avisoTriagem(r)).toEqual([expect.stringMatching(/^\(4 andamentos de mero expediente/)]);
  });

  it('respeita o máximo', () => {
    const lista = Array.from({ length: 80 }, (_, i) => a('Decisão', `n${i}`));
    const r = triarAndamentos(lista);
    expect(r.mantidos).toHaveLength(40);
    // O que passou do máximo não é chamado de expediente: o aviso diz que ficou de fora sem ser lido.
    expect(r).toMatchObject({ ruido: 0, cortados: 40 });
    expect(avisoTriagem(r)).toEqual([expect.stringMatching(/^\(mais 40 andamentos mais antigos, inclusive relevantes/)]);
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
