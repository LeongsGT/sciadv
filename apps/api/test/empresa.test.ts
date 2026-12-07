import { describe, expect, it } from 'vitest';
import { conferirApontamento, conferirPecaCliente, type Diretriz, normalizar, precisaAprovacao } from '../src/empresa/diretrizes.js';
import { gerarLedes1998B, gerarPlanilhaFatura, horasDe } from '../src/empresa/ledes.js';
import { apurar, minutosDeExpediente, situacaoOrcamento, vencimentoDoPrazo } from '../src/empresa/sla.js';

// Cliente empresa (backlog 386 a 400): as contas e as conferências, sem banco.

const d = (p: Partial<Diretriz>): Diretriz => ({
  id: 'x', especie: 'faturamento', titulo: 'Regra', tipoTarefaId: null, faturavel: null,
  limiteMinutos: null, limiteValor: null, gatilho: null, texto: null, proibido: [], ...p,
});

describe('diretrizes de faturamento (386)', () => {
  it('sem diretriz, tudo é faturável', () => {
    expect(conferirApontamento([], 't1', 120)).toMatchObject({ faturavel: true, diretrizId: null, motivo: null });
  });

  it('o que o cliente não paga entra como não faturável, com o motivo', () => {
    const r = conferirApontamento([d({ id: 'g', faturavel: false, titulo: 'Não pago reunião interna' })], null, 60);
    expect(r.faturavel).toBe(false);
    expect(r.diretrizId).toBe('g');
    expect(r.motivo).toContain('Não pago reunião interna');
    expect(r.motivo).toContain('não entra na fatura');
  });

  it('a regra do tipo vence a regra geral, nos dois sentidos', () => {
    const regras = [
      d({ id: 'geral', faturavel: true, titulo: 'Pago o trabalho jurídico' }),
      d({ id: 'reuniao', faturavel: false, tipoTarefaId: 'tipo-reuniao', titulo: 'Não pago reunião interna' }),
    ];
    expect(conferirApontamento(regras, 'tipo-reuniao', 60).faturavel).toBe(false);
    expect(conferirApontamento(regras, 'tipo-peticao', 60).faturavel).toBe(true);
    // E o contrário: geral "não pago", exceção que paga.
    const invertido = [
      d({ id: 'geral', faturavel: false, titulo: 'Só pago o que aprovei' }),
      d({ id: 'audiencia', faturavel: true, tipoTarefaId: 'tipo-audiencia', titulo: 'Pago audiência' }),
    ];
    expect(conferirApontamento(invertido, 'tipo-audiencia', 60).faturavel).toBe(true);
    expect(conferirApontamento(invertido, 'tipo-outro', 60).faturavel).toBe(false);
  });

  it('o teto por tarefa avisa o que vai ser glosado, mas não apaga a hora', () => {
    const regras = [d({ id: 'teto', faturavel: true, limiteMinutos: 120, titulo: 'Até 2h por petição' })];
    const dentro = conferirApontamento(regras, null, 90);
    expect(dentro).toMatchObject({ faturavel: true, motivo: null, minutosAcima: 0 });
    const fora = conferirApontamento(regras, null, 200);
    expect(fora.faturavel).toBe(true);           // a hora continua faturável: o cliente decide glosar
    expect(fora.minutosAcima).toBe(80);
    expect(fora.motivo).toContain('80 minuto(s) acima');
  });
});

describe('diretrizes na peça (393)', () => {
  it('acha a palavra proibida sem acento e sem caixa', () => {
    const pontos = conferirPecaCliente(
      'Excelência, o AUTOR requer a condenação, sem prejuízo de eventual TRANSAÇÃO.',
      [d({ especie: 'peca', titulo: 'Nunca falar de acordo na inicial', proibido: ['transacao', 'acordo'] })]);
    expect(pontos).toHaveLength(1);
    expect(pontos[0]).toMatchObject({ situacao: 'atencao' });
    expect(pontos[0]!.comentario).toContain('"transacao"');
  });

  it('sem palavra proibida no texto, mostra a diretriz para a pessoa ler', () => {
    const pontos = conferirPecaCliente('Peça limpa.', [
      d({ especie: 'peca', titulo: 'Tom', texto: 'Não prometer resultado ao cliente.', proibido: [] }),
    ]);
    expect(pontos[0]).toMatchObject({ situacao: 'ok', comentario: 'Não prometer resultado ao cliente.' });
  });

  it('diretriz de faturamento não entra na conferência da peça', () => {
    expect(conferirPecaCliente('qualquer coisa', [d({ especie: 'faturamento', faturavel: false })])).toEqual([]);
  });

  it('normalizar tira acento, caixa e espaço repetido', () => {
    expect(normalizar('  TRANSAÇÃO   Judicial ')).toBe('transacao judicial');
  });
});

describe('o que precisa de autorização (394)', () => {
  const regras = [
    d({ id: 'rec', especie: 'aprovacao', gatilho: 'recurso', titulo: 'Recorrer sempre precisa' }),
    d({ id: 'desp', especie: 'aprovacao', gatilho: 'despesa', limiteValor: 500, titulo: 'Despesa acima de R$ 500' }),
  ];

  it('o gatilho sem teto sempre exige', () => {
    expect(precisaAprovacao(regras, 'recurso', null)?.id).toBe('rec');
  });

  it('o gatilho com teto só exige acima dele', () => {
    expect(precisaAprovacao(regras, 'despesa', 400)).toBe(null);
    expect(precisaAprovacao(regras, 'despesa', 500)).toBe(null);     // no limite ainda não passa
    expect(precisaAprovacao(regras, 'despesa', 500.01)?.id).toBe('desp');
  });

  it('gatilho que o cliente não pediu não exige nada', () => {
    expect(precisaAprovacao(regras, 'acordo', 1_000_000)).toBe(null);
  });
});

describe('prazo combinado: o relógio do expediente (390)', () => {
  // Expediente de 9h às 18h, de segunda a sexta (as datas aqui são UTC).
  const exp = { inicio: 9 * 60, fim: 18 * 60, dias: [1, 2, 3, 4, 5] };
  const dt = (s: string) => new Date(`${s}Z`);

  it('conta só a parte do dia que está dentro do expediente', () => {
    // Quarta, 10h às 12h: 120 minutos.
    expect(minutosDeExpediente(dt('2026-03-11T10:00:00'), dt('2026-03-11T12:00:00'), exp)).toBe(120);
    // Das 8h às 10h: só a hora de 9h às 10h conta.
    expect(minutosDeExpediente(dt('2026-03-11T08:00:00'), dt('2026-03-11T10:00:00'), exp)).toBe(60);
    // Depois do fechamento não anda nada.
    expect(minutosDeExpediente(dt('2026-03-11T19:00:00'), dt('2026-03-11T23:00:00'), exp)).toBe(0);
  });

  it('o fim de semana não conta', () => {
    // Sexta 17h a segunda 10h: 1h de sexta + 1h de segunda.
    expect(minutosDeExpediente(dt('2026-03-13T17:00:00'), dt('2026-03-16T10:00:00'), exp)).toBe(120);
  });

  it('o pedido do fim da tarde vence na manhã seguinte, não de madrugada', () => {
    // Quarta 17h + 4 horas de expediente = quinta, 12h.
    expect(vencimentoDoPrazo(dt('2026-03-11T17:00:00'), 4, exp).toISOString()).toBe('2026-03-12T12:00:00.000Z');
  });

  it('o pedido de sexta à tarde atravessa o fim de semana', () => {
    // Sexta 17h + 4 horas = segunda, 12h.
    expect(vencimentoDoPrazo(dt('2026-03-13T17:00:00'), 4, exp).toISOString()).toBe('2026-03-16T12:00:00.000Z');
  });

  it('pedido fora do expediente começa a contar na abertura', () => {
    // Sábado qualquer hora + 2 horas = segunda, 11h.
    expect(vencimentoDoPrazo(dt('2026-03-14T22:00:00'), 2, exp).toISOString()).toBe('2026-03-16T11:00:00.000Z');
  });
});

describe('prazo combinado: a apuração (390)', () => {
  const exp = { inicio: 9 * 60, fim: 18 * 60, dias: [1, 2, 3, 4, 5] };
  const combinados = [{ tipo: 'duvida', horasResposta: 4, horasEntrega: 24, soExpediente: true }];

  it('separa o que respondeu no prazo do que estourou, e lista os casos', () => {
    const r = apurar([
      // Quarta 10h, respondida 12h: 2 horas, dentro das 4.
      { id: 'a', tipo: 'duvida', titulo: 'No prazo', criadoEm: '2026-03-11T10:00:00Z', primeiraRespostaEm: '2026-03-11T12:00:00Z', entregueEm: null },
      // Quarta 10h, respondida quinta 12h: 13 horas de expediente, fora.
      { id: 'b', tipo: 'duvida', titulo: 'Estourou', criadoEm: '2026-03-11T10:00:00Z', primeiraRespostaEm: '2026-03-12T12:00:00Z', entregueEm: null },
      // Sem resposta nenhuma.
      { id: 'c', tipo: 'duvida', titulo: 'Parada', criadoEm: '2026-03-11T10:00:00Z', primeiraRespostaEm: null, entregueEm: null },
    ], combinados, exp)[0]!;
    expect(r).toMatchObject({ respondidas: 2, respondidasNoPrazo: 1, semResposta: 1, acertoResposta: 50 });
    expect(r.fora).toHaveLength(1);
    expect(r.fora[0]).toMatchObject({ id: 'b', o_que: 'resposta' });
    expect(r.fora[0]!.horasGastas).toBeGreaterThan(4);
  });

  it('o relógio corrido dá outro número que o do expediente, e é por isso que é escolha', () => {
    const noExpediente = apurar(
      [{ id: 'a', tipo: 'duvida', titulo: 'x', criadoEm: '2026-03-11T17:00:00Z', primeiraRespostaEm: '2026-03-12T10:00:00Z', entregueEm: null }],
      combinados, exp)[0]!;
    // 1h de quarta + 1h de quinta = 2 horas: dentro das 4.
    expect(noExpediente.respondidasNoPrazo).toBe(1);
    const corrido = apurar(
      [{ id: 'a', tipo: 'duvida', titulo: 'x', criadoEm: '2026-03-11T17:00:00Z', primeiraRespostaEm: '2026-03-12T10:00:00Z', entregueEm: null }],
      [{ ...combinados[0]!, soExpediente: false }], exp)[0]!;
    // No relógio corrido são 17 horas: fora das 4.
    expect(corrido.respondidasNoPrazo).toBe(0);
  });

  it('sem prazo de entrega combinado, o acerto da entrega não é inventado', () => {
    const r = apurar(
      [{ id: 'a', tipo: 'duvida', titulo: 'x', criadoEm: '2026-03-11T10:00:00Z', primeiraRespostaEm: '2026-03-11T11:00:00Z', entregueEm: '2026-03-20T10:00:00Z' }],
      [{ tipo: 'duvida', horasResposta: 4, horasEntrega: null, soExpediente: true }], exp)[0]!;
    expect(r.acertoEntrega).toBe(null);
    expect(r.entregues).toBe(0);
  });

  it('tipo sem demanda nenhuma fica com acerto nulo, não com zero', () => {
    const r = apurar([], combinados, exp)[0]!;
    expect(r).toMatchObject({ respondidas: 0, acertoResposta: null, acertoEntrega: null });
  });
});

describe('orçamento por caso (387)', () => {
  it('dentro, chegando no limite e passando dão recados diferentes', () => {
    const dentro = situacaoOrcamento(100, null, 50, 0, 80);
    expect(dentro).toMatchObject({ pctHoras: 50, passou: false, avisar: false });
    expect(dentro.recado).toContain('Dentro do aprovado');

    const perto = situacaoOrcamento(100, null, 85, 0, 80);
    expect(perto).toMatchObject({ passou: false, avisar: true });
    expect(perto.recado).toContain('Chegando no limite');

    const passou = situacaoOrcamento(100, null, 130, 0, 80);
    expect(passou).toMatchObject({ pctHoras: 130, passou: true, avisar: true });
    expect(passou.recado).toContain('Passou do aprovado');
    expect(passou.recado).toContain('trabalho não pago');
  });

  it('o pior dos dois manda: horas dentro e valor estourado é estouro', () => {
    const r = situacaoOrcamento(100, 10_000, 50, 12_000, 80);
    expect(r).toMatchObject({ pctHoras: 50, pctValor: 120, passou: true });
  });

  it('orçamento só em valor não inventa percentual de horas', () => {
    expect(situacaoOrcamento(null, 10_000, 40, 5_000, 80)).toMatchObject({ pctHoras: null, pctValor: 50 });
  });
});

describe('fatura LEDES e planilha (388)', () => {
  const cab = {
    numero: '202603-ACME', dataFatura: '2026-03-31', de: '2026-03-01', ate: '2026-03-31',
    descricao: 'Serviços jurídicos de março', lawFirmId: 'LF-1', clientId: 'ACME',
    clientMatterId: 'M-77', lawFirmMatterId: 'M-77', moeda: 'BRL',
  };
  const linha = {
    data: '2026-03-10', minutos: 90, valorHora: 400, descricao: 'Elaboração da contestação',
    timekeeperId: 'TK1', timekeeperNome: 'Helena Prado', timekeeperClasse: 'PT',
    utbmsTarefa: 'L120', utbmsAtividade: 'A103',
  };

  it('minutos viram horas com duas casas', () => {
    expect(horasDe(90)).toBe(1.5);
    expect(horasDe(15)).toBe(0.25);
    expect(horasDe(50)).toBe(0.83);
  });

  it('o arquivo tem a linha de versão, a de campos e uma por item, todas fechadas em []', () => {
    const r = gerarLedes1998B(cab, [linha, { ...linha, data: '2026-03-11', minutos: 60 }]);
    const linhas = r.arquivo.trimEnd().split('\r\n');
    expect(linhas[0]).toBe('LEDES1998B[]');
    expect(linhas[1]!.startsWith('INVOICE_DATE|INVOICE_NUMBER|CLIENT_ID|')).toBe(true);
    expect(linhas).toHaveLength(4);
    expect(linhas.every((l) => l.endsWith('[]'))).toBe(true);
    // 24 campos: 23 barras por linha de item.
    expect(linhas[2]!.replace(/\[\]$/, '').split('|')).toHaveLength(24);
  });

  it('o total é a soma das linhas, e cada linha traz as suas horas e o seu valor', () => {
    const r = gerarLedes1998B(cab, [linha, { ...linha, minutos: 60 }]);
    expect(r.total).toBe(1000);                   // 1,5h × 400 + 1h × 400
    expect(r.linhas).toBe(2);
    const item = r.arquivo.split('\r\n')[2]!.split('|');
    expect(item[0]).toBe('20260331');             // data da fatura, AAAAMMDD
    expect(item[2]).toBe('ACME');
    expect(item[10]).toBe('1.5');                 // unidades (horas)
    expect(item[12]).toBe('600.00');              // total da linha
    expect(item[14]).toBe('L120');
    expect(item[16]).toBe('A103');
    expect(item[19]).toBe('LF-1');
  });

  it('diz o que falta em vez de mandar um arquivo que o cliente vai recusar', () => {
    const r = gerarLedes1998B({ ...cab, lawFirmId: null, clientId: null }, [{ ...linha, utbmsTarefa: null }]);
    expect(r.faltando.join(' ')).toContain('LAW_FIRM_ID');
    expect(r.faltando.join(' ')).toContain('CLIENT_ID');
    expect(r.faltando.join(' ')).toContain('códigos UTBMS de 1 linha');
  });

  it('barra vertical e quebra de linha na descrição não quebram o arquivo', () => {
    const r = gerarLedes1998B(cab, [{ ...linha, descricao: 'Contestação | parte 1\nparte 2' }]);
    const linhas = r.arquivo.trimEnd().split('\r\n');
    expect(linhas).toHaveLength(3);
    expect(linhas[2]!.replace(/\[\]$/, '').split('|')).toHaveLength(24);
    expect(linhas[2]).toContain('Contestação parte 1 parte 2');
  });

  it('a planilha sai com ponto e vírgula, vírgula decimal e o total no fim', () => {
    const csv = gerarPlanilhaFatura(cab, [linha]);
    expect(csv.startsWith('﻿')).toBe(true);
    const linhas = csv.trimEnd().split('\r\n');
    expect(linhas.some((l) => l.startsWith('Data;Profissional;'))).toBe(true);
    expect(csv).toContain('10/03/2026');
    expect(csv).toContain('1,5');
    expect(csv).toContain('600,00');
    expect(linhas.at(-1)).toContain('600,00');
  });

  it('a planilha e o LEDES dão o mesmo total: é a mesma lista de horas', () => {
    const linhas = [linha, { ...linha, minutos: 35, valorHora: 250 }];
    const csv = gerarPlanilhaFatura(cab, linhas);
    expect(csv).toContain(String(gerarLedes1998B(cab, linhas).total.toFixed(2)).replace('.', ','));
  });
});
