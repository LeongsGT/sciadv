import { describe, expect, it } from 'vitest';
import { calcularPrescricao, cienciaNoPortal, type EventoCalendario, somarAnosMeses } from '../src/index.js';

// Prescrição, decadência e ciência no portal (backlog 233 e 237). Datas calculadas à mão.

const natal2026: EventoCalendario = { descricao: 'Natal', efeito: 'dia_nao_util', dataInicio: '2026-12-25', dataFim: '2026-12-25' };
const recesso2026: EventoCalendario = { descricao: 'Recesso forense', efeito: 'suspensao_prazos', dataInicio: '2026-12-20', dataFim: '2027-01-20' };
const tiradentes2026: EventoCalendario = { descricao: 'Tiradentes', efeito: 'dia_nao_util', dataInicio: '2026-04-21', dataFim: '2026-04-21' };

describe('somar anos e meses (CC, art. 132, § 3º)', () => {
  it.each([
    ['2020-03-10', 5, 0, '2025-03-10'],
    ['2024-02-29', 3, 0, '2027-03-01'], // 29/02 não existe em 2027: vence no dia seguinte
    ['2024-02-29', 4, 0, '2028-02-29'],
    ['2026-01-31', 0, 1, '2026-03-01'], // 31/02 não existe
    ['2026-11-15', 0, 3, '2027-02-15'],
  ])('%s + %i ano(s) e %i mes(es) = %s', (de, anos, meses, esperado) => {
    expect(somarAnosMeses(de, anos, meses)).toBe(esperado);
  });
});

describe('prescrição', () => {
  it('5 anos vencem no dia de igual número', () => {
    const r = calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2020-03-10', anos: 5, eventos: [] });
    expect(r).toMatchObject({ inicio: '2020-03-10', termo: '2025-03-10', vencimento: '2025-03-10', prorrogadoDe: null, diasSuspensos: 0, avisos: [] });
  });

  it('fim no Natal (sexta) prorroga para segunda e avisa do recesso', () => {
    const r = calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2021-12-25', anos: 5, eventos: [natal2026, recesso2026] });
    expect(r.termo).toBe('2026-12-25');
    expect(r.vencimento).toBe('2026-12-28');
    expect(r.prorrogadoDe).toBe('2026-12-25');
    expect(r.avisos).toEqual([expect.stringMatching(/CC, art\. 132, § 1º/), expect.stringMatching(/recesso forense/)]);
  });

  it('interrupção: recomeça inteiro da data do ato (CC, art. 202)', () => {
    const r = calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2020-01-15', anos: 3, interrupcao: '2021-06-10', eventos: [] });
    expect(r).toMatchObject({ inicio: '2021-06-10', vencimento: '2024-06-10' });
  });

  it('interrupção depois de consumada não reabre; antes do marco é ignorada', () => {
    expect(calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2020-01-15', anos: 3, interrupcao: '2023-02-01', eventos: [] }))
      .toMatchObject({ inicio: '2020-01-15', vencimento: '2023-01-16', avisos: [expect.stringMatching(/já estava consumada/), expect.anything()] });
    expect(calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2020-01-15', anos: 3, interrupcao: '2019-12-01', eventos: [] }).avisos)
      .toEqual([expect.stringMatching(/anterior ao marco/), expect.anything()]);
  });

  it('suspensão de 31 dias empurra o fim; sábado vai para segunda', () => {
    const r = calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2022-01-10', anos: 2, suspensoes: [{ inicio: '2022-05-01', fim: '2022-05-31' }], eventos: [] });
    expect(r).toMatchObject({ diasSuspensos: 31, termo: '2024-02-10', vencimento: '2024-02-12', prorrogadoDe: '2024-02-10' });
  });

  it('suspensão fora do prazo não conta; suspensão que o fim alcança conta', () => {
    expect(calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2022-01-10', anos: 1, suspensoes: [{ inicio: '2021-05-01', fim: '2021-05-31' }], eventos: [] }).diasSuspensos).toBe(0);
    // Fim original 10/01/2023 (terça); a suspensão de 01 a 20/01/2023 está dentro: 10 dias até o fim, que vira 20/01;
    // os outros 10 dias da suspensão também ficam dentro: 20 dias no total, fim em 30/01/2023 (segunda).
    const r = calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2022-01-10', anos: 1, suspensoes: [{ inicio: '2023-01-01', fim: '2023-01-20' }], eventos: [] });
    expect(r).toMatchObject({ diasSuspensos: 20, vencimento: '2023-01-30' });
  });
});

describe('decadência', () => {
  it('120 dias do mandado de segurança; não se interrompe nem se suspende (CC, art. 207)', () => {
    const r = calcularPrescricao({ natureza: 'decadencia', marcoInicial: '2026-03-02', dias: 120, interrupcao: '2026-04-01',
      suspensoes: [{ inicio: '2026-04-01', fim: '2026-04-30' }], eventos: [] });
    expect(r).toMatchObject({ inicio: '2026-03-02', vencimento: '2026-06-30', diasSuspensos: 0 });
    expect(r.avisos).toEqual([expect.stringMatching(/não se interrompe/), expect.stringMatching(/não se suspende/)]);
  });

  it('pede o prazo e datas válidas', () => {
    expect(() => calcularPrescricao({ natureza: 'decadencia', marcoInicial: '2026-03-02', eventos: [] })).toThrow(/anos, meses ou dias/);
    expect(() => calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2026-02-30', anos: 1, eventos: [] })).toThrow(/marcoInicial inexistente/);
    expect(() => calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2026-03-02', anos: 1.5, eventos: [] })).toThrow(/inteiro/);
  });
});

describe('ciência no portal (Lei 11.419/2006, art. 5º)', () => {
  it.each([
    ['2026-03-02', '2026-03-12', null], // segunda + 10 = quinta
    ['2026-03-06', '2026-03-16', null], // sexta + 10 = segunda
    ['2026-04-11', '2026-04-22', '2026-04-21'], // sábado + 10 = Tiradentes: dia útil seguinte
  ])('envio em %s: ciência automática em %s', (envio, ciencia, prorrogado) => {
    const r = cienciaNoPortal({ envio, eventos: [tiradentes2026] });
    expect(r).toMatchObject({ ciencia, motivo: 'tacita', prorrogadoDe: prorrogado });
  });

  it('consulta antes do fim: vale a consulta; consulta no sábado vale na segunda', () => {
    expect(cienciaNoPortal({ envio: '2026-03-02', consulta: '2026-03-04', eventos: [] })).toMatchObject({ ciencia: '2026-03-04', motivo: 'consulta', limiteConsulta: '2026-03-12' });
    expect(cienciaNoPortal({ envio: '2026-03-02', consulta: '2026-03-07', eventos: [] })).toMatchObject({ ciencia: '2026-03-09', motivo: 'consulta', prorrogadoDe: '2026-03-07' });
  });

  it('consulta depois dos 10 dias não muda a ciência automática', () => {
    const r = cienciaNoPortal({ envio: '2026-03-02', consulta: '2026-03-20', eventos: [] });
    expect(r).toMatchObject({ ciencia: '2026-03-12', motivo: 'tacita' });
    expect(r.avisos[0]).toMatch(/depois dos 10 dias/);
    expect(() => cienciaNoPortal({ envio: '2026-03-02', consulta: '2026-03-01', eventos: [] })).toThrow(/antes do envio/);
  });
});

// Casos que os testes de mutação mostraram descobertos (backlog 217 aplicado ao 233 e ao 237).
describe('prescrição: limites e validações', () => {
  const base = { natureza: 'prescricao' as const, marcoInicial: '2022-01-10', anos: 1, eventos: [] };

  it.each([
    [{ anos: -1 }, /anos deve ser um número inteiro/],
    [{ anos: 40000 }, /anos deve ser um número inteiro/],
    [{ meses: 1.5 }, /meses deve ser um número inteiro/],
    [{ dias: -2 }, /dias deve ser um número inteiro/],
    [{ interrupcao: '2022-02-30' }, /interrupcao inexistente/],
    [{ suspensoes: [{ inicio: '2022-13-01', fim: '2022-12-31' }] }, /inicio da suspensão inválida/],
    [{ suspensoes: [{ inicio: '2022-03-01', fim: '2022-02-30' }] }, /fim da suspensão inexistente/],
    [{ suspensoes: [{ inicio: '2022-03-10', fim: '2022-03-01' }] }, /termina antes de começar/],
    [{ eventos: [{ descricao: 'Ruim', efeito: 'dia_nao_util', dataInicio: '2022-1-1', dataFim: '2022-01-01' }] }, /evento "Ruim" dataInicio/],
    [{ eventos: [{ descricao: 'Ruim', efeito: 'dia_nao_util', dataInicio: '2022-01-01', dataFim: '01/01/2022' }] }, /evento "Ruim" dataFim/],
  ])('recusa %o', (extra, erro) => {
    expect(() => calcularPrescricao({ ...base, ...(extra as object) } as never)).toThrow(erro);
  });

  it('interrupção no próprio marco ou no último dia vale', () => {
    expect(calcularPrescricao({ ...base, interrupcao: '2022-01-10' })).toMatchObject({ inicio: '2022-01-10', avisos: [] });
    expect(calcularPrescricao({ ...base, interrupcao: '2023-01-10' })).toMatchObject({ inicio: '2023-01-10', vencimento: '2024-01-10', avisos: [] });
  });

  it('suspensão de um dia conta um; no dia do marco não conta', () => {
    expect(calcularPrescricao({ ...base, suspensoes: [{ inicio: '2022-06-15', fim: '2022-06-15' }] })).toMatchObject({ diasSuspensos: 1, vencimento: '2023-01-11' });
    expect(calcularPrescricao({ ...base, suspensoes: [{ inicio: '2022-01-05', fim: '2022-01-10' }] }).diasSuspensos).toBe(0);
  });

  it('aviso de recesso só quando o vencimento cai dentro da suspensão', () => {
    const susp = (dataInicio: string, dataFim: string, efeito: EventoCalendario['efeito'] = 'suspensao_prazos'): EventoCalendario => ({ descricao: 'Suspensão', efeito, dataInicio, dataFim });
    const venc = (eventos: EventoCalendario[]) => calcularPrescricao({ natureza: 'prescricao', marcoInicial: '2025-06-10', anos: 1, eventos }).avisos;
    expect(venc([susp('2026-06-10', '2026-06-12')])).toEqual([expect.stringMatching(/recesso forense/)]); // vence 10/06/2026, primeiro dia
    expect(venc([susp('2026-06-08', '2026-06-10')])).toEqual([expect.stringMatching(/recesso forense/)]); // último dia
    expect(venc([susp('2026-06-11', '2026-06-20')])).toEqual([]);
    expect(venc([susp('2026-06-01', '2026-06-09')])).toEqual([]);
    expect(venc([susp('2026-06-10', '2026-06-10', 'indisponibilidade_sistema')])).toEqual([]);
  });
});

describe('ciência no portal: limites e validações', () => {
  it('recusa datas inválidas com o nome do campo', () => {
    expect(() => cienciaNoPortal({ envio: '2026-02-30', eventos: [] })).toThrow(/envio inexistente/);
    expect(() => cienciaNoPortal({ envio: '2026-03-02', consulta: '2026-3-5', eventos: [] })).toThrow(/consulta inválida/);
  });

  it('consulta no dia do envio e no último dia valem; em dia útil não prorroga', () => {
    expect(cienciaNoPortal({ envio: '2026-03-02', consulta: '2026-03-02', eventos: [] })).toMatchObject({ ciencia: '2026-03-02', motivo: 'consulta', prorrogadoDe: null, avisos: [] });
    expect(cienciaNoPortal({ envio: '2026-03-02', consulta: '2026-03-12', eventos: [] })).toMatchObject({ ciencia: '2026-03-12', motivo: 'consulta' });
  });

  it('ciência automática em dia útil não tem aviso; prorrogada tem', () => {
    expect(cienciaNoPortal({ envio: '2026-03-02', eventos: [] }).avisos).toEqual([]);
    expect(cienciaNoPortal({ envio: '2026-04-11', eventos: [tiradentes2026] }).avisos).toEqual([expect.stringMatching(/primeiro dia útil seguinte/)]);
  });
});
