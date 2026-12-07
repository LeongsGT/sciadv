import { describe, expect, it } from 'vitest';
import {
  assinarConferencia, calcularExito, casarComFolga, conferirAssinatura, escolherValorHora, oQueAplicar,
} from '../src/financeiro/financeiro4.js';
import { calcularCarneLeao, type Faixa, impostoDaBase, resumoDoAno, vencimentoDoDarf } from '../src/financeiro/irpf.js';
import { montarContaDoProcesso, montarPrevisao, montarRentabilidade } from '../src/financeiro/previsao.js';

// Financeiro avançado (backlog 401 a 418): as contas, sem banco.

describe('conciliação com a folga do escritório (402)', () => {
  const item = { data: '2026-03-12', valor: 1500, descricao: 'PIX RECEBIDO' };
  const candidato = (id: string, vencimento: string, valor: number) =>
    ({ id, vencimento, valor, pago: false, pessoa: 'Construtora Horizonte' });

  it('um só candidato dentro da folga casa sozinho, e diz por quê', () => {
    const r = casarComFolga(item, [candidato('a', '2026-03-10', 1500)], { dias: 3, centavos: 0 });
    expect(r).toMatchObject({ lancamentoId: 'a', semDuvida: true, candidatos: 1 });
    expect(r.motivo).toContain('2 dia(s) de diferença');
  });

  it('data exata é dita como exata', () => {
    const r = casarComFolga(item, [candidato('a', '2026-03-12', 1500)], { dias: 3, centavos: 0 });
    expect(r.motivo).toContain('na data exata');
  });

  it('dois candidatos iguais param e devolvem a decisão para a pessoa', () => {
    const r = casarComFolga(item, [candidato('a', '2026-03-10', 1500), candidato('b', '2026-03-13', 1500)], { dias: 3, centavos: 0 });
    expect(r).toMatchObject({ lancamentoId: null, semDuvida: false, candidatos: 2 });
    expect(r.motivo).toContain('seria chute');
  });

  it('a folga de dias é respeitada nos dois sentidos', () => {
    const antes = casarComFolga(item, [candidato('a', '2026-03-09', 1500)], { dias: 3, centavos: 0 });
    expect(antes.lancamentoId).toBe('a');
    const longe = casarComFolga(item, [candidato('a', '2026-03-01', 1500)], { dias: 3, centavos: 0 });
    expect(longe.lancamentoId).toBe(null);
    expect(longe.motivo).toContain('fora da folga de 3 dia(s)');
  });

  it('a folga de centavos cobre a tarifa do boleto', () => {
    const semFolga = casarComFolga(item, [candidato('a', '2026-03-12', 1496.5)], { dias: 3, centavos: 0 });
    expect(semFolga.lancamentoId).toBe(null);
    const comFolga = casarComFolga(item, [candidato('a', '2026-03-12', 1496.5)], { dias: 3, centavos: 500 });
    expect(comFolga.lancamentoId).toBe('a');
    expect(comFolga.motivo).toContain('350 centavo(s) de diferença');
  });

  it('o sinal do extrato não importa: despesa vem negativa', () => {
    const saida = { data: '2026-03-12', valor: -1500, descricao: 'TARIFA' };
    expect(casarComFolga(saida, [candidato('a', '2026-03-12', 1500)], { dias: 0, centavos: 0 }).lancamentoId).toBe('a');
  });

  it('nenhum candidato com o valor diz isso', () => {
    const r = casarComFolga(item, [candidato('a', '2026-03-12', 999)], { dias: 3, centavos: 0 });
    expect(r.motivo).toContain('Nenhum lançamento com este valor');
  });
});

describe('tabela de hora por senioridade e tipo (411)', () => {
  const itens = [
    { senioridade: null, tipoTrabalho: null, valorHora: 300 },
    { senioridade: 'socio' as const, tipoTrabalho: null, valorHora: 600 },
    { senioridade: 'socio' as const, tipoTrabalho: 'audiencia' as const, valorHora: 900 },
    { senioridade: 'estagiario' as const, tipoTrabalho: null, valorHora: 80 },
  ];

  it('a linha mais específica vence', () => {
    expect(escolherValorHora(itens, 'socio', 'audiencia').valorHora).toBe(900);
    expect(escolherValorHora(itens, 'socio', 'consultivo').valorHora).toBe(600);
    expect(escolherValorHora(itens, 'advogado', 'audiencia').valorHora).toBe(300);
    expect(escolherValorHora(itens, 'estagiario', null).valorHora).toBe(80);
  });

  it('o motivo explica a linha escolhida, para a fatura poder justificar', () => {
    expect(escolherValorHora(itens, 'socio', 'audiencia').motivo).toContain('senioridade socio, trabalho audiencia');
    expect(escolherValorHora(itens, 'advogado', null).motivo).toContain('qualquer senioridade');
  });

  it('linha específica que não casa é excluída, e não vale mais que a geral', () => {
    // O erro que isto evita: "sócio em audiência" ganhando da linha geral quando o pedido é sócio
    // no consultivo, porque a senioridade casava e o tipo só "descontava".
    const tabela = [
      { senioridade: null, tipoTrabalho: null, valorHora: 250 },
      { senioridade: 'socio' as const, tipoTrabalho: 'audiencia' as const, valorHora: 900 },
    ];
    expect(escolherValorHora(tabela, 'socio', 'consultivo').valorHora).toBe(250);
    expect(escolherValorHora(tabela, 'socio', 'audiencia').valorHora).toBe(900);
    expect(escolherValorHora(tabela, 'socio', null).valorHora).toBe(250);
  });

  it('tabela sem linha que sirva não inventa valor', () => {
    const so = [{ senioridade: 'socio' as const, tipoTrabalho: null, valorHora: 600 }];
    expect(escolherValorHora(so, 'estagiario', null)).toMatchObject({ valorHora: null });
  });
});

describe('êxito pelo proveito real (412)', () => {
  it('a mesma porcentagem dá valores bem diferentes conforme a base', () => {
    const base = { percentual: 20, valorCausa: 1_000_000, proveitoValor: 400_000, valorFixo: null };
    expect(calcularExito({ ...base, base: 'valor_causa' }).valor).toBe(200_000);
    expect(calcularExito({ ...base, base: 'proveito_real' }).valor).toBe(80_000);
  });

  it('proveito não apurado não vira zero: diz o que fazer', () => {
    const r = calcularExito({ base: 'proveito_real', percentual: 20, valorCausa: 1_000_000, proveitoValor: null, valorFixo: null });
    expect(r.valor).toBe(null);
    expect(r.avisos.join(' ')).toContain('ainda não foi apurado');
  });

  it('avisa quando a base do contrato está longe do proveito real', () => {
    const r = calcularExito({ base: 'valor_causa', percentual: 20, valorCausa: 1_000_000, proveitoValor: 300_000, valorFixo: null });
    expect(r.valor).toBe(200_000);
    expect(r.avisos.join(' ')).toContain('está longe do valor da causa');
  });

  it('valor fixo de êxito não precisa de base', () => {
    const r = calcularExito({ base: 'valor_fixo_exito', percentual: null, valorCausa: null, proveitoValor: null, valorFixo: 50_000 });
    expect(r.valor).toBe(50_000);
  });

  it('contrato de percentual sem percentual preenchido avisa', () => {
    const r = calcularExito({ base: 'valor_causa', percentual: null, valorCausa: 100, proveitoValor: null, valorFixo: null });
    expect(r.valor).toBe(null);
    expect(r.avisos.join(' ')).toContain('percentual não está preenchido');
  });
});

describe('inadimplência com corte combinado (415)', () => {
  const politicas = [
    { id: 'p1', diasAtraso: 10, oQue: 'avisar' as const, texto: null },
    { id: 'p2', diasAtraso: 30, oQue: 'avisar_socio' as const, texto: null },
    { id: 'p3', diasAtraso: 60, oQue: 'suspender_novos' as const, texto: 'Serviço novo volta quando o atraso for quitado.' },
  ];
  const devedor = (dias: number) => ({ pessoaId: 'c1', nome: 'Construtora Horizonte', diasAtraso: dias, valorEmAtraso: 5000 });

  it('aplica só o passo mais grave que o atraso alcançou', () => {
    const r = oQueAplicar([devedor(70)], politicas, new Set());
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ politicaId: 'p3', oQue: 'suspender_novos' });
    expect(r[0]!.recado).toContain('não aceitar serviço novo');
    expect(r[0]!.recado).toContain('Serviço novo volta quando');
  });

  it('o que já foi aplicado não repete; o passo seguinte vem depois', () => {
    const r = oQueAplicar([devedor(70)], politicas, new Set(['c1:p3']));
    expect(r[0]).toMatchObject({ politicaId: 'p2' });
    const nada = oQueAplicar([devedor(70)], politicas, new Set(['c1:p1', 'c1:p2', 'c1:p3']));
    expect(nada).toEqual([]);
  });

  it('atraso menor que o primeiro passo não aplica nada', () => {
    expect(oQueAplicar([devedor(5)], politicas, new Set())).toEqual([]);
  });

  it('o recado traz o dia, o valor e o que foi combinado', () => {
    const r = oQueAplicar([devedor(35)], politicas, new Set())[0]!;
    expect(r.recado).toContain('35 dia(s)');
    expect(r.recado).toContain('R$');
    expect(r.recado).toContain('a partir de 30 dia(s)');
  });
});

describe('conferência mensal assinada (418)', () => {
  const numeros = { receita: 100_000, despesa: 60_000, saldo: 40_000 };

  it('a assinatura é estável para o mesmo conteúdo, em qualquer ordem de chaves', () => {
    const a = assinarConferencia('2026-11-01', numeros, [], 'u1');
    const b = assinarConferencia('2026-11-01', { saldo: 40_000, despesa: 60_000, receita: 100_000 }, [], 'u1');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('mexer num número depois faz a assinatura deixar de fechar', () => {
    const assinatura = assinarConferencia('2026-11-01', numeros, [], 'u1');
    expect(conferirAssinatura('2026-11-01', numeros, [], 'u1', assinatura)).toBe(true);
    expect(conferirAssinatura('2026-11-01', { ...numeros, receita: 100_001 }, [], 'u1', assinatura)).toBe(false);
    // Nem outra pessoa, nem outro mês.
    expect(conferirAssinatura('2026-11-01', numeros, [], 'u2', assinatura)).toBe(false);
    expect(conferirAssinatura('2026-12-01', numeros, [], 'u1', assinatura)).toBe(false);
  });
});

describe('previsão de caixa com o provável (409)', () => {
  const base = {
    inicio: '2027-01', meses: 3, saldoInicial: 10_000,
    certas: [
      { mes: '2027-01', valor: 20_000, natureza: 'receita' as const },
      { mes: '2027-01', valor: 25_000, natureza: 'despesa' as const },
      { mes: '2027-02', valor: 20_000, natureza: 'receita' as const },
      { mes: '2027-02', valor: 25_000, natureza: 'despesa' as const },
      { mes: '2027-03', valor: 20_000, natureza: 'receita' as const },
      { mes: '2027-03', valor: 25_000, natureza: 'despesa' as const },
    ],
    exitos: [], acordos: [], inadimplencia: { taxa: 0, diasMedios: 0 },
  };

  it('o certo e o provável ficam separados, e o acumulado sai dos dois', () => {
    const r = montarPrevisao({
      ...base,
      exitos: [{ mes: '2027-02', valor: 100_000, chance: 60 }],
      acordos: [{ mes: '2027-03', valor: 5_000 }],
    });
    expect(r.meses[0]).toMatchObject({ certoEntra: 20_000, certoSai: 25_000, provavelEntra: 0, saldoCerto: -5_000, acumuladoCerto: 5_000 });
    // 60% de 100 mil entram como expectativa em fevereiro.
    expect(r.meses[1]!.provavelEntra).toBe(60_000);
    expect(r.meses[1]!.saldoComProvavel).toBe(55_000);
    expect(r.meses[2]!.provavelEntra).toBe(5_000);
  });

  it('diz o mês do aperto só com o certo, e que o alívio depende do incerto', () => {
    const r = montarPrevisao({ ...base, exitos: [{ mes: '2027-02', valor: 100_000, chance: 60 }] });
    // Saldo inicial 10 mil, perdendo 5 mil por mês: fica negativo no terceiro.
    expect(r.mesDoAperto).toBe('2027-03');
    expect(r.mesDoApertoComProvavel).toBe(null);
    expect(r.memoria.join(' ')).toContain('depende de êxito e acordo que ainda não aconteceram');
  });

  it('a inadimplência histórica desconta do que entra', () => {
    const r = montarPrevisao({ ...base, inadimplencia: { taxa: 0.2, diasMedios: 25 } });
    expect(r.meses[0]!.descontoInadimplencia).toBe(4_000);
    expect(r.meses[0]!.saldoComProvavel).toBe(-9_000);
    expect(r.memoria.join(' ')).toContain('20%');
  });

  it('inadimplência acima da metade é dita como problema, não como número', () => {
    const r = montarPrevisao({ ...base, inadimplencia: { taxa: 0.6, diasMedios: 40 } });
    expect(r.avisos.join(' ')).toContain('mais da metade');
  });

  it('parcela fora da janela é avisada em vez de somada em silêncio', () => {
    const r = montarPrevisao({ ...base, certas: [...base.certas, { mes: '2028-01', valor: 99_999, natureza: 'receita' as const }] });
    expect(r.avisos.join(' ')).toContain('1 parcela(s) lançada(s) ficam fora da janela');
    expect(r.meses).toHaveLength(3);
  });
});

describe('a conta de cada processo (413)', () => {
  const movimentos = [
    { data: '2027-01-10', descricao: 'Honorário inicial', natureza: 'receita' as const, valor: 10_000, reembolsavel: false, pago: true },
    { data: '2027-02-10', descricao: 'Honorário 2ª parcela', natureza: 'receita' as const, valor: 10_000, reembolsavel: false, pago: false },
    { data: '2027-01-15', descricao: 'Custas iniciais', natureza: 'despesa' as const, valor: 1_200, reembolsavel: true, pago: true },
    { data: '2027-01-20', descricao: 'Correspondente', natureza: 'despesa' as const, valor: 800, reembolsavel: false, pago: true },
  ];

  it('separa o que o cliente devolve do que é custo do escritório', () => {
    const r = montarContaDoProcesso(movimentos, 3_000);
    expect(r).toMatchObject({ recebido: 10_000, aReceber: 10_000, gastoProprio: 800, gastoReembolsavel: 1_200, custoDeHoras: 3_000 });
    // 10.000 − 800 − 3.000: a custa reembolsável não entra.
    expect(r.resultado).toBe(6_200);
    expect(r.margem).toBe(62);
    expect(r.memoria.join(' ')).toContain('o cliente devolve');
  });

  it('processo sem hora apontada é dito otimista, e não exato', () => {
    const r = montarContaDoProcesso(movimentos, 0);
    expect(r.resultado).toBe(9_200);
    expect(r.memoria.join(' ')).toContain('está otimista');
  });

  it('processo sem nada recebido não inventa margem', () => {
    expect(montarContaDoProcesso([], 500).margem).toBe(null);
  });
});

describe('rentabilidade por cliente, área e sócio (414)', () => {
  const linhas = [
    { chave: 'c1', nome: 'Construtora Horizonte', recebido: 100_000, despesaDireta: 5_000, pontos: 2_000, processos: 4 },
    { chave: 'c2', nome: 'Marcos Pereira', recebido: 20_000, despesaDireta: 1_000, pontos: 1_500, processos: 2 },
  ];

  it('o custo em pontos entra e muda a ordem', () => {
    // Custo de R$ 25 por ponto: a Horizonte gasta 50 mil de produção, o Marcos 37,5 mil.
    const r = montarRentabilidade(linhas, 2_500);
    expect(r[0]).toMatchObject({ chave: 'c1', custoDosPontos: 50_000, resultado: 45_000 });
    expect(r[1]).toMatchObject({ chave: 'c2', custoDosPontos: 37_500, resultado: -18_500 });
    expect(r[0]!.recebidoPorPonto).toBe(50);
  });

  it('sem custo por ponto calculado, a coluna fica zerada mas o resultado não mente', () => {
    const r = montarRentabilidade(linhas, null);
    expect(r[0]!.custoDosPontos).toBe(0);
    expect(r[0]!.resultado).toBe(95_000);
  });

  it('cliente sem ponto nenhum não inventa recebido por ponto', () => {
    const r = montarRentabilidade([{ chave: 'x', nome: 'X', recebido: 1_000, despesaDireta: 0, pontos: 0, processos: 1 }], 2_500);
    expect(r[0]!.recebidoPorPonto).toBe(null);
  });
});

describe('carnê-leão e livro-caixa do sócio (417)', () => {
  // A tabela mensal em vigor desde maio de 2025, que é a que o sistema já traz cadastrada.
  const faixas: Faixa[] = [
    { ate: 2428.80, aliquota: 0, deduzir: 0 },
    { ate: 2826.65, aliquota: 7.5, deduzir: 182.16 },
    { ate: 3751.05, aliquota: 15, deduzir: 394.16 },
    { ate: 4664.68, aliquota: 22.5, deduzir: 675.49 },
    { ate: null, aliquota: 27.5, deduzir: 908.73 },
  ];

  it('a faixa é escolhida pela base, e a parcela a deduzir entra', () => {
    expect(impostoDaBase(2000, faixas)).toMatchObject({ aliquota: 0, imposto: 0 });
    // 3000 × 15% − 394,16 = 55,84
    expect(impostoDaBase(3000, faixas)).toMatchObject({ aliquota: 15, imposto: 55.84 });
    // 10.000 × 27,5% − 908,73 = 1.841,27
    expect(impostoDaBase(10_000, faixas)).toMatchObject({ aliquota: 27.5, imposto: 1841.27 });
  });

  it('o imposto nunca fica negativo na borda da faixa', () => {
    expect(impostoDaBase(2428.81, faixas).imposto).toBeGreaterThanOrEqual(0);
  });

  it('o DARF vence no último dia do mês seguinte', () => {
    expect(vencimentoDoDarf('2027-01')).toBe('2027-02-28');
    expect(vencimentoDoDarf('2027-11')).toBe('2027-12-31');
    expect(vencimentoDoDarf('2027-12')).toBe('2028-01-31');
    // Ano bissexto.
    expect(vencimentoDoDarf('2028-01')).toBe('2028-02-29');
  });

  it('só a receita de pessoa física entra no carnê-leão, e a de PJ é avisada', () => {
    const r = calcularCarneLeao({
      mes: '2027-03', faixas, deducaoPorDependente: 189.59, dependentes: 0, previdencia: 0, saldoLivroAnterior: 0,
      lancamentos: [
        { data: '2027-03-05', tipo: 'receita_pf', valor: 8_000 },
        { data: '2027-03-10', tipo: 'receita_pj', valor: 12_000 },
        { data: '2027-03-15', tipo: 'despesa', valor: 2_000, categoria: 'aluguel' },
      ],
    });
    expect(r.receitaPf).toBe(8_000);
    expect(r.receitaPj).toBe(12_000);
    expect(r.base).toBe(6_000);
    expect(r.avisos.join(' ')).toContain('retido na fonte');
  });

  it('o livro-caixa abate só até a receita, e a sobra passa para o mês seguinte', () => {
    const r = calcularCarneLeao({
      mes: '2027-03', faixas, deducaoPorDependente: null, dependentes: 0, previdencia: 0, saldoLivroAnterior: 0,
      lancamentos: [
        { data: '2027-03-05', tipo: 'receita_pf', valor: 3_000 },
        { data: '2027-03-15', tipo: 'despesa', valor: 5_000, categoria: 'aluguel' },
      ],
    });
    expect(r.despesaUsada).toBe(3_000);
    expect(r.saldoLivroParaOMesSeguinte).toBe(2_000);
    expect(r.base).toBe(0);
    expect(r.imposto).toBe(0);
    expect(r.avisos.join(' ')).toContain('vão para o mês seguinte');
  });

  it('dependente e previdência entram nas deduções', () => {
    const r = calcularCarneLeao({
      mes: '2027-03', faixas, deducaoPorDependente: 189.59, dependentes: 2, previdencia: 800, saldoLivroAnterior: 0,
      lancamentos: [{ data: '2027-03-05', tipo: 'receita_pf', valor: 8_000 }],
    });
    expect(r.deducoes).toBe(1179.18);     // 2 × 189,59 + 800
    expect(r.base).toBe(6820.82);
  });

  it('dependente sem a dedução cadastrada avisa, em vez de contar zero em silêncio', () => {
    const r = calcularCarneLeao({
      mes: '2027-03', faixas, deducaoPorDependente: null, dependentes: 2, previdencia: 0, saldoLivroAnterior: 0,
      lancamentos: [{ data: '2027-03-05', tipo: 'receita_pf', valor: 8_000 }],
    });
    expect(r.avisos.join(' ')).toContain('dedução por dependente');
  });

  it('sem a tabela do mês cadastrada, não calcula e diz onde cadastrar', () => {
    const r = calcularCarneLeao({
      mes: '2027-03', faixas: null, deducaoPorDependente: null, dependentes: 0, previdencia: 0, saldoLivroAnterior: 0,
      lancamentos: [{ data: '2027-03-05', tipo: 'receita_pf', valor: 8_000 }],
    });
    expect(r.aliquota).toBe(null);
    expect(r.imposto).toBe(0);
    expect(r.avisos.join(' ')).toContain('não está cadastrada');
    expect(r.avisos.join(' ')).toContain('Imposto do sócio');
  });

  it('o ano inteiro passa o saldo do livro de um mês para o outro', () => {
    const r = resumoDoAno(2027, [
      { data: '2027-01-05', tipo: 'receita_pf', valor: 1_000 },
      { data: '2027-01-15', tipo: 'despesa', valor: 4_000 },
      { data: '2027-02-05', tipo: 'receita_pf', valor: 10_000 },
    ], () => faixas, null, 0);
    // Em janeiro só 1.000 dos 4.000 couberam; os 3.000 restantes abatem em fevereiro.
    expect(r.meses[0]).toMatchObject({ receitaPf: 1_000, base: 0 });
    expect(r.meses[1]!.base).toBe(7_000);
    expect(r.receitaPfAno).toBe(11_000);
    expect(r.impostoAno).toBeGreaterThan(0);
  });
});
