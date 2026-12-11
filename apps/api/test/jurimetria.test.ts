import { describe, expect, it } from 'vitest';
import {
  analisarPerdaPorCaso, calcularValorEsperado, type CasoEncerrado, estimarChanceExito,
  extrairPedidosFrequentes, intervaloWilson95, montarPainelSocio, resumoDias, resumirAmostraDatajud,
} from '../src/relatorios/jurimetria.js';

describe('jurimetria: tempo esperado e amostra do DataJud (435)', () => {
  it('marca amostra pequena como sem base e calcula mediana/quartis quando há >= 5 casos', () => {
    expect(resumoDias([100, 200, 300]).temBase).toBe(false);
    const r = resumoDias([60, 120, 180, 240, 300]);
    expect(r).toMatchObject({ n: 5, temBase: true, mediaDias: 180, medianaDias: 180, p25Dias: 120, p75Dias: 240, menorDias: 60, maiorDias: 300 });
  });

  it('resume amostra externa do DataJud usando dataAjuizamento até a primeira sentença', () => {
    const r = resumirAmostraDatajud([
      { dataAjuizamento: '20260101000000', movimentos: [{ codigo: 193, nome: 'Julgamento', dataHora: '2026-04-11T12:00:00Z' }] },
      { dataAjuizamento: '20260101000000', movimentos: [{ codigo: 26, nome: 'Distribuição', dataHora: '2026-01-02T12:00:00Z' }] },
    ], 1);
    expect(r.processosConsultados).toBe(2);
    expect(r.comSentenca).toBe(1);
    expect(r.temBase).toBe(true);
    expect(r.medianaDias).toBeGreaterThanOrEqual(99);
  });
});

describe('jurimetria: perfil do juízo (436)', () => {
  it('conta exigências antes da sentença por processo distinto e ignora pós-sentença', () => {
    const pedidos = extrairPedidosFrequentes([
      { processoId: 'p1', descricao: 'Intime-se a parte autora para emendar a inicial', ehAntesSentenca: true },
      { processoId: 'p1', descricao: 'Determino emenda a petição inicial', ehAntesSentenca: true },
      { processoId: 'p2', descricao: 'Especifiquem as partes as provas que pretendem produzir', ehAntesSentenca: true },
      { processoId: 'p2', descricao: 'Emenda da inicial após sentença (ignorado)', ehAntesSentenca: false },
    ]);
    expect(pedidos).toEqual([
      { pedido: 'Emenda da inicial', processos: 1 },
      { pedido: 'Especificação de provas', processos: 1 },
    ]);
  });
});

describe('jurimetria: chance de êxito e valor esperado (437 e 438)', () => {
  it('recusa estimar com menos de 5 casos (sem inventar número)', () => {
    const poucos: CasoEncerrado[] = [
      { area: 'civel', classe: 'Cobrança', vara: '1ª Vara', desfecho: 'favoravel' },
      { area: 'civel', classe: 'Cobrança', vara: '1ª Vara', desfecho: 'desfavoravel' },
    ];
    const ex = estimarChanceExito(poucos, { area: 'civel', classe: 'Cobrança', vara: '1ª Vara' });
    expect(ex.temBase).toBe(false);
    expect(ex.estimativaPct).toBeNull();
    expect(ex.aviso).toContain('Sem base suficiente');

    const ve = calcularValorEsperado(50_000, ex, 3_000);
    expect(ve.temBase).toBe(false);
    expect(ve.valorEsperado).toBeNull();
  });

  it('calcula intervalo de Wilson 95% e valor esperado quando há >= 5 casos', () => {
    const w = intervaloWilson95(8, 10);
    expect(w.estimativa).toBe(80);
    expect(w.min).toBeGreaterThan(45);
    expect(w.max).toBeLessThan(96);

    const hist: CasoEncerrado[] = Array.from({ length: 10 }, (_, i) => ({
      area: 'civel', classe: 'Cobrança', vara: '1ª Vara', desfecho: i < 8 ? 'favoravel' : 'desfavoravel',
    }));
    const ex = estimarChanceExito(hist, { area: 'civel', classe: 'Cobrança', vara: '1ª Vara' });
    expect(ex.temBase).toBe(true);
    expect(ex.nivel).toBe('vara_classe');
    expect(ex.estimativaPct).toBe(80);

    const ve = calcularValorEsperado(10_000, ex, 2_000);
    expect(ve.temBase).toBe(true);
    expect(ve.valorEsperado).toBe(8_000);
    expect(ve.margemEsperada).toBe(6_000);
    expect(ve.sinal).toBe('favoravel');
  });
});

describe('jurimetria: perdas por pontos (439) e painel do sócio (446)', () => {
  it('identifica casos deficitários e avisa quando não há custo por ponto', () => {
    expect(analisarPerdaPorCaso([], null).temBase).toBe(false);
    const r = analisarPerdaPorCaso([
      { processoId: '1', numeroCnj: '0001', cliente: 'A', area: 'civel', pontos: 30, honorariosRecebidos: 1000 },
      { processoId: '2', numeroCnj: '0002', cliente: 'B', area: 'civel', pontos: 10, honorariosRecebidos: 5000 },
    ], 100);
    expect(r.temBase).toBe(true);
    expect(r.deficitarios).toHaveLength(1);
    expect(r.deficitarios[0]).toMatchObject({ processoId: '1', custoEstimado: 3000, saldo: -2000 });
    expect(r.totalPrejuizo).toBe(2000);
  });

  it('monta os seis números do painel do sócio com variação e motivo', () => {
    const nums = montarPainelSocio({
      carteiraAtiva: 42, carteiraAnterior: 40, entradasMes: 3, encerradosMes: 1,
      prazosCumpridosMes: 10, prazosNoPrazoMes: 9, prazosCumpridosAnt: 8, prazosNoPrazoAnt: 8,
      receitaMes: 30000, receitaAnt: 25000, despesaMes: 15000, despesaAnt: 14000,
      pontosMes: 150, pontosAnt: 140, inadimplenciaAtual: 4000, inadimplenciaAnterior: 5000, titulosVencidos: 2,
    });
    expect(nums).toHaveLength(6);
    expect(nums.find((n) => n.id === 'carteira')).toMatchObject({ atual: 42, diferenca: 2 });
    expect(nums.find((n) => n.id === 'prazos')).toMatchObject({ atual: 90, anterior: 100 });
    expect(nums.find((n) => n.id === 'custo_ponto')).toMatchObject({ atual: 100, anterior: 100 });
  });
});
