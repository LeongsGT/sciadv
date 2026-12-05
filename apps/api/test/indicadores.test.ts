// Testes de unidade dos indicadores e relatórios (backlog 264 e 266 a 268).
import { describe, expect, it } from 'vitest';
import { classificarContingencias, deveEnviar, inicioDaSemana, paraCsv, textoResumoSemanal } from '../src/relatorios/indicadores.js';

describe('contingências pelo CPC 25 (264)', () => {
  it('passivo e ativo, provisão ou valor da causa como estimativa', () => {
    const base = { classe: null, parte_contraria: null, vara: null };
    const r = classificarContingencias([
      { ...base, numero_cnj: 'a', polo: 'passivo', risco: 'provavel', valor_causa: 100_000, valor_provisionado: 40_000 },
      { ...base, numero_cnj: 'b', polo: 'passivo', risco: 'possivel', valor_causa: 20_000, valor_provisionado: null },
      { ...base, numero_cnj: 'c', polo: 'passivo', risco: 'remoto', valor_causa: null, valor_provisionado: null },
      { ...base, numero_cnj: 'd', polo: 'ativo', risco: 'provavel', valor_causa: 5000, valor_provisionado: null },
      { ...base, numero_cnj: 'e', polo: 'passivo', risco: null, valor_causa: 1000, valor_provisionado: null },
    ]);
    expect(r.itens.map((i) => [i.numero_cnj, i.tipo, i.valor, i.estimado, i.tratamento])).toEqual([
      ['a', 'passivo', 40_000, false, 'Provisionar no balanço'],
      ['b', 'passivo', 20_000, true, 'Divulgar em nota explicativa'],
      ['c', 'passivo', 0, true, 'Não divulgar'],
      ['d', 'ativo', 5000, true, 'Divulgar em nota explicativa'],
      ['e', 'passivo', 1000, true, 'Avaliar o risco'],
    ]);
    expect(r.passivo).toEqual({ provavel: { processos: 1, valor: 40_000 }, possivel: { processos: 1, valor: 20_000 }, remoto: { processos: 1, valor: 0 }, semAvaliacao: { processos: 1, valor: 1000 } });
    expect(r.ativo.provavel).toEqual({ processos: 1, valor: 5000 });
  });
});

describe('quando enviar (266 e 269)', () => {
  it('semanal, mensal e trimestral, uma vez por período', () => {
    expect(inicioDaSemana('2026-12-06')).toBe('2026-11-30'); // domingo → segunda anterior
    expect(inicioDaSemana('2026-12-07')).toBe('2026-12-07');
    expect(deveEnviar('semanal', null, '2026-12-04')).toBe(true);
    expect(deveEnviar('semanal', '2026-11-30', '2026-12-04')).toBe(false);
    expect(deveEnviar('semanal', '2026-11-29', '2026-12-04')).toBe(true);
    expect(deveEnviar('mensal', '2026-11-30', '2026-12-01')).toBe(true);
    expect(deveEnviar('mensal', '2026-12-01', '2026-12-31')).toBe(false);
    expect(deveEnviar('trimestral', '2026-10-01', '2026-12-15')).toBe(false);
    expect(deveEnviar('trimestral', '2026-09-30', '2026-10-01')).toBe(true);
    expect(deveEnviar('trimestral', '2026-12-31', '2027-01-02')).toBe(true);
    expect(deveEnviar('nenhuma', null, '2026-12-01')).toBe(false);
  });
});

describe('CSV para BI (268)', () => {
  it('aspas, quebras de linha, nulos, datas e objetos', () => {
    const csv = paraCsv([{ a: 'simples', b: 'com, vírgula', c: null, d: new Date('2026-01-02T03:04:05Z'), e: { x: 1 } }, { a: 'diz "oi"', b: 'linha\nnova', c: 2, d: undefined, e: [1] }]);
    expect(csv).toBe('﻿a,b,c,d,e\r\nsimples,"com, vírgula",,2026-01-02T03:04:05.000Z,"{""x"":1}"\r\n"diz ""oi""","linha\nnova",2,,[1]\r\n');
    expect(paraCsv([], ['x', 'y'])).toBe('﻿x,y\r\n');
  });
});

describe('resumo semanal (267)', () => {
  it('texto com prazos e parados; vazio quando não há nada', () => {
    const r = textoResumoSemanal({ nome: 'Luísa', semana: '2026-12-07', prazos: [{ descricao: 'Contestação', vencimento: '2026-12-09', processo: '0001' }], intimacoes: 2, novosProcessos: 1, parados: [{ numero: '0002', dias: 90, fase: 'Recursal' }], tarefasAtrasadas: 0 });
    expect(r.assunto).toBe('Sua semana: 1 prazo(s), 1 parado(s)');
    expect(r.texto).toContain('- 09/12/2026: Contestação (0001)');
    expect(r.texto).toContain('- 0002: 90 dias, fase Recursal');
    expect(r.vazio).toBe(false);
    expect(textoResumoSemanal({ nome: 'A', semana: '2026-12-07', prazos: [], intimacoes: 0, novosProcessos: 0, parados: [], tarefasAtrasadas: 0 }).vazio).toBe(true);
  });
});
