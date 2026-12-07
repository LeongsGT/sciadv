import { describe, expect, it } from 'vitest';
import { encargosDoAtraso, gerarParcelas, situacao, somarMeses } from '../src/areas/acordos.js';
import { calcularDebito, devidoNoMes, revisar, vencimentoNoMes } from '../src/areas/alimentos.js';
import { calcularCustas, conferirPiso, faixaVigente } from '../src/areas/custas.js';
import { casa, lerLinhas, mapearColunas, normalizar, sugerirRegras, triar } from '../src/areas/massificado.js';
import { atestado, fracaoLivramento, fracaoProgressao, prazosDaPrisao } from '../src/areas/penal.js';
import {
  calcularRmi, carencia, idadeEm, idadeProgressivaMeses, parcelasAtrasadas, periodosUnidos,
  pontosExigidos, regras, tempoContribuicao, type Vinculo,
} from '../src/areas/previdenciario.js';
import { anosCompletos, avos, calcularAdicional, calcularHorasExtras, calcularRescisao, diasAviso, inicioAquisitivo } from '../src/areas/trabalhista.js';

// Áreas do direito (backlog 361 a 385): os motores de cálculo, sem banco.
//
// Todo caso aqui foi conferido à mão a partir da lei citada no motor. É de propósito que os números
// estejam escritos no teste: se alguém mudar a conta, o teste diz qual caso parou de bater — e não
// só "o total mudou".

const v = (inicio: string, fim: string | null, extra: Partial<Vinculo> = {}): Vinculo =>
  ({ empregador: 'Empresa', inicio, fim, tipo: 'empregado', contaCarencia: true, ...extra });

describe('previdenciário: tempo e carência (361)', () => {
  it('conta as duas pontas do período, como o INSS conta', () => {
    // 01/01/2020 a 31/01/2020 = 31 dias (não 30).
    expect(tempoContribuicao([v('2020-01-01', '2020-01-31')], '2024-01-01').dias).toBe(31);
  });

  it('tempo concomitante conta uma vez só', () => {
    // Dois vínculos no mesmo ano de 2020 inteiro: 366 dias, não 732.
    const dois = [v('2020-01-01', '2020-12-31'), v('2020-01-01', '2020-12-31')];
    expect(tempoContribuicao(dois, '2024-01-01').dias).toBe(366);
    expect(periodosUnidos(dois, '2024-01-01')).toEqual([{ inicio: '2020-01-01', fim: '2020-12-31' }]);
  });

  it('períodos que se encostam viram um só', () => {
    // Termina em 31/01 e o seguinte começa em 01/02: é contínuo.
    expect(periodosUnidos([v('2020-01-01', '2020-01-31'), v('2020-02-01', '2020-02-29')], '2024-01-01'))
      .toEqual([{ inicio: '2020-01-01', fim: '2020-02-29' }]);
  });

  it('vínculo em curso conta até a data da simulação', () => {
    expect(tempoContribuicao([v('2024-01-01', null)], '2024-01-31').dias).toBe(31);
  });

  it('tempo especial entra convertido, e o acréscimo aparece separado', () => {
    // 2020 inteiro (366 dias) com fator 1,4: acréscimo de 0,4 × 366 = 146 dias.
    const t = tempoContribuicao([v('2020-01-01', '2020-12-31', { tipo: 'especial', especialFator: 1.4 })], '2024-01-01');
    expect(t.diasConvertidos).toBe(146);
    expect(t.dias).toBe(366 + 146);
  });

  it('carência conta meses, e o mês com duas contribuições conta uma vez', () => {
    // Jan a mar de 2020 = 3 meses; o segundo vínculo no mesmo período não soma.
    expect(carencia([v('2020-01-15', '2020-03-10'), v('2020-01-01', '2020-02-01')], '2024-01-01')).toBe(3);
  });

  it('vínculo marcado para não contar fica fora da carência, mas conta no tempo', () => {
    const sem = [v('2020-01-01', '2020-12-31', { contaCarencia: false })];
    expect(carencia(sem, '2024-01-01')).toBe(0);
    expect(tempoContribuicao(sem, '2024-01-01').dias).toBe(366);
  });

  it('idade em anos e meses completos', () => {
    expect(idadeEm('1960-05-20', '2025-05-19')).toEqual({ anos: 64, meses: 11 });
    expect(idadeEm('1960-05-20', '2025-05-20')).toEqual({ anos: 65, meses: 0 });
  });
});

describe('previdenciário: as regras da EC 103 (361)', () => {
  it('a tabela de pontos sobe um por ano e para no teto', () => {
    expect(pontosExigidos('f', 2019)).toBe(86);
    expect(pontosExigidos('m', 2019)).toBe(96);
    expect(pontosExigidos('f', 2026)).toBe(93);
    expect(pontosExigidos('m', 2026)).toBe(103);
    expect(pontosExigidos('f', 2040)).toBe(100);     // teto da mulher
    expect(pontosExigidos('m', 2040)).toBe(105);     // teto do homem
  });

  it('a idade mínima progressiva sobe seis meses por ano e para no teto', () => {
    expect(idadeProgressivaMeses('f', 2019)).toBe(56 * 12);
    expect(idadeProgressivaMeses('m', 2019)).toBe(61 * 12);
    expect(idadeProgressivaMeses('m', 2027)).toBe(65 * 12);
    expect(idadeProgressivaMeses('m', 2030)).toBe(65 * 12);
    expect(idadeProgressivaMeses('f', 2031)).toBe(62 * 12);
  });

  it('idade: 65 anos, 20 de contribuição e 180 contribuições para o homem', () => {
    // Nasceu em 1960, contribuiu de 2000 a 2025: 65 anos em 2025 e 25 de contribuição.
    const r = regras({ nascimento: '1960-01-01', sexo: 'm', especie: 'idade' },
      [v('2000-01-01', '2025-06-30')], '2025-06-30');
    const idade = r.find((x) => x.codigo === 'idade')!;
    expect(idade.cumpre).toBe(true);
    expect(idade.exigencias[0]!.exigido).toBe('65 anos');
  });

  it('diz o que falta, com números, quando a regra não fecha', () => {
    const r = regras({ nascimento: '1975-01-01', sexo: 'm', especie: 'idade' },
      [v('2010-01-01', '2025-06-30')], '2025-06-30');
    const idade = r.find((x) => x.codigo === 'idade')!;
    expect(idade.cumpre).toBe(false);
    expect(idade.falta).toContain('65 anos');
    expect(idade.falta).toContain('50 ano(s)');       // a idade que tem hoje
  });

  it('pedágio de 50% só cabe para quem estava a até dois anos do mínimo em 13/11/2019', () => {
    // Homem com 34 anos de contribuição em nov/2019: faltava 1 ano, cabe.
    const perto = regras({ nascimento: '1965-01-01', sexo: 'm', especie: 'contribuicao' },
      [v('1985-11-13', null)], '2026-01-01').find((x) => x.codigo === 'pedagio50')!;
    expect(perto.exigencias[0]!.cumpre).toBe(true);
    // Homem com 20 anos em nov/2019: faltavam 15, não cabe.
    const longe = regras({ nascimento: '1975-01-01', sexo: 'm', especie: 'contribuicao' },
      [v('1999-11-13', null)], '2026-01-01').find((x) => x.codigo === 'pedagio50')!;
    expect(longe.exigencias[0]!.cumpre).toBe(false);
    expect(longe.cumpre).toBe(false);
  });

  it('pedágio de 100% cobra o dobro do que faltava, e tem idade mínima', () => {
    const r = regras({ nascimento: '1965-01-01', sexo: 'm', especie: 'contribuicao' },
      [v('1985-11-13', null)], '2026-01-01').find((x) => x.codigo === 'pedagio100')!;
    expect(r.exigencias[0]!.exigido).toBe('60 anos');
    // Faltava cerca de 1 ano em 2019, então exige cerca de 36 anos.
    expect(r.exigencias[1]!.exigido).toMatch(/^3[56],/);
  });

  it('quem nunca contribuiu antes da reforma não vê os pedágios', () => {
    const r = regras({ nascimento: '1995-01-01', sexo: 'f', especie: 'contribuicao' },
      [v('2021-01-01', null)], '2026-01-01');
    expect(r.some((x) => x.codigo.startsWith('pedagio'))).toBe(false);
  });

  it('a regra rural aparece quando há vínculo rural', () => {
    const r = regras({ nascimento: '1965-01-01', sexo: 'f', especie: 'rural' },
      [v('1990-01-01', null, { tipo: 'rural' })], '2026-01-01').find((x) => x.codigo === 'rural')!;
    expect(r.exigencias[0]!.exigido).toBe('55 anos');
    expect(r.cumpre).toBe(true);
  });
});

describe('previdenciário: RMI e atrasados (362)', () => {
  const salarios = (de: string, ate: string, valor: number) => {
    const r: Record<string, number> = {};
    for (let a = Number(de.slice(0, 4)); a <= Number(ate.slice(0, 4)); a++) {
      for (let m = 1; m <= 12; m++) r[`${a}-${String(m).padStart(2, '0')}`] = valor;
    }
    return r;
  };

  it('média de 100% dos salários desde 07/1994, com coeficiente de 60% mais 2% por ano', () => {
    // Homem, 25 anos de contribuição: 60% + 2% × (25 − 20) = 70%. Salário de 3.000 todo mês.
    const r = calcularRmi({
      sexo: 'm', dib: '2025-01-01', salarios: salarios('2000-01', '2024-12', 3000),
      tempoDias: 25 * 365, salarioMinimo: 1518, tetoInss: 8157.41,
    });
    expect(r.media).toBe(3000);
    expect(r.coeficiente).toBe(70);
    expect(r.rmi).toBe(2100);
    expect(r.limitada).toBe(null);
  });

  it('a mulher parte de 15 anos, não de 20', () => {
    const r = calcularRmi({
      sexo: 'f', dib: '2025-01-01', salarios: salarios('2000-01', '2024-12', 3000),
      tempoDias: 25 * 365, salarioMinimo: 1518, tetoInss: 8157.41,
    });
    expect(r.coeficiente).toBe(80);                 // 60 + 2 × (25 − 15)
    expect(r.rmi).toBe(2400);
  });

  it('o coeficiente para em 100%', () => {
    const r = calcularRmi({
      sexo: 'm', dib: '2025-01-01', salarios: salarios('1995-01', '2024-12', 3000),
      tempoDias: 45 * 365, salarioMinimo: 1518, tetoInss: 8157.41,
    });
    expect(r.coeficiente).toBe(100);
  });

  it('o que vem antes de julho de 1994 fica fora, e o cálculo diz quantos meses', () => {
    const r = calcularRmi({
      sexo: 'm', dib: '2025-01-01', salarios: { '1990-01': 9999, '1994-07': 2000, '1994-08': 2000 },
      tempoDias: 20 * 365, salarioMinimo: 1518, tetoInss: 8157.41,
    });
    expect(r.mesesUsados).toBe(2);
    expect(r.media).toBe(2000);
    expect(r.avisos.join(' ')).toContain('1 mês(es) antes de julho de 1994');
  });

  it('limita ao teto e eleva ao piso, dizendo qual dos dois', () => {
    const alto = calcularRmi({ sexo: 'm', dib: '2025-01-01', salarios: { '2024-01': 50000 }, tempoDias: 20 * 365, salarioMinimo: 1518, tetoInss: 8157.41 });
    expect(alto).toMatchObject({ rmi: 8157.41, limitada: 'teto' });
    const baixo = calcularRmi({ sexo: 'm', dib: '2025-01-01', salarios: { '2024-01': 1000 }, tempoDias: 20 * 365, salarioMinimo: 1518, tetoInss: 8157.41 });
    expect(baixo).toMatchObject({ rmi: 1518, limitada: 'piso' });
  });

  it('sem piso e teto cadastrados, avisa em vez de inventar', () => {
    const r = calcularRmi({ sexo: 'm', dib: '2026-01-01', salarios: { '2025-01': 50000 }, tempoDias: 20 * 365, salarioMinimo: null, tetoInss: null });
    expect(r.limitada).toBe(null);
    expect(r.avisos.join(' ')).toContain('não estão cadastrados');
  });

  it('a conferência contra o INSS diz de que lado está a diferença', () => {
    const menos = calcularRmi({ sexo: 'm', dib: '2025-01-01', salarios: { '2024-01': 3000 }, tempoDias: 20 * 365, salarioMinimo: 1518, tetoInss: 8157.41, rmiDoInss: 1600 });
    expect(menos.diferencaInss).toBe(200);          // 1800 − 1600
    expect(menos.memoria.join(' ')).toContain('a menos do que esta conta');
    const mais = calcularRmi({ sexo: 'm', dib: '2025-01-01', salarios: { '2024-01': 3000 }, tempoDias: 20 * 365, salarioMinimo: 1518, tetoInss: 8157.41, rmiDoInss: 2000 });
    expect(mais.diferencaInss).toBe(-200);
    expect(mais.memoria.join(' ')).toContain('a mais do que esta conta');
  });

  it('sem salário nenhum de 1994 em diante, não calcula e diz por quê', () => {
    const r = calcularRmi({ sexo: 'm', dib: '2025-01-01', salarios: { '1990-01': 1000 }, tempoDias: 0, salarioMinimo: null, tetoInss: null });
    expect(r.rmi).toBe(0);
    expect(r.avisos.join(' ')).toContain('Sem salário de contribuição de julho de 1994');
  });

  it('atrasados: uma parcela por mês mais o 13º, só sobre a diferença', () => {
    // DIB em 01/01/2024, calculado em 31/03/2024, RMI 2000 e o INSS pagando 1500: diferença de 500.
    const p = parcelasAtrasadas('2024-01-01', '2024-03-31', 2000, 1500);
    const competencias = p.filter((x) => x.descricao.startsWith('Competência'));
    expect(competencias).toHaveLength(3);
    expect(competencias.every((x) => x.valor === 500)).toBe(true);
    const decimo = p.find((x) => x.descricao.startsWith('13º'));
    expect(decimo).toBeUndefined();                 // o 13º de 2024 vence em dezembro, depois do cálculo
  });

  it('atrasados: nada a receber quando o INSS já paga o valor da conta', () => {
    expect(parcelasAtrasadas('2024-01-01', '2024-12-31', 2000, 2000)).toHaveLength(0);
  });

  it('atrasados: o 13º entra proporcional ao ano', () => {
    const p = parcelasAtrasadas('2024-07-01', '2025-01-31', 1200, 0);
    const decimo = p.find((x) => x.descricao.startsWith('13º de 2024'))!;
    expect(decimo.descricao).toContain('6/12');
    expect(decimo.valor).toBe(600);
  });
});

describe('trabalhista: rescisão (363)', () => {
  it('aviso prévio: 30 dias mais 3 por ano completo, parando em 90', () => {
    expect(diasAviso('2024-01-01', '2024-06-01')).toBe(30);
    expect(diasAviso('2020-01-01', '2025-01-01')).toBe(45);     // 5 anos
    expect(diasAviso('1990-01-01', '2025-01-01')).toBe(90);     // teto
  });

  it('anos completos só conta o aniversário vencido', () => {
    expect(anosCompletos('2020-06-15', '2025-06-14')).toBe(4);
    expect(anosCompletos('2020-06-15', '2025-06-15')).toBe(5);
  });

  it('avos: só o mês com 15 dias ou mais', () => {
    expect(avos('2025-01-01', '2025-03-15')).toBe(3);    // março com 15 dias já é um avo
    expect(avos('2025-01-01', '2025-03-14')).toBe(2);    // com 14, não
    expect(avos('2025-01-20', '2025-02-28')).toBe(1);    // janeiro tem 12 dias: fora
    expect(avos('2024-01-01', '2025-12-31')).toBe(12);   // nunca passa de 12
  });

  it('período aquisitivo de férias é o último aniversário do contrato', () => {
    expect(inicioAquisitivo('2020-03-10', '2025-06-01')).toBe('2025-03-10');
    expect(inicioAquisitivo('2020-03-10', '2025-01-01')).toBe('2024-03-10');
  });

  it('dispensa sem justa causa paga tudo: saldo, aviso, 13º, férias, FGTS e multa de 40%', () => {
    // Salário 3.000, admitido 01/01/2024, saída 31/03/2025, saldo de FGTS de 4.000.
    const r = calcularRescisao({
      salarioMensal: 3000, admissao: '2024-01-01', saida: '2025-03-31',
      motivo: 'sem_justa_causa', saldoFgts: 4000,
    });
    const nomes = r.verbas.map((x) => x.descricao);
    expect(nomes).toContain('Saldo de salário');
    expect(nomes).toContain('Aviso prévio indenizado');
    expect(nomes).toContain('13º salário proporcional');
    expect(nomes).toContain('Férias proporcionais');
    expect(nomes).toContain('Terço constitucional sobre as férias proporcionais');
    // Saldo de 31 dias de março = o salário inteiro.
    expect(r.verbas.find((x) => x.descricao === 'Saldo de salário')!.valor).toBe(3000);
    // 1 ano completo: aviso de 33 dias = 3000 / 30 × 33 = 3.300.
    expect(r.avisoDias).toBe(33);
    expect(r.verbas.find((x) => x.descricao === 'Aviso prévio indenizado')!.valor).toBe(3300);
    // A projeção do aviso leva o contrato a 03/05/2025.
    expect(r.projecaoAte).toBe('2025-05-03');
    expect(r.multaFgts).toBeGreaterThan(1600);      // 40% de mais de 4.000
  });

  it('justa causa paga só saldo e férias vencidas, e diz isso', () => {
    const r = calcularRescisao({
      salarioMensal: 3000, admissao: '2024-01-01', saida: '2025-03-31',
      motivo: 'justa_causa', feriasVencidasDias: 30, saldoFgts: 4000,
    });
    const nomes = r.verbas.map((x) => x.descricao);
    expect(nomes).toContain('Saldo de salário');
    expect(nomes).toContain('Férias vencidas');
    expect(nomes).not.toContain('Aviso prévio indenizado');
    expect(nomes).not.toContain('13º salário proporcional');
    expect(r.multaFgts).toBe(0);
    expect(r.avisos.join(' ')).toContain('Justa causa');
  });

  it('pedido de demissão não tem aviso indenizado a receber nem multa', () => {
    const r = calcularRescisao({ salarioMensal: 3000, admissao: '2024-01-01', saida: '2025-03-31', motivo: 'pedido_demissao', saldoFgts: 4000 });
    expect(r.avisoDias).toBe(0);
    expect(r.multaFgts).toBe(0);
    expect(r.verbas.map((x) => x.descricao)).toContain('13º salário proporcional');
  });

  it('acordo do art. 484-A: metade do aviso e multa de 20%', () => {
    const r = calcularRescisao({ salarioMensal: 3000, admissao: '2024-01-01', saida: '2025-03-31', motivo: 'acordo_484a', saldoFgts: 4000 });
    expect(r.avisoDias).toBe(17);                   // metade de 33, arredondada para cima
    expect(r.memoria.join(' ')).toContain('Multa de 20%');
  });

  it('aviso cumprido não é indenizado', () => {
    const r = calcularRescisao({ salarioMensal: 3000, admissao: '2024-01-01', saida: '2025-03-31', motivo: 'sem_justa_causa', avisoCumprido: true });
    expect(r.avisoDias).toBe(0);
    expect(r.projecaoAte).toBe('2025-03-31');
  });

  it('a média de variáveis entra na base, e a memória diz de onde veio', () => {
    const r = calcularRescisao({ salarioMensal: 3000, admissao: '2024-01-01', saida: '2025-03-31', motivo: 'sem_justa_causa', mediaVariaveis: 500 });
    expect(r.memoria[0]).toContain('Súmula 347');
    expect(r.verbas.find((x) => x.descricao === 'Saldo de salário')!.valor).toBe(3500);
  });

  it('sem o saldo do FGTS informado, avisa que a multa está incompleta', () => {
    const r = calcularRescisao({ salarioMensal: 3000, admissao: '2024-01-01', saida: '2025-03-31', motivo: 'sem_justa_causa' });
    expect(r.avisos.join(' ')).toContain('saldo do FGTS');
  });
});

describe('trabalhista: horas extras e adicionais (363)', () => {
  it('hora extra com adicional, DSR e reflexos', () => {
    // Salário 2.200, divisor 220: hora de 10. 10 horas a 50% = 10 × 15 = 150.
    const r = calcularHorasExtras({
      salarioMensal: 2200, divisor: 220, reflexos: true, multaFgts: 40,
      meses: [{ mes: '2025-01', horas: 10, adicional: 50, diasUteis: 25, domingosFeriados: 5 }],
    });
    expect(r.horasExtras).toBe(150);
    expect(r.dsr).toBe(30);                         // 150 / 25 × 5
    expect(r.decimoTerceiro).toBe(15);              // 180 / 12
    expect(r.ferias).toBe(20);                      // 180 / 12 × 4/3
    expect(r.fgts).toBe(17.2);                      // 8% de 215
    expect(r.multa).toBe(6.88);                     // 40% de 17,20
    expect(r.total).toBe(239.08);
  });

  it('sem reflexos, só a extra e o DSR', () => {
    const r = calcularHorasExtras({
      salarioMensal: 2200, divisor: 220, reflexos: false, multaFgts: 40,
      meses: [{ mes: '2025-01', horas: 10, adicional: 100 }],
    });
    expect(r.horasExtras).toBe(200);                // 10 × 10 × 2
    expect(r.decimoTerceiro).toBe(0);
    expect(r.total).toBe(240);                      // 200 + DSR de 40
  });

  it('periculosidade: 30% do salário base', () => {
    const r = calcularAdicional({ tipo: 'periculosidade', salarioMensal: 3000, meses: 12 });
    expect(r.porMes).toBe(900);
    expect(r.total).toBe(10800);
  });

  it('insalubridade: percentual do salário mínimo, e sem piso cadastrado avisa', () => {
    const medio = calcularAdicional({ tipo: 'insalubridade', salarioMensal: 3000, meses: 10, grau: 'medio', salarioMinimo: 1518 });
    expect(medio.porMes).toBe(303.6);               // 20% de 1.518
    const sem = calcularAdicional({ tipo: 'insalubridade', salarioMensal: 3000, meses: 10, grau: 'maximo', salarioMinimo: null });
    expect(sem.porMes).toBe(0);
    expect(sem.avisos.join(' ')).toContain('salário mínimo');
  });

  it('noturno: 20% com a hora reduzida de 52min30s', () => {
    // Salário 2.200, divisor 220: hora de 10. 7 horas noturnas valem 8 com a redução.
    const r = calcularAdicional({ tipo: 'noturno', salarioMensal: 2200, meses: 1, horasNoturnas: 7, divisor: 220 });
    expect(r.porMes).toBe(16);                      // 8 × 10 × 20%
  });
});

describe('alimentos (368)', () => {
  const base = { base: 'valor_fixo' as const, valorFixo: 1000, diaVencimento: 10, desde: '2025-01-01' };

  it('vencimento cai no último dia quando o mês é mais curto', () => {
    expect(vencimentoNoMes('2025-02', 10)).toBe('2025-02-10');
    expect(vencimentoNoMes('2025-02', 31)).toBe('2025-02-28');
  });

  it('o devido sai da base escolhida, e falta de dado devolve nulo', () => {
    expect(devidoNoMes(base, '2025-01', {}, {})).toBe(1000);
    expect(devidoNoMes({ ...base, base: 'salarios_minimos', salarios: 0.5, valorFixo: null }, '2025-01', { 2025: 1518 }, {})).toBe(759);
    expect(devidoNoMes({ ...base, base: 'salarios_minimos', salarios: 0.5, valorFixo: null }, '2026-01', { 2025: 1518 }, {})).toBe(null);
    expect(devidoNoMes({ ...base, base: 'percentual_rendimento', percentual: 30, valorFixo: null }, '2025-01', {}, { '2025-01': 5000 })).toBe(1500);
    expect(devidoNoMes({ ...base, base: 'percentual_rendimento', percentual: 30, valorFixo: null }, '2025-02', {}, {})).toBe(null);
  });

  it('separa as três prestações da Súmula 309 do que vai para execução', () => {
    // Nada pago de jan a jun/2025; pedido em 01/07/2025.
    const r = calcularDebito(base, [], '2025-06-30', '2025-07-01');
    expect(r.linhas).toHaveLength(6);
    expect(r.total).toBe(6000);
    // Abril, maio e junho entram na prisão; jan, fev e março, na execução.
    expect(r.totalPrisao).toBe(3000);
    expect(r.totalExecucao).toBe(3000);
    expect(r.linhas.filter((l) => l.naPrisao).map((l) => l.mes)).toEqual(['2025-04', '2025-05', '2025-06']);
    expect(r.cabePrisao).toBe(true);
  });

  it('o que vence depois do pedido também entra na prisão', () => {
    const r = calcularDebito(base, [], '2025-09-30', '2025-07-01');
    // Abril a junho (as três anteriores) mais julho, agosto e setembro.
    expect(r.linhas.filter((l) => l.naPrisao)).toHaveLength(6);
  });

  it('pagamento parcial reduz o mês, e mês pago sai do débito', () => {
    const r = calcularDebito(base, [{ mes: '2025-01', pago: 400 }, { mes: '2025-02', pago: 1000 }], '2025-03-31', '2025-04-01');
    expect(r.linhas.find((l) => l.mes === '2025-01')!.falta).toBe(600);
    expect(r.linhas.find((l) => l.mes === '2025-02')!.falta).toBe(0);
    expect(r.total).toBe(1600);                     // 600 + 0 + 1000
  });

  it('mês sem o dado da base fica de fora, e o cálculo diz quantos', () => {
    const r = calcularDebito({ ...base, base: 'percentual_rendimento', percentual: 30, valorFixo: null },
      [], '2025-03-31', '2025-04-01', {}, { '2025-01': 5000 });
    expect(r.linhas).toHaveLength(1);
    expect(r.avisos.join(' ')).toContain('2 mês(es) ficaram de fora');
  });

  it('a revisão recalcula pela base; no valor fixo, diz que depende de prova', () => {
    const porRendimento = revisar({ ...base, base: 'percentual_rendimento', percentual: 30, valorFixo: null }, 1500, 8000, null);
    expect(porRendimento.paraProposto).toBe(2400);
    expect(porRendimento.variacao).toBe(60);
    const fixo = revisar(base, 1000, null, 1518);
    expect(fixo.paraProposto).toBe(1000);
    expect(fixo.memoria.join(' ')).toContain('art. 1.699');
  });
});

describe('execução penal (369)', () => {
  const e = {
    penaDias: 3650, inicio: '2020-01-01', regimeInicial: 'fechado' as const,
    primario: true, violencia: false, hediondo: false, reincidenteEspecifico: false,
  };

  it('as frações do art. 112 da LEP, inciso por inciso', () => {
    expect(fracaoProgressao(e).fracao).toBe(0.16);
    expect(fracaoProgressao({ ...e, primario: false }).fracao).toBe(0.2);
    expect(fracaoProgressao({ ...e, violencia: true }).fracao).toBe(0.25);
    expect(fracaoProgressao({ ...e, violencia: true, primario: false }).fracao).toBe(0.3);
    expect(fracaoProgressao({ ...e, hediondo: true }).fracao).toBe(0.4);
    expect(fracaoProgressao({ ...e, hediondo: true, primario: false, reincidenteEspecifico: true }).fracao).toBe(0.6);
    expect(fracaoProgressao({ ...e, hediondo: true, primario: true, resultadoMorte: true }).fracao).toBe(0.5);
    expect(fracaoProgressao({ ...e, hediondo: true, primario: false, reincidenteEspecifico: true, resultadoMorte: true }).fracao).toBe(0.7);
  });

  it('reincidente não específico em hediondo: aplica a mais favorável e avisa da divergência', () => {
    const r = fracaoProgressao({ ...e, hediondo: true, primario: false, reincidenteEspecifico: false });
    expect(r.fracao).toBe(0.4);
    expect(r.aviso).toContain('divergem');
  });

  it('livramento condicional: um terço, metade, dois terços ou vedado', () => {
    expect(fracaoLivramento(e)!.fracao).toBeCloseTo(1 / 3);
    expect(fracaoLivramento({ ...e, primario: false })!.fracao).toBe(0.5);
    expect(fracaoLivramento({ ...e, hediondo: true })!.fracao).toBeCloseTo(2 / 3);
    expect(fracaoLivramento({ ...e, hediondo: true, reincidenteEspecifico: true })).toBe(null);
  });

  it('atestado: detração e remição somam ao cumprido', () => {
    // Pena de 3.650 dias desde 01/01/2020, atestado em 31/12/2021 = 730 dias.
    // Detração de 100 dias e 90 dias trabalhados = 30 remidos.
    const a = atestado(e, [
      { tipo: 'detracao', data: '2020-01-01', quantidade: 100 },
      { tipo: 'remicao_trabalho', data: '2021-06-01', quantidade: 90 },
    ], '2021-12-31');
    expect(a.detracaoDias).toBe(100);
    expect(a.remicaoDias).toBe(30);
    expect(a.cumpridoDias).toBe(730 + 100 + 30);
    expect(a.restanteDias).toBe(3650 - 860);
  });

  it('remição por estudo: um dia por doze horas', () => {
    const a = atestado(e, [{ tipo: 'remicao_estudo', data: '2021-01-01', quantidade: 36 }], '2021-12-31');
    expect(a.remicaoDias).toBe(3);
  });

  it('a progressão de 16% sobre 3.650 dias cai onde a conta diz', () => {
    const a = atestado(e, [], '2021-12-31');
    expect(a.progressao!.dias).toBe(584);           // 16% de 3.650
    expect(a.progressao!.data).toBe('2021-08-07');  // 584 dias após 01/01/2020 (2020 é bissexto)
  });

  it('falta grave reinicia a contagem da progressão e faz perder um terço dos remidos', () => {
    const a = atestado(e, [
      { tipo: 'remicao_trabalho', data: '2020-06-01', quantidade: 90 },   // 30 remidos
      { tipo: 'falta_grave', data: '2021-01-01', quantidade: 0 },
    ], '2021-12-31');
    expect(a.remicaoPerdidaDias).toBe(10);          // um terço de 30
    expect(a.remicaoDias).toBe(20);
    expect(a.marcoProgressao).toBe('2021-01-01');
    expect(a.avisos.join(' ')).toContain('Súmula 534');
  });

  it('condenação somada aumenta a pena do atestado', () => {
    const a = atestado(e, [{ tipo: 'nova_condenacao', data: '2021-01-01', quantidade: 365 }], '2021-12-31');
    expect(a.penaTotalDias).toBe(4015);
  });

  it('no regime aberto não há progressão a calcular', () => {
    expect(atestado({ ...e, regimeInicial: 'aberto' }, [], '2021-12-31').progressao).toBe(null);
  });
});

describe('prisão e custódia (370)', () => {
  it('flagrante sem custódia: as 24 horas aparecem, com as horas que faltam', () => {
    const agora = new Date('2025-03-10T12:00:00Z');
    const p = prazosDaPrisao({ tipo: 'flagrante', presoEm: '2025-03-10T02:00:00Z' }, agora);
    const custodia = p.find((x) => x.o_que === 'Audiência de custódia')!;
    expect(custodia.horasRestantes).toBe(14);
    expect(custodia.vencido).toBe(false);
    expect(custodia.fundamento).toContain('art. 310');
  });

  it('flagrante com a custódia realizada não cobra mais o prazo', () => {
    const agora = new Date('2025-03-10T12:00:00Z');
    const p = prazosDaPrisao({ tipo: 'flagrante', presoEm: '2025-03-10T02:00:00Z', custodiaEm: '2025-03-10T10:00:00Z' }, agora);
    expect(p.some((x) => x.o_que === 'Audiência de custódia')).toBe(false);
  });

  it('prazo vencido aparece como vencido, com as horas negativas', () => {
    const agora = new Date('2025-03-12T12:00:00Z');
    const p = prazosDaPrisao({ tipo: 'flagrante', presoEm: '2025-03-10T02:00:00Z' }, agora);
    expect(p[0]!.vencido).toBe(true);
    expect(p[0]!.horasRestantes).toBeLessThan(0);
  });

  it('temporária: 5 dias, ou 30 no hediondo', () => {
    const agora = new Date('2025-03-10T12:00:00Z');
    const comum = prazosDaPrisao({ tipo: 'temporaria', presoEm: '2025-03-10T02:00:00Z' }, agora)[0]!;
    expect(comum.o_que).toContain('5 dias');
    const hediondo = prazosDaPrisao({ tipo: 'temporaria', presoEm: '2025-03-10T02:00:00Z', hediondo: true }, agora)[0]!;
    expect(hediondo.o_que).toContain('30 dias');
    expect(hediondo.fundamento).toContain('8.072');
  });

  it('preventiva: a revisão de 90 dias do art. 316', () => {
    const agora = new Date('2025-03-10T12:00:00Z');
    const p = prazosDaPrisao({ tipo: 'preventiva', presoEm: '2025-01-10T02:00:00Z' }, agora)[0]!;
    expect(p.o_que).toBe('Revisão da preventiva');
    expect(p.fundamento).toContain('art. 316');
  });
});

describe('acordo (366)', () => {
  it('parcelas iguais, com a sobra dos centavos na primeira', () => {
    const p = gerarParcelas(1000, 3, '2025-01-10');
    expect(p.map((x) => x.valor)).toEqual([333.34, 333.33, 333.33]);
    expect(p.reduce((s, x) => s + x.valor, 0)).toBe(1000);
    expect(p.map((x) => x.vencimento)).toEqual(['2025-01-10', '2025-02-10', '2025-03-10']);
  });

  it('entrada entra como a primeira parcela, e o resto se divide', () => {
    const p = gerarParcelas(1000, 2, '2025-01-10', 200);
    expect(p).toHaveLength(3);
    expect(p[0]!.valor).toBe(200);
    expect(p[1]!.valor + p[2]!.valor).toBe(800);
    expect(p[2]!.vencimento).toBe('2025-03-10');
  });

  it('o mês mais curto puxa o vencimento para o último dia', () => {
    expect(somarMeses('2025-01-31', 1)).toBe('2025-02-28');
    expect(somarMeses('2025-01-31', 2)).toBe('2025-03-31');
    expect(somarMeses('2025-12-15', 1)).toBe('2026-01-15');
  });

  it('situação: em dia, em atraso e quitado, com o recado de cada caso', () => {
    const parcelas = [
      { numero: 1, valor: 500, vencimento: '2025-01-10', pagoEm: '2025-01-09', valorPago: 500 },
      { numero: 2, valor: 500, vencimento: '2025-02-10', pagoEm: null, valorPago: null },
    ];
    const emDia = situacao(parcelas, '2025-01-20');
    expect(emDia).toMatchObject({ pago: 500, aberto: 500, descumprido: false, quitado: false, proximoVencimento: '2025-02-10' });
    expect(emDia.recado).toContain('Em dia');

    const atrasado = situacao(parcelas, '2025-02-20');
    expect(atrasado.descumprido).toBe(true);
    expect(atrasado.diasDeAtraso).toBe(10);
    expect(atrasado.recado).toContain('1 parcela(s) em atraso');

    const quitado = situacao(parcelas.map((p) => ({ ...p, pagoEm: '2025-02-10', valorPago: 500 })), '2025-03-01');
    expect(quitado).toMatchObject({ quitado: true, aberto: 0, descumprido: false });
  });

  it('a tolerância do acordo segura o atraso pelos dias combinados', () => {
    const parcelas = [{ numero: 1, valor: 500, vencimento: '2025-02-10', pagoEm: null, valorPago: null }];
    expect(situacao(parcelas, '2025-02-14', 5).descumprido).toBe(false);
    expect(situacao(parcelas, '2025-02-20', 5).descumprido).toBe(true);
  });

  it('encargos do atraso saem da multa e dos juros que o acordo combinou', () => {
    const r = encargosDoAtraso(1000, 10, 1, 60);
    expect(r.multa).toBe(100);
    expect(r.juros).toBe(20);                       // 1% ao mês por 2 meses
    expect(r.total).toBe(1120);
    const sem = encargosDoAtraso(1000, 0, 0, 60);
    expect(sem.total).toBe(1000);
    expect(sem.memoria.join(' ')).toContain('Sem multa combinada');
  });
});

describe('massificado (371, 372)', () => {
  it('o cabeçalho da planilha vira nome de campo do modelo', () => {
    const c = mapearColunas(['Nome do Cliente', 'CPF', 'Valor da Causa', 'Nome do Cliente']);
    expect(c.map((x) => x.campo)).toEqual(['nome_do_cliente', 'cpf', 'valor_da_causa', 'nome_do_cliente_4']);
  });

  it('as linhas vêm numeradas como na planilha, apontando o que falta', () => {
    const tabela = [['Nome', 'CPF'], ['Ana', '111'], ['', '222'], ['', '']];
    const colunas = mapearColunas(tabela[0]!);
    const linhas = lerLinhas(tabela, colunas, ['nome']);
    expect(linhas).toHaveLength(2);                 // a última, toda vazia, sai
    expect(linhas[0]).toMatchObject({ linha: 2, erros: [] });
    expect(linhas[1]!.linha).toBe(3);
    expect(linhas[1]!.erros[0]).toContain('"Nome" está vazio');
  });

  it('a regra casa sem acento e sem caixa, e não é expressão regular', () => {
    expect(casa({ id: '1', nome: 'r', padrao: 'Publicação', acao: 'ignorar', etiqueta: null }, 'ATO DE PUBLICACAO NO DIARIO')).toBe(true);
    // Um ponto no padrão é um ponto, não "qualquer caractere".
    expect(casa({ id: '1', nome: 'r', padrao: 'a.b', acao: 'ignorar', etiqueta: null }, 'axb')).toBe(false);
    expect(normalizar('  Ação   Ordinária ')).toBe('acao ordinaria');
  });

  it('a primeira regra que casa é a que vale, e o resto sobra', () => {
    const regrasT = [
      { id: '1', nome: 'juntada', padrao: 'juntada', acao: 'ignorar' as const, etiqueta: null },
      { id: '2', nome: 'publicação', padrao: 'publicacao', acao: 'marcar_lido' as const, etiqueta: null },
    ];
    const r = triar(regrasT, [
      { id: 'a', texto: 'Juntada de petição' },
      { id: 'b', texto: 'Juntada e publicação' },   // casa com a primeira
      { id: 'c', texto: 'Publicação no diário' },
      { id: 'd', texto: 'Sentença publicada' },
    ]);
    expect(r.pilhas.find((p) => p.regra.id === '1')!.andamentos.map((a) => a.id)).toEqual(['a', 'b']);
    expect(r.pilhas.find((p) => p.regra.id === '2')!.andamentos.map((a) => a.id)).toEqual(['c']);
    expect(r.sobraram.map((a) => a.id)).toEqual(['d']);
  });

  it('a sugestão de regra vem do que mais repete', () => {
    const muitos = Array.from({ length: 7 }, (_, i) => ({ id: String(i), texto: 'Juntada de certidao de publicacao no diario' }));
    const s = sugerirRegras([...muitos, { id: 'x', texto: 'Sentenca de merito proferida nos autos' }]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ quantidade: 7 });
    expect(s[0]!.padrao).toContain('juntada de certidao');
  });
});

describe('custas e piso da OAB (384, 385)', () => {
  const faixa = {
    sigla: 'TJSP', tipo: 'inicial' as const, percentual: 1, minimo: 100, maximo: 5000,
    porte: 50, fonte: 'Lei estadual X', vigenteEm: '2024-01-01',
  };

  it('a faixa em vigor é a mais recente até a data', () => {
    const faixas = [faixa, { ...faixa, percentual: 2, vigenteEm: '2025-01-01' }];
    expect(faixaVigente(faixas, 'tjsp', 'inicial', '2024-06-01')!.percentual).toBe(1);
    expect(faixaVigente(faixas, 'TJSP', 'inicial', '2025-06-01')!.percentual).toBe(2);
    expect(faixaVigente(faixas, 'TJSP', 'inicial', '2023-01-01')).toBe(null);
    expect(faixaVigente(faixas, 'TJRJ', 'inicial', '2025-06-01')).toBe(null);
  });

  it('o percentual respeita o mínimo e o teto, e soma o porte', () => {
    const meio = calcularCustas(100_000, faixa);
    expect(meio).toMatchObject({ calculado: 1000, aplicado: 1000, limitado: null, total: 1050 });
    const baixo = calcularCustas(1000, faixa);
    expect(baixo).toMatchObject({ aplicado: 100, limitado: 'minimo', total: 150 });
    const alto = calcularCustas(10_000_000, faixa);
    expect(alto).toMatchObject({ aplicado: 5000, limitado: 'maximo', total: 5050 });
    expect(alto.memoria.join(' ')).toContain('Lei estadual X');
  });

  it('o piso da OAB compara sem bloquear, e sem tabela diz que não há base', () => {
    const itens = [{ uf: 'SP', area: 'civel', item: 'Ação de conhecimento', valor: 3000, percentual: 20, tabela: 'OAB/SP 2025', vigenteEm: '2025-01-01' }];
    const abaixo = conferirPiso(itens, 'sp', 'Civel', 2000, '2025-06-01');
    expect(abaixo).toMatchObject({ temTabela: true, piso: 3000, abaixoDoPiso: true });
    expect(abaixo.recado).toContain('abaixo do piso');
    const acima = conferirPiso(itens, 'SP', 'civel', 4000, '2025-06-01');
    expect(acima.abaixoDoPiso).toBe(false);
    const semTabela = conferirPiso(itens, 'RJ', 'civel', 4000, '2025-06-01');
    expect(semTabela).toMatchObject({ temTabela: false, piso: null, abaixoDoPiso: false });
    expect(semTabela.recado).toContain('não está cadastrada');
  });
});
