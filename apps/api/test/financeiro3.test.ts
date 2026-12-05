// Testes de unidade do financeiro da terceira rodada (backlog 252, 255, 257, 259 e 260).
import { describe, expect, it } from 'vitest';
import { sugerirConciliacao } from '../src/financeiro/analise.js';
import { ajustarDiaUtil, distribuirLucros, impostosDoMes, lerFaturaCsv, mesDaFatura, riscoInadimplencia } from '../src/financeiro/gestao.js';
import { txidDoLancamento } from '../src/financeiro/pix.js';

describe('impostos (252)', () => {
  it('ajusta sábado e domingo para antes ou depois', () => {
    expect(ajustarDiaUtil('2024-05-25', 'antecipa')).toBe('2024-05-24'); // sábado
    expect(ajustarDiaUtil('2024-05-26', 'prorroga')).toBe('2024-05-27'); // domingo
    expect(ajustarDiaUtil('2024-05-27', 'prorroga')).toBe('2024-05-27');
  });

  it('Simples: DAS no dia 20 do mês seguinte; sem alíquota, nada', () => {
    expect(impostosDoMes({ regime: 'simples', aliquotaSimples: 6 }, '2024-03', 10_000, null)).toEqual([
      { tributo: 'das', nome: 'DAS (Simples Nacional)', base: 10_000, valor: 600, vencimento: '2024-04-22' }, // 20/04/2024 é sábado
    ]);
    expect(impostosDoMes({ regime: 'simples', aliquotaSimples: 0 }, '2024-03', 10_000, null)).toEqual([]);
  });

  it('presumido: PIS, COFINS e ISS no mês; IRPJ e CSLL no fim do trimestre, com o adicional', () => {
    const t = impostosDoMes({ regime: 'presumido', issAliquota: 2 }, '2024-06', 100_000, 250_000);
    const por = Object.fromEntries(t.map((x) => [x.tributo, x]));
    expect(por.pis).toMatchObject({ valor: 650, vencimento: '2024-07-25' });
    expect(por.cofins).toMatchObject({ valor: 3000 });
    expect(por.iss).toMatchObject({ valor: 2000, vencimento: '2024-07-10' });
    // Lucro presumido: 32% de 250.000 = 80.000; IRPJ 15% = 12.000 + adicional 10% de 20.000 = 2.000.
    expect(por.irpj).toMatchObject({ base: 250_000, valor: 14_000, vencimento: '2024-07-31' });
    expect(por.irpj.observacao).toMatch(/adicional/);
    expect(por.csll).toMatchObject({ valor: 7200 });
    expect(impostosDoMes({ regime: 'presumido', issFixoMensal: 350, issDia: 15 }, '2024-05', 1000, null).map((x) => [x.tributo, x.valor, x.vencimento]))
      .toEqual([['pis', 6.5, '2024-06-25'], ['cofins', 30, '2024-06-25'], ['iss', 350, '2024-06-17']]);
    // Dezembro: vence em janeiro do ano seguinte.
    expect(impostosDoMes({ regime: 'presumido' }, '2024-12', 1000, 3000).find((x) => x.tributo === 'csll')?.vencimento).toBe('2025-01-31');
  });
});

describe('risco de inadimplência (257)', () => {
  const hoje = '2024-06-30';
  it('sem histórico, em dia, e com atrasos', () => {
    expect(riscoInadimplencia([], hoje).nivel).toBe('sem_historico');
    expect(riscoInadimplencia([{ vencimento: '2024-08-10', pago_em: null, valor: 100 }], hoje).nivel).toBe('sem_historico');
    const emDia = riscoInadimplencia([1, 2, 3, 4].map((m) => ({ vencimento: `2024-0${m}-10`, pago_em: `2024-0${m}-09`, valor: 500 })), hoje);
    expect(emDia).toMatchObject({ nivel: 'baixo', pontos: 0, pagos: 4, motivo: 'Paga em dia.' });
    const ruim = riscoInadimplencia([
      { vencimento: '2024-01-10', pago_em: '2024-02-20', valor: 500 },
      { vencimento: '2024-02-10', pago_em: '2024-03-15', valor: 500 },
      { vencimento: '2024-04-10', pago_em: null, valor: 500 },
    ], hoje);
    expect(ruim).toMatchObject({ nivel: 'alto', pagosComAtraso: 2, atrasoMedio: 38, vencidos: 1, valorVencido: 500 });
    expect(ruim.motivo).toBe('1 vencida(s) em aberto, a mais antiga há 81 dia(s); 2 de 2 paga(s) com atraso; atraso médio de 38 dia(s)');
    expect(riscoInadimplencia([{ vencimento: '2024-06-20', pago_em: null, valor: 100 }, { vencimento: '2024-05-10', pago_em: '2024-05-10', valor: 100 }], hoje).nivel).toBe('baixo');
  });
});

describe('distribuição de lucros (259)', () => {
  it('reserva, quotas e o centavo que sobra', () => {
    const d = distribuirLucros(10_000, 3_000.01, 10, [{ usuarioId: 'a', nome: 'A', percentual: 33.33 }, { usuarioId: 'b', nome: 'B', percentual: 33.33 }, { usuarioId: 'c', nome: 'C', percentual: 33.34 }]);
    expect(d).toMatchObject({ resultado: 6999.99, reserva: 700, distribuido: 6299.99 });
    expect(d.itens.reduce((s, i) => s + Math.round(i.valor * 100), 0)).toBe(629_999);
    expect(distribuirLucros(100, 200, 0, [{ usuarioId: 'a', nome: 'A', percentual: 100 }])).toMatchObject({ resultado: -100, distribuido: 0, itens: [{ valor: 0 }] });
    expect(() => distribuirLucros(100, 0, 0, [{ usuarioId: 'a', nome: 'A', percentual: 90 }])).toThrow(/100%/);
    expect(() => distribuirLucros(100, 0, 120, [{ usuarioId: 'a', nome: 'A', percentual: 100 }])).toThrow(/reserva/);
  });
});

describe('cartão (260) e PIX (255)', () => {
  it('lê o CSV com ou sem cabeçalho, separado por ; ou ,', () => {
    const itens = lerFaturaCsv('﻿Data;Descrição;Valor\n05/02/2025;LOJA X 2/10;1.234,56\n05/02/2025;LOJA X 2/10;1.234,56\n06/02/2025;ESTORNO;-10,00\nlinha ruim\n');
    expect(itens.map((i) => [i.data, i.valor, i.parcela])).toEqual([['2025-02-05', 1234.56, '2/10'], ['2025-02-05', 1234.56, '2/10'], ['2025-02-06', -10, null]]);
    expect(itens[1]!.chave).toBe(`${itens[0]!.chave}#2`);
    expect(lerFaturaCsv('2025-03-01,Posto,"80.50"').map((i) => i.valor)).toEqual([80.5]);
  });

  it('a compra cai na fatura conforme o fechamento', () => {
    expect(mesDaFatura('2025-02-01', 10)).toBe('2025-02-01'); // fecha em 03/02
    expect(mesDaFatura('2025-02-05', 10)).toBe('2025-03-01');
    expect(mesDaFatura('2025-01-28', 5)).toBe('2025-02-01'); // vence 05/02, fecha 29/01
    expect(mesDaFatura('2025-01-30', 5)).toBe('2025-03-01');
  });

  it('o identificador do PIX no extrato sugere a cobrança mesmo longe do vencimento', () => {
    const id = '0f1e2d3c-4b5a-4968-8776-655443322110';
    const cand = { id, natureza: 'receita' as const, valor: 350, vencimento: '2024-01-10', pago_em: null, valor_pago: null, descricao: 'Honorários', pessoa: 'Fulano' };
    expect(sugerirConciliacao({ data: '2024-04-01', valor: 350, descricao: 'PIX RECEBIDO' }, [cand])).toEqual([]);
    const s = sugerirConciliacao({ data: '2024-04-01', valor: 350, descricao: `PIX RECEBIDO ${txidDoLancamento(id)}` }, [cand]);
    expect(s[0]).toMatchObject({ id, motivo: 'mesmo valor, identificador do PIX da cobrança' });
    expect(txidDoLancamento(id)).toBe('SCIADV0f1e2d3c4b5a4968877');
  });
});
