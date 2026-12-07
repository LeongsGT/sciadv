import { describe, expect, it } from 'vitest';
import { ajustarPesos, custoPorPonto, dividirBonus, montarDia, situacao } from '../src/equipe/pontos.js';

// Produtividade por peso (backlog 341 a 347): as contas, sem banco.

describe('meta e situação (342)', () => {
  it('compara com o esperado até aqui, não com a meta do mês inteiro', () => {
    // Dia 5 de 30, meta 300: o esperado até aqui é 50.
    expect(situacao(50, 300, 5, 30)).toMatchObject({ situacao: 'no_caminho', esperado: 50, razao: 1 });
    expect(situacao(20, 300, 5, 30).situacao).toBe('muito_abaixo');
    expect(situacao(44, 300, 5, 30).situacao).toBe('abaixo');
    // 90% do esperado ainda é "no caminho": a faixa é de propósito, para não cobrar por 2 pontos.
    expect(situacao(45, 300, 5, 30).situacao).toBe('no_caminho');
    expect(situacao(60, 300, 5, 30).situacao).toBe('acima');
    expect(situacao(90, 300, 5, 30).situacao).toBe('muito_acima');
    // No fim do mês, o esperado é a meta inteira.
    expect(situacao(300, 300, 30, 30)).toMatchObject({ situacao: 'no_caminho', esperado: 300 });
  });

  it('sem meta não há julgamento', () => {
    expect(situacao(100, null, 10, 30)).toEqual({ situacao: 'sem_meta', esperado: null, razao: null });
    expect(situacao(100, 0, 10, 30).situacao).toBe('sem_meta');
    expect(situacao(100, 300, 10, 0).situacao).toBe('sem_meta');
  });
});

describe('custo por ponto (343)', () => {
  it('divide a despesa paga pelos pontos entregues', () => {
    // R$ 30.000 de despesa e 1500 pontos = 2000 centavos (R$ 20) por ponto.
    expect(custoPorPonto(3_000_000, 1500)).toBe(2000);
    expect(custoPorPonto(1000, 3)).toBeCloseTo(333.33, 2);
  });

  it('sem pontos no período não inventa número', () => {
    expect(custoPorPonto(3_000_000, 0)).toBeNull();
    expect(custoPorPonto(0, 0)).toBeNull();
  });
});

describe('peso contra tempo real (346)', () => {
  const tipos = [
    { tipo: 'Petição simples', pontos: 40, minutosTipicos: 60, amostras: 12, minutosMedianos: 60 },
    { tipo: 'Audiência', pontos: 80, minutosTipicos: 120, amostras: 8, minutosMedianos: 240 },   // leva o dobro do previsto
    { tipo: 'Tarefa nova', pontos: 30, minutosTipicos: null, amostras: 1, minutosMedianos: 30 }, // amostra pequena
  ];

  it('sugere o peso que iguala as pontuações por hora, só com amostra suficiente', () => {
    const r = ajustarPesos(tipos);
    const peticao = r.find((x) => x.tipo === 'Petição simples')!;
    const audiencia = r.find((x) => x.tipo === 'Audiência')!;
    const nova = r.find((x) => x.tipo === 'Tarefa nova')!;
    expect(peticao.pontosPorHoraDoTipo).toBe(40);
    expect(audiencia.pontosPorHoraDoTipo).toBe(20);                 // 80 pontos em 4 horas
    // A audiência está subvalorizada: a sugestão é maior que o peso atual.
    expect(audiencia.sugestao!).toBeGreaterThan(audiencia.pontos);
    expect(audiencia.diferencaPct!).toBeGreaterThan(0);
    // A petição está acima da média do escritório: a sugestão desce.
    expect(peticao.sugestao!).toBeLessThan(peticao.pontos);
    // Uma amostra só não sugere nada.
    expect(nova.sugestao).toBeNull();
    expect(nova.diferencaPct).toBeNull();
  });

  it('sem tempo apontado em lugar nenhum, não há sugestão', () => {
    const r = ajustarPesos([{ tipo: 'A', pontos: 10, minutosTipicos: null, amostras: 0, minutosMedianos: null }]);
    expect(r[0]!.sugestao).toBeNull();
    expect(r[0]!.pontosPorHoraDoEscritorio).toBeNull();
  });
});

describe('o dia que cabe no dia (347)', () => {
  const item = (id: string, pontos: number, inadiavel = false) =>
    ({ tipo: 'tarefa' as const, id, titulo: id, pontos, inadiavel, quando: null });

  it('o inadiável entra sempre; o resto entra até encher', () => {
    const r = montarDia([item('a', 20), item('b', 30), item('c', 25)], 50);
    expect(r.cabe.map((i) => i.id)).toEqual(['a', 'b']);
    expect(r.empurrado.map((i) => i.id)).toEqual(['c']);
    expect(r.usado).toBe(50);
    expect(r.estourou).toBe(false);
  });

  it('prazo de hoje entra mesmo estourando o dia, e isso é dito', () => {
    const r = montarDia([item('tarefa', 30), item('prazo1', 40, true), item('prazo2', 40, true)], 50);
    expect(r.cabe.map((i) => i.id)).toEqual(['prazo1', 'prazo2']);
    expect(r.empurrado.map((i) => i.id)).toEqual(['tarefa']);
    expect(r.usado).toBe(80);
    expect(r.estourou).toBe(true);
  });

  it('dia vazio e item maior que o dia', () => {
    expect(montarDia([], 40)).toMatchObject({ cabe: [], empurrado: [], usado: 0, estourou: false });
    const r = montarDia([item('grande', 100)], 40);
    expect(r.cabe).toEqual([]);
    expect(r.empurrado.map((i) => i.id)).toEqual(['grande']);
  });
});

describe('divisão do bônus (345)', () => {
  const equipe = [
    { usuarioId: 'a', nome: 'Ana', pontos: 600, prazosNoPrazo: 10 },
    { usuarioId: 'b', nome: 'Bruno', pontos: 300, prazosNoPrazo: 10 },
    { usuarioId: 'c', nome: 'Carla', pontos: 100, prazosNoPrazo: 0 },
  ];

  it('mistura pontos e prazos nos pesos escolhidos, e a soma fecha com o total', () => {
    const r = dividirBonus(equipe, 100_000);                       // R$ 1.000,00
    expect(r.reduce((s, x) => s + x.valorCentavos, 0)).toBe(100_000);
    expect(r.find((x) => x.usuarioId === 'a')!.valorCentavos).toBeGreaterThan(r.find((x) => x.usuarioId === 'b')!.valorCentavos);
    expect(r.find((x) => x.usuarioId === 'c')!.valorCentavos).toBeGreaterThan(0);
    // Só pontos: a divisão vira a proporção dos pontos.
    const soPontos = dividirBonus(equipe, 100_000, { pontos: 1, prazos: 0 });
    expect(soPontos.find((x) => x.usuarioId === 'a')!.valorCentavos).toBe(60_000);
  });

  it('o arredondamento sobra para quem tem a maior parte, e a soma nunca escapa', () => {
    const r = dividirBonus([
      { usuarioId: 'a', nome: 'A', pontos: 1, prazosNoPrazo: 0 },
      { usuarioId: 'b', nome: 'B', pontos: 1, prazosNoPrazo: 0 },
      { usuarioId: 'c', nome: 'C', pontos: 1, prazosNoPrazo: 0 },
    ], 1000, { pontos: 1, prazos: 0 });
    expect(r.reduce((s, x) => s + x.valorCentavos, 0)).toBe(1000);
  });

  it('período sem produção nenhuma não divide nada', () => {
    expect(dividirBonus([{ usuarioId: 'a', nome: 'A', pontos: 0, prazosNoPrazo: 0 }], 100_000)).toEqual([]);
    expect(dividirBonus([], 100_000)).toEqual([]);
  });
});
