import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';

// Áreas do direito (backlog 361 a 385): CNIS e simulação, RMI, rescisão e horas extras, liquidação
// pela regra do tribunal, acordo com parcelas e garantia, cumprimento de sentença, alimentos,
// execução penal, prisão, ação em lote, triagem de andamentos, os registros das áreas, custas e o
// piso da OAB.
prepararAmbiente('areas');

const MARCOS = '5c1ad000-0000-4000-8000-00000000c002';
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/** Cria um registro pelo catálogo e devolve a linha. */
const criar = async (chave: string, corpo: Record<string, unknown>, quem = helena) => {
  const r = await amb.req('POST', `/areas/registros/${chave}`, corpo, quem);
  expect(r.status, JSON.stringify(r.corpo)).toBe(201);
  return r.corpo;
};

describe('previdenciário: CNIS, tempo e regras (361)', () => {
  it('o CNIS com vínculos devolve tempo, carência e todas as regras com o que falta', async () => {
    const cnis = await criar('cnis', { pessoa_id: MARCOS, nascimento: '1965-03-10', sexo: 'm', especie: 'contribuicao' });
    await criar('cnis-vinculos', { cnis_id: cnis.id, empregador: 'Metalúrgica Antiga', inicio: '1985-04-01', fim: '2005-12-31', tipo: 'empregado', conta_carencia: true });
    await criar('cnis-vinculos', { cnis_id: cnis.id, empregador: 'Construtora Horizonte', inicio: '2006-01-01', tipo: 'empregado', conta_carencia: true });

    const r = (await amb.req('GET', `/areas/previdenciario/${cnis.id}?data=2026-01-01`, undefined, helena)).corpo;
    expect(r.cnis.nome).toBe('Marcos Pereira');
    // De 01/04/1985 a 01/01/2026 são mais de 40 anos de contribuição, sem interrupção.
    expect(r.tempo.anos).toBeGreaterThanOrEqual(40);
    expect(r.carencia).toBeGreaterThanOrEqual(480);
    expect(r.idade).toMatchObject({ anos: 60 });
    const codigos = r.regras.map((x: { codigo: string }) => x.codigo);
    expect(codigos).toContain('idade');
    expect(codigos).toContain('pontos');
    expect(codigos).toContain('pedagio50');
    // Com 40 anos de contribuição e 60 de idade, os pontos (100) passam dos 103 exigidos? Não: 100 < 103.
    const pontos = r.regras.find((x: { codigo: string }) => x.codigo === 'pontos');
    expect(pontos.exigencias[1].exigido).toContain('103 pontos em 2026');
    // Já tinha 34 anos em 2019: o direito adquirido não fecha, mas o pedágio de 50% sim.
    expect(r.regras.find((x: { codigo: string }) => x.codigo === 'pedagio50').cumpre).toBe(true);
    expect(r.aviso).toContain('nenhum sistema decide sozinho');
  });

  it('a vista diz quando cada regra que ainda não fecha vai fechar', async () => {
    const cnis = await criar('cnis', { pessoa_id: MARCOS, nascimento: '1980-01-01', sexo: 'f', especie: 'idade' });
    await criar('cnis-vinculos', { cnis_id: cnis.id, empregador: 'Em curso', inicio: '2010-01-01', tipo: 'empregado', conta_carencia: true });
    const r = (await amb.req('GET', `/areas/previdenciario/${cnis.id}?data=2026-01-01`, undefined, helena)).corpo;
    expect(r.regras.find((x: { codigo: string }) => x.codigo === 'idade').cumpre).toBe(false);
    // Nasceu em 1980: faz 62 em 2042, dentro da janela de 25 anos que a vista procura.
    expect(r.quandoCumpre.idade).toMatch(/^2042-/);
  });

  it('a RMI usa só os salários de 07/1994 em diante e compara com o que o INSS deu', async () => {
    const cnis = await criar('cnis', { pessoa_id: MARCOS, nascimento: '1960-01-01', sexo: 'm', especie: 'idade' });
    const remuneracoes: Record<string, number> = { '1990-01': 99_999 };
    for (let a = 2015; a <= 2024; a++) for (let m = 1; m <= 12; m++) remuneracoes[`${a}-${String(m).padStart(2, '0')}`] = 3000;
    await criar('cnis-vinculos', { cnis_id: cnis.id, empregador: 'Longa', inicio: '1994-07-01', fim: '2024-12-31', tipo: 'empregado', conta_carencia: true, remuneracoes });

    const r = (await amb.req('POST', `/areas/previdenciario/${cnis.id}/rmi`,
      { dib: '2025-01-01', ate: '2025-06-30', rmiDoInss: 1500 }, helena)).corpo;
    expect(r.resultado.mesesUsados).toBe(120);
    // 30 anos de contribuição: coeficiente de 60% + 2% × 10 = 80%. Os salários entram corrigidos
    // pelo INPC, então a média é igual ou maior que 3.000.
    expect(r.resultado.coeficiente).toBe(80);
    expect(r.resultado.media).toBeGreaterThanOrEqual(3000);
    expect(r.resultado.avisos.join(' ')).toContain('antes de julho de 1994');
    expect(r.resultado.diferencaInss).toBeGreaterThan(0);
    // Atrasados de jan a jun/2025: seis competências.
    expect(r.atrasados.filter((x: { descricao: string }) => x.descricao.startsWith('Competência'))).toHaveLength(6);
    expect(r.totalAtrasados).toBeGreaterThan(0);
  });

  it('o cálculo guardado entra no histórico do processo com o tipo', async () => {
    const cnis = await criar('cnis', { pessoa_id: MARCOS, nascimento: '1960-01-01', sexo: 'm', especie: 'idade', processo_id: DEMO.procMarcos });
    await criar('cnis-vinculos', { cnis_id: cnis.id, empregador: 'Empresa do histórico', inicio: '2000-01-01', fim: '2024-12-31', tipo: 'empregado', conta_carencia: true, remuneracoes: { '2024-01': 3000 } });
    const r = (await amb.req('POST', `/areas/previdenciario/${cnis.id}/rmi`,
      { dib: '2025-01-01', guardar: true, titulo: 'RMI do Marcos', processoId: DEMO.procMarcos }, helena)).corpo;
    expect(r.calculoId).toBeTruthy();
    const guardado = (await amb.req('GET', `/calculos/${r.calculoId}`, undefined, helena)).corpo;
    expect(guardado).toMatchObject({ tipo: 'previdenciario', titulo: 'RMI do Marcos' });
  });

  it('o piso e o teto já vêm cadastrados para os anos que dá para afirmar, com a fonte', async () => {
    const r = (await amb.req('GET', '/areas/registros/previdencia-parametros', undefined, helena)).corpo;
    const a2025 = r.find((x: { ano: number }) => x.ano === 2025);
    expect(a2025).toMatchObject({ salario_minimo: '1518.00', teto_inss: '8157.41' });
    expect(a2025.fonte).toContain('Decreto');
    // Os anos que não dá para afirmar não vêm inventados.
    expect(r.find((x: { ano: number }) => x.ano === 2030)).toBeUndefined();
  });
});

describe('trabalhista (363)', () => {
  it('rescisão sem justa causa traz as verbas, o FGTS e a multa, com a memória', async () => {
    const r = (await amb.req('POST', '/areas/trabalhista/rescisao', {
      salarioMensal: 3000, admissao: '2024-01-01', saida: '2025-03-31', motivo: 'sem_justa_causa', saldoFgts: 4000,
    }, helena)).corpo;
    expect(r.resultado.verbas.map((v: { descricao: string }) => v.descricao)).toContain('Aviso prévio indenizado');
    expect(r.resultado.avisoDias).toBe(33);
    expect(r.resultado.multaFgts).toBeGreaterThan(1600);
    expect(r.resultado.memoria.join(' ')).toContain('art. 487');
  });

  it('a saída antes da admissão é recusada', async () => {
    const r = await amb.req('POST', '/areas/trabalhista/rescisao', {
      salarioMensal: 3000, admissao: '2025-01-01', saida: '2024-01-01', motivo: 'sem_justa_causa',
    }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('antes da admissão');
  });

  it('horas extras com DSR e reflexos, e o cálculo pode ser guardado', async () => {
    const r = (await amb.req('POST', '/areas/trabalhista/horas-extras', {
      salarioMensal: 2200, divisor: 220, reflexos: true, multaFgts: 40, guardar: true,
      titulo: 'Horas extras do caso', processoId: DEMO.procMarcos,
      meses: [{ mes: '2025-01', horas: 10, adicional: 50 }, { mes: '2025-02', horas: 10, adicional: 50 }],
    }, helena)).corpo;
    expect(r.resultado.horasExtras).toBe(300);
    expect(r.resultado.dsr).toBe(60);
    expect(r.calculoId).toBeTruthy();
    const guardado = (await amb.req('GET', `/calculos/${r.calculoId}`, undefined, helena)).corpo;
    expect(guardado.tipo).toBe('trabalhista');
  });

  it('a insalubridade busca o salário mínimo do ano cadastrado', async () => {
    const r = (await amb.req('POST', '/areas/trabalhista/adicional', {
      tipo: 'insalubridade', salarioMensal: 3000, meses: 12, grau: 'medio', ano: 2025,
    }, helena)).corpo;
    expect(r.resultado.porMes).toBe(303.6);
    expect(r.resultado.avisos).toEqual([]);
    // Num ano sem piso cadastrado, avisa em vez de inventar.
    const sem = (await amb.req('POST', '/areas/trabalhista/adicional', {
      tipo: 'insalubridade', salarioMensal: 3000, meses: 12, grau: 'medio', ano: 2031,
    }, helena)).corpo;
    expect(sem.resultado.porMes).toBe(0);
    expect(sem.resultado.avisos.join(' ')).toContain('salário mínimo');
  });
});

describe('liquidação pela regra do tribunal (365)', () => {
  it('as regras cadastradas vêm com a fonte', async () => {
    const r = (await amb.req('GET', '/areas/indices-tribunal', undefined, helena)).corpo;
    expect(r.find((x: { sigla: string }) => x.sigla === 'TRABALHISTA').fonte).toContain('ADC');
    expect(r.find((x: { sigla: string; desde: string }) => x.sigla === 'GERAL' && x.desde === '2024-08-30').fonte).toContain('14.905');
  });

  it('o cálculo abre com o índice e os juros do regime, e a memória diz de onde veio', async () => {
    const r = (await amb.req('POST', '/areas/liquidacao', {
      sigla: 'TRABALHISTA', dataCalculo: '2025-01-01',
      parcelas: [{ descricao: 'Verbas rescisórias', valor: 10_000, data: '2022-01-10' }],
      multa523: true, honorariosCumprimento: true,
    }, helena)).corpo;
    expect(r.regra).toMatchObject({ correcao: 'ipca_e', juros: 'selic_menos_ipca' });
    expect(r.resultado.memoria[0]).toContain('Regra de TRABALHISTA');
    expect(r.resultado.memoria[0]).toContain('ADC');
    expect(r.resultado.total).toBeGreaterThan(10_000);
    expect(r.resultado.multa).toBeGreaterThan(0);
    expect(r.resultado.honorariosCumprimento).toBeGreaterThan(0);
  });

  it('tribunal sem regra cadastrada é recusado com o que fazer', async () => {
    const r = await amb.req('POST', '/areas/liquidacao', {
      sigla: 'TJZZ', dataCalculo: '2025-01-01', parcelas: [{ valor: 100, data: '2024-01-01' }],
    }, helena);
    expect(r.status).toBe(404);
    expect(r.corpo.message).toContain('GERAL');
  });
});

describe('acordo como objeto próprio (366 e 364)', () => {
  it('o acordo nasce com as parcelas geradas, e a soma fecha com o total', async () => {
    const a = (await amb.req('POST', '/acordos', {
      titulo: 'Acordo da rescisão', processoId: DEMO.procMarcos, valorTotal: 1000, parcelas: 3,
      firmadoEm: '2025-01-05', primeiroVencimento: '2025-01-10', multaAtraso: 10, jurosAtraso: 1,
      descumprimento: 'Vencimento antecipado de todas as parcelas e execução do acordo.',
    }, helena)).corpo;
    const v = (await amb.req('GET', `/acordos/${a.id}`, undefined, helena)).corpo;
    expect(v.parcelas).toHaveLength(3);
    expect(v.parcelas.reduce((s: number, p: { valor: number }) => s + p.valor, 0)).toBe(1000);
    expect(v.situacao.descumprido).toBe(true);        // os vencimentos de 2025 já passaram
    expect(v.encargos.multa).toBeGreaterThan(0);
    expect(v.acordo.descumprimento).toContain('Vencimento antecipado');
  });

  it('a entrada entra como primeira parcela', async () => {
    const a = (await amb.req('POST', '/acordos', {
      titulo: 'Acordo com entrada', valorTotal: 1000, parcelas: 2, entrada: 200,
      firmadoEm: '2025-01-05', primeiroVencimento: '2025-01-10',
    }, helena)).corpo;
    const v = (await amb.req('GET', `/acordos/${a.id}`, undefined, helena)).corpo;
    expect(v.parcelas).toHaveLength(3);
    expect(v.parcelas[0].valor).toBe(200);
  });

  it('a entrada não pode ser maior que o total', async () => {
    const r = await amb.req('POST', '/acordos', {
      titulo: 'Acordo torto', valorTotal: 100, parcelas: 2, entrada: 200,
      firmadoEm: '2025-01-05', primeiroVencimento: '2025-01-10',
    }, helena);
    expect(r.status).toBe(400);
  });

  it('quando a última parcela cai, o acordo fica quitado sozinho — e volta se a baixa for desfeita', async () => {
    const a = (await amb.req('POST', '/acordos', {
      titulo: 'Acordo de duas', valorTotal: 200, parcelas: 2,
      firmadoEm: '2025-01-05', primeiroVencimento: '2025-01-10',
    }, helena)).corpo;
    expect((await amb.req('PATCH', `/acordos/${a.id}/parcelas/1`, { pagoEm: '2025-01-10', valorPago: 100 }, helena)).corpo.quitado).toBe(false);
    expect((await amb.req('PATCH', `/acordos/${a.id}/parcelas/2`, { pagoEm: '2025-02-10', valorPago: 100 }, helena)).corpo.quitado).toBe(true);
    const quitado = (await amb.req('GET', `/acordos/${a.id}`, undefined, helena)).corpo;
    expect(quitado.acordo.estado).toBe('quitado');
    expect(quitado.situacao.recado).toContain('quitado');
    // Desfazendo a baixa, o acordo volta a correr: nada fica preso.
    await amb.req('PATCH', `/acordos/${a.id}/parcelas/2`, {}, helena);
    expect((await amb.req('GET', `/acordos/${a.id}`, undefined, helena)).corpo.acordo.estado).toBe('em_curso');
  });

  it('a garantia fica junto do acordo, e o descumprimento vai para a auditoria', async () => {
    const a = (await amb.req('POST', '/acordos', {
      titulo: 'Acordo com garantia', valorTotal: 500, parcelas: 1,
      firmadoEm: '2025-01-05', primeiroVencimento: '2025-01-10',
    }, helena)).corpo;
    await amb.req('POST', `/acordos/${a.id}/garantias`, { tipo: 'fianca', descricao: 'Fiança do sócio', valor: 500, venceEm: '2026-01-10' }, helena);
    expect((await amb.req('GET', `/acordos/${a.id}`, undefined, helena)).corpo.garantias).toHaveLength(1);
    expect((await amb.req('POST', `/acordos/${a.id}/descumprimento`, { estado: 'em_execucao' }, helena)).corpo.estado).toBe('em_execucao');
    const log = (await amb.req('GET', '/seguranca/auditoria?acao=acordo_descumprido', undefined, helena)).corpo;
    expect(JSON.stringify(log)).toContain('acordo_descumprido');
  });

  it('a agenda mostra o que atrasou e o que vem', async () => {
    const r = (await amb.req('GET', '/acordos/agenda?dias=30', undefined, helena)).corpo;
    expect(Array.isArray(r.atrasadas)).toBe(true);
    expect(r.atrasadas.length).toBeGreaterThan(0);
  });

  it('acordo é dinheiro: quem não vê o financeiro não vê o acordo', async () => {
    const r = await amb.req('GET', '/acordos', undefined, luisa);
    expect(r.status).toBe(200);
    expect(r.corpo).toEqual([]);
  });

  it('a audiência una guarda a proposta nossa, a deles e o teto do cliente', async () => {
    const au = await criar('audiencias-una', {
      processo_id: DEMO.procMarcos, data_hora: '2025-06-10T14:00:00Z',
      proposta_nossa: 50_000, proposta_deles: 20_000, teto_autorizado: 35_000, resultado: 'sem_acordo',
    });
    expect(au.teto_autorizado).toBe('35000.00');
    const lista = (await amb.req('GET', `/areas/registros/audiencias-una?processoId=${DEMO.procMarcos}`, undefined, helena)).corpo;
    expect(lista.length).toBeGreaterThanOrEqual(1);
  });
});

describe('cumprimento de sentença (367)', () => {
  it('do trânsito saem o prazo de 15 dias úteis e a peça, e o processo fica marcado', async () => {
    const r = (await amb.req('POST', `/acordos/cumprimento/${DEMO.procCumprimento}`, {
      transitoEm: '2025-02-10', responsavelId: DEMO.helena,
    }, helena));
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    expect(r.corpo.prazoId).toBeTruthy();
    expect(r.corpo.pecaId).toBeTruthy();
    expect(r.corpo.recado).toContain('15 dias úteis');
    const prazos = (await amb.req('GET', `/prazos?processoId=${DEMO.procCumprimento}`, undefined, helena)).corpo;
    const prazo = (prazos.itens ?? prazos).find((x: { id: string }) => x.id === r.corpo.prazoId);
    expect(prazo.descricao).toContain('art. 523');
    expect(prazo.quantidade).toBe(15);
    // Não recomeça do zero: a segunda tentativa é recusada dizendo quando foi aberto.
    const outra = await amb.req('POST', `/acordos/cumprimento/${DEMO.procCumprimento}`, { transitoEm: '2025-02-10' }, helena);
    expect(outra.status).toBe(400);
    expect(outra.corpo.message).toContain('já foi aberto');
  });
});

describe('alimentos (368)', () => {
  it('o débito separa as três prestações da Súmula 309 do que vai para execução', async () => {
    const o = await criar('alimentos', {
      processo_id: DEMO.procAnaClara, descricao: 'Alimentos da Ana Clara', papel: 'credor',
      base: 'valor_fixo', valor_fixo: 1000, dia_vencimento: 10, desde: '2025-01-01', ativo: true,
    });
    await criar('alimentos-pagamentos', { alimentos_id: o.id, mes: '2025-01-01', devido: 1000, pago: 400, pago_em: '2025-01-12' });
    const r = (await amb.req('POST', `/areas/alimentos/${o.id}/debito`, { ajuizamento: '2025-07-01', ate: '2025-06-30' }, helena)).corpo;
    expect(r.resultado.linhas).toHaveLength(6);
    expect(r.resultado.total).toBe(5600);            // seis meses, menos os 400 pagos
    expect(r.resultado.totalPrisao).toBe(3000);      // abril, maio e junho
    expect(r.resultado.cabePrisao).toBe(true);
    expect(r.resultado.memoria.join(' ')).toContain('Súmula 309');
  });

  it('o débito por percentual do rendimento só conta os meses com rendimento lançado', async () => {
    const o = await criar('alimentos', {
      descricao: 'Alimentos por percentual', base: 'percentual_rendimento', percentual: 30,
      dia_vencimento: 10, desde: '2025-01-01', ativo: true,
    });
    const r = (await amb.req('POST', `/areas/alimentos/${o.id}/debito`, {
      ajuizamento: '2025-04-01', ate: '2025-03-31', rendimentos: { '2025-01': 5000, '2025-02': 5000 },
    }, helena)).corpo;
    expect(r.resultado.linhas).toHaveLength(2);
    expect(r.resultado.total).toBe(3000);
    expect(r.resultado.avisos.join(' ')).toContain('rendimento do devedor');
  });

  it('a revisão recalcula pelo rendimento de hoje', async () => {
    const o = await criar('alimentos', {
      descricao: 'Alimentos a revisar', base: 'percentual_rendimento', percentual: 30,
      dia_vencimento: 10, desde: '2024-01-01', ativo: true,
    });
    const r = (await amb.req('POST', `/areas/alimentos/${o.id}/revisao`, { atual: 1500, rendimentoNovo: 8000 }, helena)).corpo;
    expect(r).toMatchObject({ paraProposto: 2400, variacao: 60 });
  });
});

describe('execução penal e prisão (369 e 370)', () => {
  it('o atestado soma detração e remição e dá as datas de progressão e livramento', async () => {
    const e = await criar('execucoes-penais', {
      nome: 'Réu de teste', pena_dias: 3650, inicio: '2020-01-01', regime_inicial: 'fechado',
      primario: true, violencia: false, hediondo: false, reincidente_especifico: false,
    });
    await criar('penal-eventos', { execucao_id: e.id, tipo: 'detracao', data: '2020-01-01', quantidade: 100 });
    await criar('penal-eventos', { execucao_id: e.id, tipo: 'remicao_trabalho', data: '2021-06-01', quantidade: 90 });
    const r = (await amb.req('GET', `/areas/penal/${e.id}/atestado?data=2021-12-31`, undefined, helena)).corpo;
    expect(r.atestado).toMatchObject({ detracaoDias: 100, remicaoDias: 30, penaTotalDias: 3650 });
    expect(r.atestado.progressao.fracao).toBe(0.16);
    expect(r.atestado.progressao.fundamento).toContain('art. 112, I');
    expect(r.atestado.livramento.fundamento).toContain('art. 83, I');
    expect(r.atestado.memoria.join(' ')).toContain('Detração');
  });

  it('o hediondo reincidente específico vai a 60% e perde o livramento', async () => {
    const e = await criar('execucoes-penais', {
      nome: 'Réu hediondo', pena_dias: 3650, inicio: '2020-01-01', regime_inicial: 'fechado',
      primario: false, violencia: true, hediondo: true, reincidente_especifico: true,
    });
    const r = (await amb.req('GET', `/areas/penal/${e.id}/atestado?data=2021-12-31`, undefined, helena)).corpo;
    expect(r.atestado.progressao.fracao).toBe(0.6);
    expect(r.atestado.livramento).toBe(null);
    expect(r.atestado.avisos.join(' ')).toContain('vedado');
  });

  it('a prisão em flagrante sem custódia aparece com as horas que faltam', async () => {
    const presoEm = new Date(Date.now() - 6 * 3_600_000).toISOString();
    await criar('prisoes', { nome: 'Preso de teste', tipo: 'flagrante', preso_em: presoEm, local: 'Distrito' });
    const r = (await amb.req('GET', '/areas/penal/prisoes/prazos', undefined, helena)).corpo;
    const meu = r.find((x: { nome: string }) => x.nome === 'Preso de teste');
    expect(meu).toBeTruthy();
    const custodia = meu.prazos.find((p: { o_que: string }) => p.o_que === 'Audiência de custódia');
    expect(custodia.vencido).toBe(false);
    expect(custodia.horasRestantes).toBeGreaterThan(16);
    expect(custodia.horasRestantes).toBeLessThan(19);

    // 370: quem está de plantão vê o mesmo prazo, porque ele não espera o expediente.
    const plantao = (await amb.req('GET', '/plantoes', undefined, helena)).corpo;
    const noPlantao = plantao.prisoes.find((x: { nome: string }) => x.nome === 'Preso de teste');
    expect(noPlantao.prazos.some((z: { o_que: string }) => z.o_que === 'Audiência de custódia')).toBe(true);
  });
});

describe('massificado: lote e triagem (371 e 372)', () => {
  const planilha = (linhas: string[][]) => Buffer.from(linhas.map((l) => l.join(',')).join('\n'), 'utf8').toString('base64');

  it('a planilha vira lote, aponta a linha incompleta e gera a peça da linha boa', async () => {
    const modelo = (await amb.req('POST', '/modelos', {
      nome: 'Modelo do lote de teste', categoria: 'peticao',
      conteudo: 'Excelência, {{nome}} pede a condenação no valor de {{valor}}.',
    }, helena)).corpo;
    const lote = (await amb.req('POST', '/lotes', {
      nome: 'Lote de teste', arquivo: 'lote.csv', modeloId: modelo.id, tipoPeca: 'peticao_inicial',
      obrigatorias: ['nome'],
      arquivoBase64: planilha([
        ['Nome', 'Valor', 'Processo id'],
        ['Marcos Pereira', '5000', DEMO.procMarcos],
        ['', '3000', DEMO.procMarcos],
      ]),
    }, helena));
    expect(lote.status, JSON.stringify(lote.corpo)).toBe(201);
    expect(lote.corpo.linhas).toBe(2);
    expect(lote.corpo.comErro).toBe(1);
    expect(lote.corpo.colunas.map((c: { campo: string }) => c.campo)).toEqual(['nome', 'valor', 'processo_id']);

    const gerado = (await amb.req('POST', `/lotes/${lote.corpo.id}/gerar`, {}, helena)).corpo;
    expect(gerado).toMatchObject({ geradas: 1, comErro: 0 });
    const v = (await amb.req('GET', `/lotes/${lote.corpo.id}`, undefined, helena)).corpo;
    const boa = v.itens.find((i: { estado: string }) => i.estado === 'gerada');
    expect(boa.peca_id).toBeTruthy();
    const peca = (await amb.req('GET', `/pecas/${boa.peca_id}`, undefined, helena)).corpo;
    expect(peca.texto).toContain('Marcos Pereira');
    expect(peca.texto).toContain('5000');

    // Nada vai a protocolo sem alguém marcar que conferiu.
    const marcado = (await amb.req('POST', `/lotes/${lote.corpo.id}/para-protocolo`, { itens: [boa.id] }, helena)).corpo;
    expect(marcado.marcadas).toBe(1);
    // E o lote com linha protocolada não é apagado.
    expect((await amb.req('DELETE', `/lotes/${lote.corpo.id}`, undefined, helena)).status).toBe(404);
  });

  it('o lote é da gestão: associada não cria', async () => {
    const r = await amb.req('POST', '/lotes', {
      nome: 'Lote da associada', arquivo: 'l.csv',
      arquivoBase64: planilha([['Nome'], ['Alguém']]),
    }, luisa);
    expect(r.status).toBe(403);
  });

  it('planilha só com cabeçalho é recusada com o motivo', async () => {
    const r = await amb.req('POST', '/lotes', {
      nome: 'Lote vazio', arquivo: 'l.csv', arquivoBase64: planilha([['Nome']]),
    }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('linha de títulos');
  });

  it('a triagem monta pilhas por regra e sugere regra para o que mais repete', async () => {
    await amb.req('POST', '/triagem/regras', { nome: 'Juntadas', padrao: 'juntada', acao: 'marcar_lido' }, helena);
    const r = (await amb.req('GET', '/triagem?dias=180', undefined, helena)).corpo;
    expect(Array.isArray(r.pilhas)).toBe(true);
    expect(Array.isArray(r.sugestoes)).toBe(true);
    const regras = (await amb.req('GET', '/triagem/regras', undefined, helena)).corpo;
    expect(regras.find((x: { nome: string }) => x.nome === 'Juntadas')).toMatchObject({ acao: 'marcar_lido', ativo: true });
  });

  it('a etiqueta é obrigatória quando a ação é etiquetar', async () => {
    const r = await amb.req('POST', '/triagem/regras', { nome: 'Sem etiqueta', padrao: 'x', acao: 'etiquetar' }, helena);
    expect(r.status).toBe(400);
  });

  it('aplicar a regra dá os andamentos por vistos e conta quantos', async () => {
    await amb.req('POST', '/triagem/regras', { nome: 'Tudo', padrao: 'autos', acao: 'marcar_lido' }, helena);
    const regra = (await amb.req('GET', '/triagem/regras', undefined, helena)).corpo.find((x: { nome: string }) => x.nome === 'Tudo');
    const r = (await amb.req('POST', `/triagem/aplicar/${regra.id}?dias=3650`, {}, helena)).corpo;
    expect(r.aplicadas).toBeGreaterThanOrEqual(0);
    if (r.aplicadas > 0) {
      // Rodar de novo não repete: o que foi visto saiu da fila.
      expect((await amb.req('POST', `/triagem/aplicar/${regra.id}?dias=3650`, {}, helena)).corpo.aplicadas).toBe(0);
    }
  });
});

describe('os registros das áreas (373 a 383)', () => {
  it('o catálogo diz o que cada registro resolve e quais campos tem', async () => {
    const r = (await amb.req('GET', '/areas/registros', undefined, helena)).corpo;
    expect(r.length).toBeGreaterThanOrEqual(20);
    const certidoes = r.find((x: { chave: string }) => x.chave === 'certidoes');
    expect(certidoes.paraQue).toContain('vencer');
    expect(certidoes.vencimento).toMatchObject({ campo: 'valida_ate' });
    expect(r.find((x: { chave: string }) => x.chave === 'precatorios').financeiro).toBe(true);
  });

  it('cria, altera, lista e apaga, sem deixar passar campo que não existe', async () => {
    const c = await criar('certidoes', {
      tipo: 'Certidão negativa de débitos', orgao: 'Receita Federal', pessoa_id: MARCOS,
      emitida_em: '2025-01-10', valida_ate: '2025-07-10', negativa: true,
      bisbilhoteiro: 'drop table',                       // campo fora do catálogo: é ignorado
    });
    expect(c.tipo).toBe('Certidão negativa de débitos');
    expect(c.bisbilhoteiro).toBeUndefined();
    const alterado = (await amb.req('PATCH', `/areas/registros/certidoes/${c.id}`, { numero: 'ABC-123' }, helena)).corpo;
    expect(alterado.numero).toBe('ABC-123');
    const lista = (await amb.req('GET', `/areas/registros/certidoes?pessoaId=${MARCOS}`, undefined, helena)).corpo;
    expect(lista.length).toBeGreaterThanOrEqual(1);
    const busca = (await amb.req('GET', '/areas/registros/certidoes?busca=Receita', undefined, helena)).corpo;
    expect(busca.length).toBeGreaterThanOrEqual(1);
    expect((await amb.req('DELETE', `/areas/registros/certidoes/${c.id}`, undefined, helena)).status).toBe(200);
    expect((await amb.req('DELETE', `/areas/registros/certidoes/${c.id}`, undefined, helena)).status).toBe(404);
  });

  it('o que falta é dito pelo rótulo do campo, não pelo nome da coluna', async () => {
    const r = await amb.req('POST', '/areas/registros/certidoes', { orgao: 'Receita Federal' }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('Informe Tipo');
  });

  it('opção fora da lista é recusada', async () => {
    const r = await amb.req('POST', '/areas/registros/habilitacoes', {
      processo_id: DEMO.procMarcos, credor: 'Banco', classe: 'inventada', valor_pedido: 1000, pedida_em: '2025-01-01',
    }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('Classe');
  });

  it('registro desconhecido não vira SQL', async () => {
    expect((await amb.req('GET', '/areas/registros/usuarios', undefined, helena)).status).toBe(404);
  });

  it('o que vence aparece agrupado, com o aviso de cada registro', async () => {
    await criar('certidoes', {
      tipo: 'Certidão vencendo', orgao: 'Tribunal', emitida_em: '2025-01-01',
      valida_ate: hoje(), negativa: true,
    });
    const r = (await amb.req('GET', '/areas/registros/vencendo?dias=30', undefined, helena)).corpo;
    const g = r.grupos.find((x: { registro: string }) => x.registro === 'certidoes');
    expect(g.aviso).toBe('Certidão vencendo');
    expect(g.itens.some((i: { tipo: string }) => i.tipo === 'Certidão vencendo')).toBe(true);
  });

  it('precatório é financeiro: a RLS barra quem não tem a permissão', async () => {
    await criar('precatorios', { ente: 'Estado de São Paulo', valor_base: 100_000, especie: 'precatorio', orcamento_ano: 2026, ordem: 42 });
    expect((await amb.req('GET', '/areas/registros/precatorios', undefined, helena)).corpo.length).toBeGreaterThanOrEqual(1);
    expect((await amb.req('GET', '/areas/registros/precatorios', undefined, luisa)).corpo).toEqual([]);
  });

  it('a tabela de custas e a de honorários são da gestão', async () => {
    expect((await amb.req('POST', '/areas/registros/custas', {
      sigla: 'TJZZ', tipo: 'inicial', percentual: 1, minimo: 100, fonte: 'Lei de teste', vigente_em: '2025-01-01',
    }, luisa)).status).toBe(403);
    await criar('custas', { sigla: 'TJSP', tipo: 'inicial', percentual: 1, minimo: 100, maximo: 5000, porte: 50, fonte: 'Lei estadual de teste', vigente_em: '2024-01-01' });
    await criar('honorarios-oab', { uf: 'SP', area: 'civel', item: 'Ação de conhecimento', valor: 3000, percentual: 20, tabela: 'OAB/SP de teste', vigente_em: '2024-01-01' });
  });

  it('o coordenador também é gestão nas tabelas', async () => {
    expect((await amb.req('POST', '/areas/registros/custas', {
      sigla: 'TJRJ', tipo: 'recurso', percentual: 2, minimo: 200, fonte: 'Lei do Rio de teste', vigente_em: '2024-01-01',
    }, rafael)).status).toBe(201);
  });
});

describe('custas e piso da OAB (384 e 385)', () => {
  it('as custas saem da tabela do escritório, com mínimo, teto e porte', async () => {
    const r = (await amb.req('POST', '/areas/custas', { sigla: 'TJSP', tipo: 'inicial', valorCausa: 100_000 }, helena)).corpo;
    expect(r).toMatchObject({ temTabela: true, calculado: 1000, aplicado: 1000, total: 1050 });
    expect(r.memoria.join(' ')).toContain('Lei estadual de teste');
    const baixo = (await amb.req('POST', '/areas/custas', { sigla: 'TJSP', tipo: 'inicial', valorCausa: 1000 }, helena)).corpo;
    expect(baixo).toMatchObject({ aplicado: 100, limitado: 'minimo' });
  });

  it('tribunal sem tabela diz o que fazer, em vez de inventar valor', async () => {
    const r = (await amb.req('POST', '/areas/custas', { sigla: 'TJMG', tipo: 'inicial', valorCausa: 100_000 }, helena)).corpo;
    expect(r.temTabela).toBe(false);
    expect(r.recado).toContain('Cadastre');
  });

  it('o piso da OAB compara sem bloquear', async () => {
    const abaixo = (await amb.req('POST', '/areas/honorarios/conferir', { uf: 'SP', area: 'civel', proposto: 2000 }, helena)).corpo;
    expect(abaixo).toMatchObject({ temTabela: true, piso: 3000, abaixoDoPiso: true });
    expect(abaixo.recado).toContain('registrar por que foi menos');
    const acima = (await amb.req('POST', '/areas/honorarios/conferir', { uf: 'SP', area: 'civel', proposto: 5000 }, helena)).corpo;
    expect(acima.abaixoDoPiso).toBe(false);
    const sem = (await amb.req('POST', '/areas/honorarios/conferir', { uf: 'BA', area: 'civel', proposto: 5000 }, helena)).corpo;
    expect(sem.temTabela).toBe(false);
    expect(sem.recado).toContain('OAB/BA');
  });

  it('UF com mais de duas letras é recusada', async () => {
    expect((await amb.req('POST', '/areas/honorarios/conferir', { uf: 'SPX', area: 'civel', proposto: 100 }, helena)).status).toBe(400);
  });
});
