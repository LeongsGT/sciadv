// Unidades do bloco Clientes e atendimento: marcos do processo e aviso ao cliente (183), horários
// livres (187), NPS (185) e datas (186). Sem banco.
import { describe, expect, it } from 'vitest';
import { calcularNps, diasAte, horariosLivres, marcoDoAndamento, textoAviso } from '../src/clientes/atendimento.js';

describe('marcos do processo', () => {
  it('reconhece os andamentos que merecem aviso e ignora a rotina', () => {
    const m = (d: string, c?: string) => marcoDoAndamento(d, c)?.marco ?? null;
    expect(m('Julgado procedente o pedido')).toBe('sentenca');
    expect(m('Sentença', 'Julgo parcialmente procedente')).toBe('sentenca');
    expect(m('Homologado o acordo entre as partes')).toBe('acordo');
    expect(m('Transitou em julgado em 01/12/2026')).toBe('transito');
    expect(m('Expedição de alvará de levantamento')).toBe('alvara');
    expect(m('Audiência de conciliação designada para 15/12/2026')).toBe('audiencia');
    expect(m('Tutela de urgência deferida')).toBe('liminar');
    expect(m('Acórdão: negaram provimento ao recurso')).toBe('acordao');
    expect(m('Conclusos para despacho')).toBeNull();
    expect(m('Juntada de petição')).toBeNull();
    expect(m('Publicado o despacho')).toBeNull();
    expect(marcoDoAndamento('Julgado improcedente')!.nps).toBe(true);
  });

  it('texto do aviso em linguagem simples', () => {
    const t = textoAviso('sentenca', { cliente: 'Marcos Pereira', numero: '0001234-56.2026.8.13.0024', data: '2026-12-01', descricao: 'Julgado procedente o pedido', escritorio: 'Andrade & Lima' });
    expect(t).toContain('Olá, Marcos.');
    expect(t).toContain('processo nº 0001234-56.2026.8.13.0024 (01/12/2026)');
    expect(t).toContain('Saiu a sentença');
    expect(t.endsWith('Andrade & Lima')).toBe(true);
  });
});

describe('horários livres', () => {
  const cfg = { duracaoMin: 60, diasSemana: [1, 2, 3, 4, 5], horaInicio: '09:00', horaFim: '12:00', antecedenciaHoras: 24, janelaDias: 7 };
  it('dias úteis, sem conflito, respeitando a antecedência e os feriados', () => {
    // 2026-12-03 é quinta. Antecedência de 24h a partir das 10:30 de quinta.
    const livres = horariosLivres(cfg, [{ inicio: '2026-12-07T09:30', fim: '2026-12-07T10:15' }], '2026-12-03T10:30', ['2026-12-08']);
    expect(livres.slice(0, 4)).toEqual(['2026-12-04T11:00', '2026-12-07T11:00', '2026-12-09T09:00', '2026-12-09T10:00']);
    expect(livres.some((x) => x.startsWith('2026-12-05') || x.startsWith('2026-12-06') || x.startsWith('2026-12-08'))).toBe(false);
    expect(livres.every((x) => x.slice(11) <= '11:00')).toBe(true);
  });
});

describe('NPS e datas', () => {
  it('NPS = % promotores − % detratores', () => {
    expect(calcularNps([10, 9, 8, 7, 6, 0])).toEqual({ total: 6, promotores: 2, detratores: 2, neutros: 2, nps: 0, media: 6.7 });
    expect(calcularNps([10, 10, 9])).toMatchObject({ nps: 100 });
    expect(calcularNps([])).toMatchObject({ nps: null, media: null });
  });

  it('próximo aniversário, inclusive 29 de fevereiro', () => {
    expect(diasAte('2026-12-03', '1980-12-10')).toEqual({ dias: 7, proxima: '2026-12-10' });
    expect(diasAte('2026-12-03', '1990-12-03')).toEqual({ dias: 0, proxima: '2026-12-03' });
    expect(diasAte('2026-12-03', '1992-01-02')).toEqual({ dias: 30, proxima: '2027-01-02' });
    expect(diasAte('2027-02-20', '2000-02-29')).toEqual({ dias: 8, proxima: '2027-02-28' });
  });
});
