import { describe, expect, it } from 'vitest';
import { calcularMarcos, calcularPrazo, type EventoCalendario , calcularPrazoHoras } from '../src/index.js';

// Casos iniciais escritos à mão. A suíte de 300+ casos validada por Legal Ops (PRD, M5)
// deve entrar em test/casos/*.json e ser lida por um teste parametrizado.

const tiradentes2026: EventoCalendario = {
  id: 1, descricao: 'Tiradentes', efeito: 'dia_nao_util', dataInicio: '2026-04-21', dataFim: '2026-04-21',
};
const recesso2026: EventoCalendario = {
  id: 2, descricao: 'Recesso forense', efeito: 'suspensao_prazos', dataInicio: '2026-12-20', dataFim: '2027-01-20',
};
const confraternizacao2027: EventoCalendario = {
  id: 3, descricao: 'Confraternização Universal', efeito: 'dia_nao_util', dataInicio: '2027-01-01', dataFim: '2027-01-01',
};

describe('calcularPrazo', () => {
  it('15 dias úteis a partir de disponibilização numa segunda-feira', () => {
    // disp. seg 02/03 → publ. ter 03/03 → início qua 04/03 → 15º dia útil ter 24/03
    const r = calcularPrazo({ dataDisponibilizacao: '2026-03-02', quantidade: 15, unidade: 'dias_uteis', eventos: [] });
    expect(r.dataPublicacao).toBe('2026-03-03');
    expect(r.inicioContagem).toBe('2026-03-04');
    expect(r.vencimento).toBe('2026-03-24');
    expect(r.diasExcluidos.filter((d) => d.motivo === 'fim_de_semana')).toHaveLength(6);
  });

  it('disponibilização na sexta: publicação na segunda', () => {
    const r = calcularPrazo({ dataDisponibilizacao: '2026-05-29', quantidade: 5, unidade: 'dias_uteis', eventos: [] });
    expect(r.dataPublicacao).toBe('2026-06-01');
    expect(r.inicioContagem).toBe('2026-06-02');
  });

  it('feriado no meio do prazo não é contado e aparece na memória de cálculo', () => {
    // disp. qui 16/04 → publ. sex 17/04 → início seg 20/04; 21/04 é feriado → 5º dia útil seg 27/04
    const r = calcularPrazo({ dataDisponibilizacao: '2026-04-16', quantidade: 5, unidade: 'dias_uteis', eventos: [tiradentes2026] });
    expect(r.inicioContagem).toBe('2026-04-20');
    expect(r.vencimento).toBe('2026-04-27');
    expect(r.diasExcluidos).toContainEqual({ data: '2026-04-21', motivo: 'dia_nao_util', descricao: 'Tiradentes', eventoId: 1 });
  });

  it('publicação antes do recesso: a contagem só começa em 21/01', () => {
    // disp. qui 17/12 → publ. sex 18/12 → suspenso de 20/12 a 20/01 → início qui 21/01/2027
    const r = calcularPrazo({
      dataDisponibilizacao: '2026-12-17', quantidade: 5, unidade: 'dias_uteis',
      eventos: [recesso2026, confraternizacao2027],
    });
    expect(r.dataPublicacao).toBe('2026-12-18');
    expect(r.inicioContagem).toBe('2027-01-21');
    expect(r.vencimento).toBe('2027-01-27');
  });

  it('recesso também suspende prazo em dias corridos', () => {
    // publ. 18/12 → início seg 21/12 seria suspenso → começa 21/01; 10 dias corridos → 30/01 (sáb) → seg 01/02
    const r = calcularPrazo({ dataPublicacao: '2026-12-18', quantidade: 10, unidade: 'dias_corridos', eventos: [recesso2026] });
    expect(r.inicioContagem).toBe('2027-01-21');
    expect(r.vencimento).toBe('2027-02-01');
    expect(r.prorrogacoes).toEqual([{ de: '2027-01-30', para: '2027-02-01', motivo: 'vencimento_em_dia_nao_util' }]);
  });

  it('dias corridos com vencimento no sábado são protraídos para segunda', () => {
    // disp. sex 06/03 → publ. seg 09/03 → início ter 10/03; 12 dias corridos → sáb 21/03 → seg 23/03
    const r = calcularPrazo({ dataDisponibilizacao: '2026-03-06', quantidade: 12, unidade: 'dias_corridos', eventos: [] });
    expect(r.vencimento).toBe('2026-03-23');
    expect(r.diasExcluidos).toHaveLength(0);
  });

  it('prazo em dobro conta o dobro de dias úteis', () => {
    // 30 dias úteis a partir de qua 04/03/2026 → ter 14/04/2026 (sem feriados informados)
    const r = calcularPrazo({ dataDisponibilizacao: '2026-03-02', quantidade: 15, unidade: 'dias_uteis', emDobro: true, eventos: [] });
    expect(r.quantidadeEfetiva).toBe(30);
    expect(r.vencimento).toBe('2026-04-14');
  });

  it('indisponibilidade do sistema no último dia prorroga para o próximo dia útil', () => {
    const r = calcularPrazo({
      dataDisponibilizacao: '2026-03-02', quantidade: 15, unidade: 'dias_uteis',
      eventos: [{ descricao: 'PJe fora do ar', efeito: 'indisponibilidade_sistema', dataInicio: '2026-03-24', dataFim: '2026-03-24' }],
    });
    expect(r.vencimento).toBe('2026-03-25');
    expect(r.prorrogacoes[0]).toMatchObject({ motivo: 'indisponibilidade_sistema', de: '2026-03-24' });
  });

  it('indisponibilidade fora do último dia não muda o vencimento', () => {
    const r = calcularPrazo({
      dataDisponibilizacao: '2026-03-02', quantidade: 15, unidade: 'dias_uteis',
      eventos: [{ descricao: 'PJe fora do ar', efeito: 'indisponibilidade_sistema', dataInicio: '2026-03-10', dataFim: '2026-03-10' }],
    });
    expect(r.vencimento).toBe('2026-03-24');
  });

  it('é determinístico', () => {
    const entrada = { dataDisponibilizacao: '2026-04-16', quantidade: 15, unidade: 'dias_uteis' as const, eventos: [tiradentes2026] };
    expect(calcularPrazo(entrada)).toEqual(calcularPrazo(entrada));
  });

  it('recusa entradas inválidas', () => {
    expect(() => calcularPrazo({ dataDisponibilizacao: '2026-02-30', quantidade: 5, unidade: 'dias_uteis', eventos: [] })).toThrow(/inexistente/);
    expect(() => calcularPrazo({ dataDisponibilizacao: '2026-03-02', quantidade: 0, unidade: 'dias_uteis', eventos: [] })).toThrow(/quantidade/);
    expect(() => calcularPrazo({ quantidade: 5, unidade: 'dias_uteis', eventos: [] })).toThrow(/exatamente uma/);
    expect(() => calcularPrazo({ dataPublicacao: '2026-03-02', quantidade: 5, unidade: 'horas', eventos: [] })).toThrow(/horas/);
  });
});

describe('calcularMarcos', () => {
  it('gera D-4, D-2 e D-1 em dias úteis antes do vencimento', () => {
    // vencimento ter 24/03 → D-1 seg 23/03, D-2 sex 20/03, D-4 qua 18/03
    const r = calcularPrazo({ dataDisponibilizacao: '2026-03-02', quantidade: 15, unidade: 'dias_uteis', eventos: [] });
    const marcos = calcularMarcos(r, [
      { tipo: 'minuta', diasUteisAntes: 4 },
      { tipo: 'revisao', diasUteisAntes: 2 },
      { tipo: 'protocolo', diasUteisAntes: 1, horaLimite: '16:00' },
    ], []);
    expect(marcos).toEqual([
      { tipo: 'minuta', data: '2026-03-18' },
      { tipo: 'revisao', data: '2026-03-20' },
      { tipo: 'protocolo', data: '2026-03-23', horaLimite: '16:00' },
    ]);
  });

  it('marco anterior ao início da contagem vai para o próprio início', () => {
    const r = calcularPrazo({ dataDisponibilizacao: '2026-03-02', quantidade: 2, unidade: 'dias_uteis', eventos: [] });
    expect(calcularMarcos(r, [{ tipo: 'minuta', diasUteisAntes: 4 }], [])).toEqual([{ tipo: 'minuta', data: r.inicioContagem }]);
  });

  // Regressão: no penal o prazo corre pelo recesso (CPP, art. 798), então o marco
  // não pode saltar por cima dele. Antes desta correção o marco caía em 18/12/2026,
  // 34 dias antes de um vencimento de 21/01/2027 e fora do próprio prazo.
  it('no penal o marco não salta o recesso, porque o prazo também não salta', () => {
    const recesso = [{ descricao: 'Recesso forense', efeito: 'suspensao_prazos' as const, dataInicio: '2026-12-20', dataFim: '2027-01-20' }];
    const r = calcularPrazo({ dataDisponibilizacao: '2026-12-14', quantidade: 15, unidade: 'dias_corridos', rito: 'penal', eventos: recesso });
    expect(r.vencimento).toBe('2027-01-21');
    expect(r.diasExcluidos.filter((d) => d.motivo === 'suspensao_prazos')).toHaveLength(0);
    expect(calcularMarcos(r, [{ tipo: 'minuta', diasUteisAntes: 1 }], recesso))
      .toEqual([{ tipo: 'minuta', data: '2027-01-20' }]);
  });

  it('fora do penal o marco continua pulando a suspensão', () => {
    const recesso = [{ descricao: 'Recesso forense', efeito: 'suspensao_prazos' as const, dataInicio: '2026-12-20', dataFim: '2027-01-20' }];
    const r = calcularPrazo({ dataDisponibilizacao: '2026-12-14', quantidade: 15, unidade: 'dias_uteis', eventos: recesso });
    expect(r.vencimento).toBe('2027-02-05');
    expect(calcularMarcos(r, [{ tipo: 'minuta', diasUteisAntes: 1 }], recesso))
      .toEqual([{ tipo: 'minuta', data: '2027-02-04' }]);
  });

  it('sem rito informado o comportamento é o de antes', () => {
    const r = calcularPrazo({ dataDisponibilizacao: '2026-03-02', quantidade: 15, unidade: 'dias_uteis', eventos: [] });
    const comRito = calcularMarcos(r, [{ tipo: 'minuta', diasUteisAntes: 4 }], []);
    const semRito = calcularMarcos({ inicioContagem: r.inicioContagem, vencimento: r.vencimento },
      [{ tipo: 'minuta', diasUteisAntes: 4 }], []);
    expect(semRito).toEqual(comRito);
  });
});

describe('ritos (backlog 55)', () => {
  const recesso = [{ descricao: 'Recesso forense', efeito: 'suspensao_prazos' as const, dataInicio: '2026-12-20', dataFim: '2027-01-20' }];

  it('Juizado não aceita prazo em dobro e avisa', () => {
    const r = calcularPrazo({ dataPublicacao: '2026-03-02', quantidade: 10, unidade: 'dias_uteis', emDobro: true, rito: 'juizado_especial', eventos: [] });
    expect(r.quantidadeEfetiva).toBe(10);
    expect(r.avisos[0]).toMatch(/Juizado Especial não há prazo em dobro/);
    const f = calcularPrazo({ dataPublicacao: '2026-03-02', quantidade: 10, unidade: 'dias_uteis', emDobro: true, rito: 'juizado_fazenda', eventos: [] });
    expect(f.quantidadeEfetiva).toBe(10);
    expect(f.avisos[0]).toMatch(/Fazenda/);
  });

  it('comum e trabalhista mantêm o dobro e o recesso', () => {
    const r = calcularPrazo({ dataPublicacao: '2026-12-17', quantidade: 5, unidade: 'dias_uteis', emDobro: true, rito: 'trabalhista', eventos: recesso });
    expect(r.quantidadeEfetiva).toBe(10);
    expect(r.diasExcluidos.some((d) => d.motivo === 'suspensao_prazos')).toBe(true);
  });

  it('penal conta dias corridos, começa no dia útil seguinte e o recesso não suspende', () => {
    // intimação na sexta 06/03/2026: começa segunda 09/03 (Súmula 310), 5 dias corridos → sexta 13/03
    const r = calcularPrazo({ dataPublicacao: '2026-03-06', quantidade: 5, unidade: 'dias_uteis', rito: 'penal', eventos: [] });
    expect(r).toMatchObject({ inicioContagem: '2026-03-09', vencimento: '2026-03-13', unidade: 'dias_corridos' });
    // durante o recesso o prazo corre; vence 26/12 (sábado, no recesso) → primeiro dia útil depois do recesso
    const p = calcularPrazo({ dataPublicacao: '2026-12-18', quantidade: 5, unidade: 'dias_corridos', rito: 'penal', eventos: recesso });
    expect(p.inicioContagem).toBe('2026-12-21');
    expect(p.diasExcluidos).toHaveLength(0);
    expect(p.prorrogacoes[0]).toMatchObject({ de: '2026-12-25' });
    expect(p.vencimento).toBe('2027-01-21');
  });
});

describe('prazo em horas (backlog 59)', () => {
  it('conta minuto a minuto a partir da intimação', () => {
    expect(calcularPrazoHoras({ inicio: '2026-03-02T15:30', horas: 48, eventos: [] })).toMatchObject({ vencimentoData: '2026-03-04', vencimentoHora: '15:30', avisos: [] });
    const fds = calcularPrazoHoras({ inicio: '2026-03-06T10:00', horas: 24, eventos: [] });
    expect(fds).toMatchObject({ vencimentoData: '2026-03-07', vencimentoHora: '10:00' });
    expect(fds.avisos[0]).toMatch(/sem expediente/);
    expect(() => calcularPrazoHoras({ inicio: '2026-03-06', horas: 24, eventos: [] })).toThrow(/hora/);
    expect(() => calcularPrazoHoras({ inicio: '2026-03-06T10:00', horas: 0, eventos: [] })).toThrow(/horas/);
  });

  // Regressão: a expressão regular confere o formato HH:MM, não a faixa. Sem esta
  // checagem "T25:99" passava e o vencimento saía deslocado em silêncio — com 48h a
  // partir de 11/03 devolvia 14/03 02:39 em vez de recusar a entrada.
  it('recusa hora fora da faixa em vez de deslocar o vencimento em silêncio', () => {
    for (const inicio of ['2026-03-11T24:00', '2026-03-11T25:99', '2026-03-11T99:99', '2026-03-11T12:60']) {
      expect(() => calcularPrazoHoras({ inicio, horas: 48, eventos: [] })).toThrow(/inválida/);
    }
    // As bordas válidas seguem aceitas.
    expect(calcularPrazoHoras({ inicio: '2026-03-11T00:00', horas: 48, eventos: [] }))
      .toMatchObject({ vencimentoData: '2026-03-13', vencimentoHora: '00:00' });
    expect(calcularPrazoHoras({ inicio: '2026-03-11T23:59', horas: 48, eventos: [] }))
      .toMatchObject({ vencimentoData: '2026-03-13', vencimentoHora: '23:59' });
  });
});
