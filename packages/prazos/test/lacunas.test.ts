import { describe, expect, it } from 'vitest';
import { calcularMarcos, calcularPrazo, calcularPrazoHoras, type EventoCalendario, VERSAO_MOTOR } from '../src/index.js';

// Casos que os testes de mutação (backlog 217, pnpm --filter @sciadv/prazos mutacao) mostraram sem
// cobertura: o Stryker alterava o motor nesses pontos e nenhum teste falhava.

const tiradentes: EventoCalendario = { descricao: 'Tiradentes', efeito: 'dia_nao_util', dataInicio: '2026-04-21', dataFim: '2026-04-21' };

describe('datas inválidas são recusadas com o nome do campo', () => {
  it.each([
    ['2026-13-01', /dataPublicacao inválida/],
    ['x2026-03-03', /dataPublicacao inválida/],
    ['2026-03-03x', /dataPublicacao inválida/],
    ['2026-02-30', /dataPublicacao inexistente/],
  ])('%s', (data, erro) => {
    expect(() => calcularPrazo({ dataPublicacao: data, quantidade: 5, unidade: 'dias_uteis', eventos: [] })).toThrow(erro);
  });

  it('disponibilização e eventos do calendário também', () => {
    expect(() => calcularPrazo({ dataDisponibilizacao: '2026-02-31', quantidade: 5, unidade: 'dias_uteis', eventos: [] })).toThrow(/dataDisponibilizacao inexistente/);
    const ruim = (dataInicio: string, dataFim: string): EventoCalendario => ({ descricao: 'Feriado X', efeito: 'dia_nao_util', dataInicio, dataFim });
    expect(() => calcularPrazo({ dataPublicacao: '2026-03-02', quantidade: 5, unidade: 'dias_uteis', eventos: [ruim('2026-3-1', '2026-03-01')] })).toThrow(/evento "Feriado X" dataInicio inválida/);
    expect(() => calcularPrazo({ dataPublicacao: '2026-03-02', quantidade: 5, unidade: 'dias_uteis', eventos: [ruim('2026-03-01', '01/03/2026')] })).toThrow(/evento "Feriado X" dataFim inválida/);
  });
});

describe('avisos do rito', () => {
  const corridos = (rito: 'comum' | 'juizado_especial' | 'juizado_fazenda' | 'trabalhista' | 'penal', unidade: 'dias_uteis' | 'dias_corridos' = 'dias_corridos') =>
    calcularPrazo({ dataPublicacao: '2026-03-02', quantidade: 5, unidade, rito, eventos: [] }).avisos;

  it('dias corridos nos Juizados e na Justiça do Trabalho pedem conferência', () => {
    expect(corridos('juizado_especial')).toEqual([expect.stringMatching(/Juizados os prazos processuais são em dias úteis/)]);
    expect(corridos('juizado_fazenda')).toEqual([expect.stringMatching(/Juizados os prazos processuais são em dias úteis/)]);
    expect(corridos('trabalhista')).toEqual([expect.stringMatching(/Justiça do Trabalho os prazos são em dias úteis/)]);
    expect(corridos('comum')).toEqual([]);
    expect(corridos('trabalhista', 'dias_uteis')).toEqual([]);
  });

  it('penal: dias úteis viram corridos, com os dois avisos; em corridos, só o do recesso', () => {
    const uteis = calcularPrazo({ dataPublicacao: '2026-03-02', quantidade: 5, unidade: 'dias_uteis', rito: 'penal', eventos: [] });
    expect(uteis.unidade).toBe('dias_corridos');
    expect(uteis.avisos).toEqual([expect.stringMatching(/prazos contínuos/), expect.stringMatching(/recesso forense não suspende/)]);
    expect(corridos('penal')).toEqual([expect.stringMatching(/recesso forense não suspende/)]);
  });

  it('sem rito informado, é o comum', () => {
    expect(calcularPrazo({ dataPublicacao: '2026-03-02', quantidade: 5, unidade: 'dias_uteis', eventos: [] }).rito).toBe('comum');
  });
});

describe('penal e feriados', () => {
  it('intimação na véspera de feriado: começa no primeiro dia útil depois dele (Súmula 310/STF)', () => {
    const r = calcularPrazo({ dataPublicacao: '2026-04-20', quantidade: 5, unidade: 'dias_corridos', rito: 'penal', eventos: [tiradentes] });
    expect(r.inicioContagem).toBe('2026-04-22');
    expect(r.vencimento).toBe('2026-04-27'); // 22 a 26 (dom) → segunda 27
  });
});

describe('memória de cálculo', () => {
  it('evento sem id não ganha eventoId; a disponibilização volta no resultado', () => {
    const r = calcularPrazo({ dataDisponibilizacao: '2026-04-16', quantidade: 5, unidade: 'dias_uteis', eventos: [tiradentes] });
    expect(r.dataDisponibilizacao).toBe('2026-04-16');
    expect(r.diasExcluidos.find((d) => d.data === '2026-04-21')).toEqual({ data: '2026-04-21', motivo: 'dia_nao_util', descricao: 'Tiradentes' });
    expect(calcularPrazo({ dataPublicacao: '2026-04-17', quantidade: 5, unidade: 'dias_uteis', eventos: [] }).dataDisponibilizacao).toBeNull();
  });

  it('a versão do motor sai em cada resultado', () => {
    expect(VERSAO_MOTOR).toMatch(/^\d+\.\d+\.\d+$/);
    expect(calcularPrazo({ dataPublicacao: '2026-03-02', quantidade: 1, unidade: 'dias_uteis', eventos: [] }).versaoMotor).toBe(VERSAO_MOTOR);
  });
});

describe('limites de segurança (calendário impossível não trava o servidor)', () => {
  const longo = (efeito: EventoCalendario['efeito'], dataInicio: string, dataFim: string): EventoCalendario => ({ descricao: 'Bloqueio longo', efeito, dataInicio, dataFim });

  it('sem dia útil para publicar ou começar', () => {
    expect(() => calcularPrazo({ dataDisponibilizacao: '2026-03-02', quantidade: 5, unidade: 'dias_uteis', eventos: [longo('dia_nao_util', '2026-03-03', '2030-03-03')] }))
      .toThrow(/Nenhum dia válido encontrado/);
  });

  it('prazo que não termina em 3 anos', () => {
    expect(() => calcularPrazo({ dataPublicacao: '2026-03-02', quantidade: 5, unidade: 'dias_uteis', eventos: [longo('suspensao_prazos', '2026-03-04', '2030-03-04')] }))
      .toThrow(/limite de segurança/);
  });

  it('marco sem dia útil antes do vencimento', () => {
    expect(() => calcularMarcos({ inicioContagem: '2020-01-02', vencimento: '2026-03-02' }, [{ tipo: 'minuta', diasUteisAntes: 1 }], [longo('dia_nao_util', '2021-01-01', '2026-03-01')]))
      .toThrow(/Nenhum dia útil anterior/);
  });
});

describe('prazo em horas: formato e limites', () => {
  it.each(['x2026-03-02T10:00', '2026-03-02T10:00Z', '2026-03-02 10:00'])('recusa "%s"', (inicio) => {
    expect(() => calcularPrazoHoras({ inicio, horas: 24, eventos: [] })).toThrow(/AAAA-MM-DDTHH:MM/);
  });

  it('data inexistente, horas fora de 1 a 720 e fração', () => {
    expect(() => calcularPrazoHoras({ inicio: '2026-02-30T10:00', horas: 24, eventos: [] })).toThrow(/data da intimação inexistente/);
    expect(calcularPrazoHoras({ inicio: '2026-03-02T10:00', horas: 720, eventos: [] }).vencimentoData).toBe('2026-04-01');
    expect(() => calcularPrazoHoras({ inicio: '2026-03-02T10:00', horas: 721, eventos: [] })).toThrow(/entre 1 e 720/);
    expect(() => calcularPrazoHoras({ inicio: '2026-03-02T10:00', horas: 1.5, eventos: [] })).toThrow(/entre 1 e 720/);
  });

  it('minutos com zero à esquerda e virada do dia', () => {
    expect(calcularPrazoHoras({ inicio: '2026-03-02T09:05', horas: 1, eventos: [] })).toMatchObject({ vencimentoData: '2026-03-02', vencimentoHora: '10:05' });
    expect(calcularPrazoHoras({ inicio: '2026-03-02T23:30', horas: 1, eventos: [] })).toMatchObject({ vencimentoData: '2026-03-03', vencimentoHora: '00:30' });
  });
});
