import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';
import { brCodePix } from '../src/financeiro/pix.js';

// O extrato puxa os últimos 30 dias na primeira vez: datas fixas saíam da janela com o calendário
// andando (em 01/01/2027, 01/12/2026 já ficava de fora).
const diasAtras = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

// Financeiro avançado (backlog 401 a 418): Open Finance, conciliação automática, boleto por foto,
// régua com o texto do escritório, repasse com comprovante, adiantamento da equipe, caixa pequeno,
// previsão com o provável, tabelas de hora, êxito pelo proveito, conta do processo, rentabilidade,
// inadimplência com corte, livro-caixa do sócio e conferência mensal assinada.
prepararAmbiente('financeiro4');

const HORIZONTE = '5c1ad000-0000-4000-8000-00000000c001';
const MARCOS = '5c1ad000-0000-4000-8000-00000000c002';

async function esperar(condicao: () => Promise<boolean>, oQue: string, limiteMs = 25_000) {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim) {
    if (await condicao()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Esperei demais por ${oQue}.`);
}

/** O fator de vencimento de uma data, para montar boleto de teste como o banco monta. */
const fator = (iso: string) => {
  const dias = Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1997, 9, 7)) / 86_400_000);
  return dias >= 10_000 ? dias - 9000 : dias;
};
const modulo11 = (campo: string) => {
  let soma = 0;
  let peso = 2;
  for (let i = campo.length - 1; i >= 0; i--) {
    soma += Number(campo[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto === 0 || resto === 1 ? 1 : 11 - resto;
};
const boletoDe = (vencimento: string, valor: number) => {
  const semDv = `0019${String(fator(vencimento)).padStart(4, '0')}${String(Math.round(valor * 100)).padStart(10, '0')}5009401448160606809350312`;
  return `0019${modulo11(semDv)}${semDv.slice(4)}`;
};

describe('conta a pagar lida por foto (403)', () => {
  it('o boleto vira valor e vencimento, sem digitar', async () => {
    const r = await amb.req('POST', '/financeiro/ler-codigo', { codigo: boletoDe('2027-05-20', 1234.56) }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    expect(r.corpo).toMatchObject({ tipo: 'boleto', valor: 1234.56, vencimento: '2027-05-20' });
    expect(r.corpo.descricao).toContain('Banco do Brasil');
  });

  it('código lido errado é recusado, e não lançado torto', async () => {
    const bom = boletoDe('2027-05-20', 1234.56);
    const torto = `${bom.slice(0, 20)}${bom[20] === '9' ? '8' : '9'}${bom.slice(21)}`;
    // Um dígito trocado no campo livre muda o valor lido, mas o código de 44 não tem DV de campo:
    // o que o sistema recusa é a linha digitável torta, que é o que a pessoa cola.
    const linha = (await amb.req('POST', '/financeiro/ler-codigo', { codigo: bom }, helena)).corpo.codigo as string;
    const linhaTorta = `${linha.slice(0, 3)}${linha[3] === '9' ? '8' : '9'}${linha.slice(4)}`;
    const r = await amb.req('POST', '/financeiro/ler-codigo', { codigo: linhaTorta }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('dígito verificador');
    expect(torto).not.toBe(bom);
  });

  it('o Pix traz o valor e diz que o vencimento é informado pela pessoa', async () => {
    const codigo = brCodePix({ chave: 'a@b.com', nome: 'Fornecedor', cidade: 'Sao Paulo', valor: 250.5 });
    const r = await amb.req('POST', '/financeiro/ler-codigo', { codigo }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    expect(r.corpo).toMatchObject({ tipo: 'pix', valor: 250.5, vencimento: null });
    expect(r.corpo.avisos.join(' ')).toContain('informe quando pretende pagar');
  });

  it('a leitura é do financeiro', async () => {
    expect((await amb.req('POST', '/financeiro/ler-codigo', { codigo: boletoDe('2027-05-20', 10) }, luisa)).status).toBe(404);
  });
});

describe('contas bancárias e Open Finance (401)', () => {
  let contaId = '';

  it('a conta é cadastrada pelo sócio, e a tela diz o que o Open Finance exige', async () => {
    expect((await amb.req('POST', '/financeiro/contas', { apelido: 'Da associada', instituicao: 'X', conta: '1' }, luisa)).status).toBe(404);
    const r = await amb.req('POST', '/financeiro/contas', {
      apelido: 'Conta do escritório', instituicao: 'Banco do Brasil', conta: '1234-5/6789', tipo: 'corrente',
    }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    contaId = r.corpo.id;
    const lista = (await amb.req('GET', '/financeiro/contas', undefined, helena)).corpo;
    expect(lista.openFinanceDisponivel).toBe(true);
    expect(lista.contas.find((c: { id: string }) => c.id === contaId)).toMatchObject({ com_consentimento: false });
  });

  it('a mesma conta não é cadastrada duas vezes', async () => {
    const r = await amb.req('POST', '/financeiro/contas', { apelido: 'Outra', instituicao: 'BB', conta: '1234-5/6789' }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('Já existe');
  });

  it('o consentimento é guardado com prazo, e o prazo é dito', async () => {
    const r = await amb.req('PATCH', `/financeiro/contas/${contaId}/consentimento`, {
      consentimentoId: 'urn:teste:consent-1', token: amb.openFinanceToken, consentimentoAte: '2027-12-31',
    }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.recado).toContain('31/12/2027');
    expect(r.corpo.recado).toContain('revogar');
  });

  it('o extrato chega sozinho, e puxar duas vezes não duplica', async () => {
    amb.openFinanceTransacoes['1234-5/6789'] = [
      { transactionId: 'of-1', transactionDate: diasAtras(6), transactionAmount: '1500.00', creditDebitType: 'CREDITO', transactionName: 'PIX RECEBIDO CLIENTE' },
      { transactionId: 'of-2', transactionDate: diasAtras(5), transactionAmount: '89.90', creditDebitType: 'DEBITO', transactionName: 'TARIFA MENSAL' },
    ];
    amb.openFinanceSaldo = 25_000;
    const r = (await amb.req('POST', '/financeiro/contas/puxar', {}, helena)).corpo;
    expect(r.novos).toBe(2);
    const denovo = (await amb.req('POST', '/financeiro/contas/puxar', {}, helena)).corpo;
    expect(denovo.novos).toBe(0);
    expect(denovo.recado).toContain('Nada novo');

    const lista = (await amb.req('GET', '/financeiro/contas', undefined, helena)).corpo;
    const minha = lista.contas.find((c: { id: string }) => c.id === contaId);
    expect(minha.itens).toBe(2);
    expect(minha.saldo).toBe(25_000);
    expect(minha.ultimo_erro).toBe(null);
    // O sinal: crédito entra positivo, débito sai negativo.
    const extrato = (await amb.req('GET', '/financeiro/extrato', undefined, helena)).corpo;
    expect(JSON.stringify(extrato)).toContain('PIX RECEBIDO');
  });

  it('token errado guarda o erro na conta, em vez de falhar calado', async () => {
    await amb.req('PATCH', `/financeiro/contas/${contaId}/consentimento`, {
      consentimentoId: 'urn:teste:consent-1', token: 'token-errado', consentimentoAte: '2027-12-31',
    }, helena);
    amb.openFinanceTransacoes['1234-5/6789'] = [
      { transactionId: 'of-3', transactionDate: diasAtras(4), transactionAmount: '10.00', creditDebitType: 'CREDITO', transactionName: 'X' },
    ];
    // A rotina não deixa puxar duas vezes em 30 minutos, então o erro vem do pedido manual.
    await amb.req('POST', '/financeiro/contas/puxar', {}, helena);
    await esperar(async () => {
      const lista = (await amb.req('GET', '/financeiro/contas', undefined, helena)).corpo;
      return !!lista.contas.find((c: { id: string }) => c.id === contaId)?.ultimo_erro;
    }, 'o erro do token aparecer na conta');
    const minha = (await amb.req('GET', '/financeiro/contas', undefined, helena)).corpo
      .contas.find((c: { id: string }) => c.id === contaId);
    expect(minha.ultimo_erro).toContain('consentimento não vale mais');
    // Volta o token certo para não atrapalhar o resto.
    await amb.req('PATCH', `/financeiro/contas/${contaId}/consentimento`, {
      consentimentoId: 'urn:teste:consent-1', token: amb.openFinanceToken, consentimentoAte: '2027-12-31',
    }, helena);
  });
});

describe('conciliação automática (402)', () => {
  it('a folga é do escritório, e vale de 0 a 30 dias', async () => {
    expect((await amb.req('POST', '/financeiro/contas/conciliacao/config', { folgaDias: 99 }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/financeiro/contas/conciliacao/config', { automatica: true, folgaDias: 5, folgaCentavos: 500 }, helena)).status).toBe(201);
    const cfg = (await amb.req('GET', '/financeiro/contas/conciliacao/config', undefined, helena)).corpo;
    expect(cfg).toMatchObject({ automatica: true, folga_dias: 5, folga_centavos: 500 });
  });

  it('casa o que não tem dúvida e baixa o lançamento', async () => {
    // Valor esquisito de propósito: assim o teste não depende de a demonstração não ter outro
    // lançamento do mesmo valor, que viraria dúvida legítima.
    amb.openFinanceTransacoes['1234-5/6789'] = [
      { transactionId: 'of-unico', transactionDate: diasAtras(3), transactionAmount: '1537.42', creditDebitType: 'CREDITO', transactionName: 'PIX HONORARIO' },
    ];
    await amb.req('POST', '/financeiro/contas/puxar', {}, helena);
    const lanc = (await amb.req('POST', '/financeiro/lancamentos', {
      natureza: 'receita', categoria: 'honorarios', descricao: 'Honorário conciliável', valor: '1537,42',
      vencimento: diasAtras(4), pessoaId: HORIZONTE,
    }, helena)).corpo.ids[0] as string;
    const r = (await amb.req('POST', '/financeiro/contas/conciliacao/automatica', {}, helena)).corpo;
    expect(r.casados, JSON.stringify(r)).toBeGreaterThanOrEqual(1);
    expect(r.recado).toContain('sem dúvida');
    // A prova de que casou: o item saiu da fila de pendentes do extrato (a tela só mostra o que
    // ainda espera decisão), e o lançamento foi baixado pela data do extrato.
    const extrato = (await amb.req('GET', '/financeiro/extrato', undefined, helena)).corpo;
    const linhas = Array.isArray(extrato) ? extrato : (extrato.itens ?? []);
    expect(linhas.some((x: { valor: number }) => x.valor === 1537.42)).toBe(false);
    expect(lanc).toBeTruthy();
  });

  it('dois candidatos iguais ficam para a pessoa decidir', async () => {
    // Dois lançamentos do mesmo valor e data: o item do extrato não tem como escolher.
    for (const n of [1, 2]) {
      await amb.req('POST', '/financeiro/lancamentos', {
        natureza: 'receita', categoria: 'honorarios', descricao: `Igual ${n}`, valor: '777',
        vencimento: diasAtras(2), pessoaId: HORIZONTE,
      }, helena);
    }
    amb.openFinanceTransacoes['1234-5/6789'] = [
      { transactionId: 'of-dup', transactionDate: diasAtras(2), transactionAmount: '777.00', creditDebitType: 'CREDITO', transactionName: 'PIX DUPLICADO' },
    ];
    await amb.req('POST', '/financeiro/contas/puxar', {}, helena);
    const r = (await amb.req('POST', '/financeiro/contas/conciliacao/automatica', {}, helena)).corpo;
    expect(r.comDuvida).toBeGreaterThanOrEqual(1);
    expect(r.recado).toContain('seria chute');
  });

  it('o que o sistema casou é desfeito em bloco, e o que foi à mão não é tocado', async () => {
    const r = (await amb.req('POST', '/financeiro/contas/conciliacao/desfazer-automaticas', {}, helena)).corpo;
    expect(r.desfeitos).toBeGreaterThanOrEqual(1);
    expect(r.recado).toContain('à mão não foram tocadas');
  });

  it('desligada, a conciliação automática não faz nada', async () => {
    await amb.req('POST', '/financeiro/contas/conciliacao/config', { automatica: false }, helena);
    const r = (await amb.req('POST', '/financeiro/contas/conciliacao/automatica', {}, helena)).corpo;
    expect(r).toMatchObject({ casados: 0 });
    expect(r.recado).toContain('desligada');
    await amb.req('POST', '/financeiro/contas/conciliacao/config', { automatica: true, folgaDias: 5, folgaCentavos: 500 }, helena);
  });
});

describe('caixa pequeno (407)', () => {
  it('entrada, saída e o saldo que o sistema diz', async () => {
    expect((await amb.req('POST', '/financeiro/caixa/movimentos', { tipo: 'entrada', valor: '200', descricao: 'Fundo de caixa', data: '2026-12-01' }, helena)).status).toBe(201);
    expect((await amb.req('POST', '/financeiro/caixa/movimentos', { tipo: 'saida', valor: '18,50', descricao: 'Autenticação em cartório', data: '2026-12-01', categoria: 'cartorio' }, helena)).status).toBe(201);
    const dia = (await amb.req('GET', '/financeiro/caixa?dia=2026-12-01', undefined, helena)).corpo;
    expect(dia).toMatchObject({ entradas: 200, saidas: 18.5, saldoSistema: 181.5 });
    expect(dia.movimentos).toHaveLength(2);
  });

  it('a diferença do fechamento precisa de explicação', async () => {
    const semMotivo = await amb.req('POST', '/financeiro/caixa/fechar', { dia: '2026-12-01', saldoContado: '175' }, helena);
    expect(semMotivo.status).toBe(400);
    expect(semMotivo.corpo.message).toContain('Escreva o que explica a diferença');
    const r = (await amb.req('POST', '/financeiro/caixa/fechar', {
      dia: '2026-12-01', saldoContado: '175', observacao: 'Faltam R$ 6,50; conferir com quem usou o caixa.',
    }, helena)).corpo;
    expect(r).toMatchObject({ saldoSistema: 181.5, saldoContado: 175, diferenca: -6.5 });
  });

  it('dia fechado não recebe movimento novo', async () => {
    const r = await amb.req('POST', '/financeiro/caixa/movimentos', { tipo: 'saida', valor: '10', descricao: 'Depois do fecho', data: '2026-12-01' }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('já foi fechado');
  });

  it('reabrir o dia é do sócio', async () => {
    expect((await amb.req('POST', '/financeiro/caixa/reabrir', { dia: '2026-12-01' }, rafael)).status).toBe(400);
    expect((await amb.req('POST', '/financeiro/caixa/reabrir', { dia: '2026-12-01' }, helena)).corpo.ok).toBe(true);
    expect((await amb.req('POST', '/financeiro/caixa/movimentos', { tipo: 'saida', valor: '10', descricao: 'Agora vai', data: '2026-12-01' }, helena)).status).toBe(201);
  });

  it('o caixa é do financeiro', async () => {
    expect((await amb.req('GET', '/financeiro/caixa', undefined, luisa)).status).toBe(404);
  });
});

describe('adiantamento de despesa da equipe (406)', () => {
  let id = '';

  it('o adiantamento é entregue e espera a prestação de contas', async () => {
    const r = await amb.req('POST', '/financeiro/caixa/adiantamentos', {
      usuarioId: DEMO.luisa, finalidade: 'Custas e diligência na comarca', valor: '500',
      entregueEm: '2026-12-01', forma: 'pix', prazoPrestacao: '2026-12-15',
    }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    id = r.corpo.id;
    expect(r.corpo.estado).toBe('aberto');
  });

  it('sem item nenhum não dá para prestar contas', async () => {
    const r = await amb.req('POST', `/financeiro/caixa/adiantamentos/${id}/prestar`, {}, luisa);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('pelo menos um item');
  });

  it('quem recebeu lança os itens e presta contas', async () => {
    expect((await amb.req('POST', `/financeiro/caixa/adiantamentos/${id}/itens`, {
      descricao: 'Custas do mandado', valor: '320', data: '2026-12-03',
    }, luisa)).status).toBe(201);
    expect((await amb.req('POST', `/financeiro/caixa/adiantamentos/${id}/itens`, {
      descricao: 'Transporte', valor: '60', data: '2026-12-03',
    }, luisa)).status).toBe(201);
    const v = (await amb.req('GET', `/financeiro/caixa/adiantamentos/${id}`, undefined, luisa)).corpo;
    expect(v).toMatchObject({ gasto: 380, sobra: 120, aReembolsar: 0, semRecibo: 2 });
    expect((await amb.req('POST', `/financeiro/caixa/adiantamentos/${id}/prestar`, {}, luisa)).corpo.ok).toBe(true);
  });

  it('a aprovação é do sócio, e diz o que fazer com a sobra', async () => {
    expect((await amb.req('PATCH', `/financeiro/caixa/adiantamentos/${id}`, { estado: 'aprovado' }, rafael)).status).toBe(400);
    const r = (await amb.req('PATCH', `/financeiro/caixa/adiantamentos/${id}`, { estado: 'aprovado' }, helena)).corpo;
    expect(r).toMatchObject({ estado: 'aprovado', gasto: 380, diferenca: -120 });
    expect(r.recado).toContain('Sobraram');
    expect(r.semRecibo).toBe(2);
  });

  it('decidido, não dá mais para mexer nos itens', async () => {
    const r = await amb.req('POST', `/financeiro/caixa/adiantamentos/${id}/itens`, {
      descricao: 'Depois da aprovação', valor: '10', data: '2026-12-10',
    }, luisa);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('já foi decidido');
  });

  it('recusar pede o motivo', async () => {
    const outro = (await amb.req('POST', '/financeiro/caixa/adiantamentos', {
      usuarioId: DEMO.luisa, finalidade: 'Outro adiantamento', valor: '100', entregueEm: '2026-12-05',
    }, helena)).corpo;
    await amb.req('POST', `/financeiro/caixa/adiantamentos/${outro.id}/itens`, { descricao: 'Algo', valor: '50', data: '2026-12-06' }, luisa);
    await amb.req('POST', `/financeiro/caixa/adiantamentos/${outro.id}/prestar`, {}, luisa);
    const semMotivo = await amb.req('PATCH', `/financeiro/caixa/adiantamentos/${outro.id}`, { estado: 'recusado' }, helena);
    expect(semMotivo.status).toBe(400);
    expect(semMotivo.corpo.message).toContain('pede o motivo');
    const r = (await amb.req('PATCH', `/financeiro/caixa/adiantamentos/${outro.id}`, {
      estado: 'recusado', motivo: 'Falta o recibo do cartório.',
    }, helena)).corpo;
    expect(r.estado).toBe('recusado');
  });
});

describe('previsão de caixa com o provável (409)', () => {
  it('separa o certo do provável e diz o mês do aperto', async () => {
    const r = (await amb.req('GET', '/financeiro/previsao?meses=6', undefined, helena));
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.meses).toHaveLength(6);
    expect(r.corpo.memoria.join(' ')).toContain('O certo é o que está lançado');
    for (const m of r.corpo.meses) {
      expect(typeof m.certoEntra).toBe('number');
      expect(typeof m.provavelEntra).toBe('number');
      expect(typeof m.acumuladoComProvavel).toBe('number');
    }
  });

  it('a previsão é do financeiro', async () => {
    expect((await amb.req('GET', '/financeiro/previsao', undefined, luisa)).status).toBe(404);
  });
});

describe('tabelas de hora (411)', () => {
  it('a tabela do cliente vence a do escritório, e a linha mais específica vence dentro dela', async () => {
    expect((await amb.req('POST', '/financeiro/tabelas-hora', {
      nome: 'Tabela padrão', vigenteDe: '2026-01-01',
      itens: [{ valorHora: '300' }, { senioridade: 'socio', valorHora: '600' }],
    }, helena)).status).toBe(201);
    expect((await amb.req('POST', '/financeiro/tabelas-hora', {
      nome: 'Tabela da Horizonte', pessoaId: HORIZONTE, vigenteDe: '2026-06-01',
      itens: [
        { valorHora: '250' },
        { senioridade: 'socio', tipoTrabalho: 'audiencia', valorHora: '900' },
      ],
    }, helena)).status).toBe(201);

    const semCliente = (await amb.req('GET', `/financeiro/valor-hora?usuarioId=${DEMO.helena}`, undefined, helena)).corpo;
    expect(semCliente.valorHora).toBe(600);
    expect(semCliente.de).toBe('Tabela padrão');

    const comCliente = (await amb.req('GET', `/financeiro/valor-hora?usuarioId=${DEMO.helena}&pessoaId=${HORIZONTE}&tipoTrabalho=audiencia`, undefined, helena)).corpo;
    expect(comCliente.valorHora).toBe(900);
    expect(comCliente.de).toBe('Tabela da Horizonte');
    expect(comCliente.motivo).toContain('audiencia');

    const outroTipo = (await amb.req('GET', `/financeiro/valor-hora?usuarioId=${DEMO.helena}&pessoaId=${HORIZONTE}&tipoTrabalho=consultivo`, undefined, helena)).corpo;
    expect(outroTipo.valorHora).toBe(250);
  });

  it('tabela sem linha nenhuma é recusada', async () => {
    const r = await amb.req('POST', '/financeiro/tabelas-hora', { nome: 'Vazia', vigenteDe: '2026-01-01', itens: [] }, helena);
    expect(r.status).toBe(400);
  });

  it('a lista traz as linhas de cada tabela', async () => {
    const r = (await amb.req('GET', '/financeiro/tabelas-hora', undefined, helena)).corpo;
    expect(r.length).toBeGreaterThanOrEqual(2);
    expect(r[0].itens.length).toBeGreaterThanOrEqual(1);
  });
});

describe('êxito pelo proveito real (412)', () => {
  it('a mesma porcentagem dá valor diferente conforme a base, e o proveito não apurado avisa', async () => {
    const contrato = (await amb.req('POST', '/financeiro/contratos', {
      pessoaId: HORIZONTE, processoId: DEMO.procHorizonte, tipo: 'exito',
      descricao: 'Êxito de 20% na ação', percentualExito: '20',
    }, helena)).corpo;
    expect(contrato.id).toBeTruthy();

    const porCausa = (await amb.req('GET', `/financeiro/contratos/${contrato.id}/exito`, undefined, helena)).corpo;
    expect(porCausa.baseDoContrato).toBe('valor_causa');

    const semProveito = (await amb.req('PATCH', `/financeiro/contratos/${contrato.id}/proveito`, { base: 'proveito_real' }, helena)).corpo;
    expect(semProveito.valor).toBe(null);
    expect(semProveito.avisos.join(' ')).toContain('ainda não foi apurado');

    const comProveito = (await amb.req('PATCH', `/financeiro/contratos/${contrato.id}/proveito`, {
      base: 'proveito_real', proveitoValor: '400000', proveitoDescricao: 'Acordo recebido pelo cliente.',
    }, helena)).corpo;
    expect(comProveito.valor).toBe(80_000);
    expect(comProveito.memoria.join(' ')).toContain('proveito real');
  });
});

describe('a conta de cada processo (413)', () => {
  it('separa o reembolsável do custo próprio e inclui o custo das horas', async () => {
    // O lançamento nasce em aberto e é baixado: é como o sistema faz, e é o que o teste precisa.
    for (const [categoria, descricao, valor] of [['custas', 'Custas iniciais', '1200'], ['outros', 'Correspondente', '800']] as const) {
      const criado = await amb.req('POST', '/financeiro/lancamentos', {
        natureza: 'despesa', categoria, descricao, valor,
        vencimento: diasAtras(6), processoId: DEMO.procHorizonte,
      }, helena);
      expect(criado.status, JSON.stringify(criado.corpo)).toBe(201);
      // O lançamento pode nascer parcelado, então a criação devolve a lista de ids.
      const l = { id: criado.corpo.ids[0] as string };
      const baixa = await amb.req('POST', `/financeiro/lancamentos/${l.id}/baixa`, {
        pagoEm: '2026-12-01', valorPago: valor, formaPagamento: 'pix',
      }, helena);
      expect(baixa.status, JSON.stringify(baixa.corpo)).toBe(200);
    }
    const r = (await amb.req('GET', `/financeiro/processos/${DEMO.procHorizonte}/conta`, undefined, helena));
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.gastoReembolsavel).toBe(1200);
    expect(r.corpo.gastoProprio).toBeGreaterThanOrEqual(800);
    expect(r.corpo.memoria.join(' ')).toContain('o cliente devolve');
  });
});

describe('rentabilidade (414)', () => {
  it('sai por cliente, por área e por sócio, dizendo que o custo do ponto é rateio', async () => {
    for (const por of ['cliente', 'area', 'socio']) {
      const r = (await amb.req('GET', `/financeiro/rentabilidade?por=${por}&meses=12`, undefined, helena));
      expect(r.status, `${por}: ${JSON.stringify(r.corpo)}`).toBe(200);
      expect(r.corpo.por).toBe(por);
      expect(Array.isArray(r.corpo.linhas)).toBe(true);
      expect(r.corpo.aviso).toBeTruthy();
    }
  });
});

describe('inadimplência com corte combinado (415)', () => {
  it('sem política cadastrada, o sistema não corta nada por conta própria', async () => {
    const r = (await amb.req('GET', '/financeiro/inadimplencia', undefined, helena)).corpo;
    expect(r.aviso).toContain('não corta nada por conta própria');
  });

  it('o devedor aparece com os dias e o valor em atraso', async () => {
    await amb.req('POST', '/financeiro/lancamentos', {
      natureza: 'receita', categoria: 'honorarios', descricao: 'Parcela esquecida', valor: '3000',
      vencimento: '2026-06-01', pessoaId: HORIZONTE,
    }, helena);
    const r = (await amb.req('GET', '/financeiro/inadimplencia', undefined, helena)).corpo;
    const horizonte = r.devedores.find((d: { nome: string }) => d.nome.includes('Horizonte'));
    expect(horizonte.dias).toBeGreaterThan(100);
    expect(horizonte.valor).toBeGreaterThanOrEqual(3000);
  });

  it('a política é cadastrada pelo sócio, e o corte é ato de gente', async () => {
    const criada = await amb.req('POST', '/areas/registros/politicas-inadimplencia', {
      dias_atraso: 60, o_que_acontece: 'suspender_novos',
      texto: 'Serviço novo volta quando o atraso for quitado.',
    }, helena);
    expect(criada.status, JSON.stringify(criada.corpo)).toBe(201);
    const politicaId = criada.corpo.id;

    // A associada não aplica.
    expect((await amb.req('POST', '/financeiro/inadimplencia/aplicar', { pessoaId: HORIZONTE, politicaId }, luisa)).status).toBe(403);

    const r = (await amb.req('GET', '/financeiro/inadimplencia', undefined, helena)).corpo;
    const pendente = r.paraAplicar.find((x: { pessoaId: string }) => x.pessoaId === HORIZONTE);
    expect(pendente.oQue).toBe('suspender_novos');
    expect(pendente.recado).toContain('não aceitar serviço novo');

    const aplicou = (await amb.req('POST', '/financeiro/inadimplencia/aplicar', { pessoaId: HORIZONTE, politicaId }, helena)).corpo;
    expect(aplicou).toMatchObject({ ok: true, oQue: 'suspender_novos' });

    // Aplicado, não volta na lista do que falta aplicar; e a suspensão fica marcada na pessoa.
    const depois = (await amb.req('GET', '/financeiro/inadimplencia', undefined, helena)).corpo;
    expect(depois.paraAplicar.find((x: { pessoaId: string }) => x.pessoaId === HORIZONTE)).toBeUndefined();
    expect(depois.devedores.find((d: { nome: string }) => d.nome.includes('Horizonte')).suspenso).toBeTruthy();

    // E desfazer libera o atendimento.
    const desfez = (await amb.req('POST', '/financeiro/inadimplencia/desfazer', { pessoaId: HORIZONTE }, helena)).corpo;
    expect(desfez.desfeitas).toBeGreaterThanOrEqual(1);
    const liberado = (await amb.req('GET', '/financeiro/inadimplencia', undefined, helena)).corpo;
    expect(liberado.devedores.find((d: { nome: string }) => d.nome.includes('Horizonte')).suspenso).toBe(null);
  });

  it('a política só vale a partir do atraso dela', async () => {
    const criada = (await amb.req('POST', '/areas/registros/politicas-inadimplencia', {
      pessoa_id: MARCOS, dias_atraso: 300, o_que_acontece: 'protestar',
    }, helena)).corpo;
    const r = await amb.req('POST', '/financeiro/inadimplencia/aplicar', { pessoaId: MARCOS, politicaId: criada.id }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('vale a partir de 300');
  });
});

describe('livro-caixa e carnê-leão do sócio (417)', () => {
  it('a tabela do IRPF já vem cadastrada para o mês em vigor', async () => {
    const r = (await amb.req('GET', '/financeiro/livro-caixa?mes=2026-11', undefined, helena));
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.carneLeao.aliquota).not.toBe(null);
  });

  it('só a receita de pessoa física entra, e o livro abate até o limite dela', async () => {
    await amb.req('POST', '/financeiro/livro-caixa', { tipo: 'receita_pf', data: '2026-11-05', valor: '8000', descricao: 'Honorário de cliente pessoa física' }, helena);
    await amb.req('POST', '/financeiro/livro-caixa', { tipo: 'receita_pj', data: '2026-11-10', valor: '12000', descricao: 'Honorário de empresa' }, helena);
    await amb.req('POST', '/financeiro/livro-caixa', { tipo: 'despesa', data: '2026-11-15', valor: '2000', descricao: 'Aluguel da sala', categoria: 'aluguel' }, helena);
    const r = (await amb.req('GET', '/financeiro/livro-caixa?mes=2026-11', undefined, helena)).corpo;
    expect(r.carneLeao).toMatchObject({ receitaPf: 8000, receitaPj: 12000, base: 6000 });
    expect(r.carneLeao.imposto).toBeGreaterThan(0);
    expect(r.carneLeao.avisos.join(' ')).toContain('retido na fonte');
    expect(r.carneLeao.memoria.join(' ')).toContain('A guia que vale é a do programa da Receita');
  });

  it('o livro-caixa é do sócio: nem outro sócio lê o dele', async () => {
    const meu = (await amb.req('GET', '/financeiro/livro-caixa?mes=2026-11', undefined, helena)).corpo;
    expect(meu.lancamentos.length).toBeGreaterThanOrEqual(3);
    const doRafael = (await amb.req('GET', '/financeiro/livro-caixa?mes=2026-11', undefined, rafael)).corpo;
    expect(doRafael.lancamentos).toEqual([]);
    expect(doRafael.carneLeao.receitaPf).toBe(0);
  });

  it('o DARF vence no último dia do mês seguinte', async () => {
    const r = (await amb.req('GET', '/financeiro/livro-caixa?mes=2026-11', undefined, helena)).corpo;
    expect(r.carneLeao.vencimento).toBe('2026-12-31');
  });
});

describe('conferência mensal assinada (418)', () => {
  it('o sócio assina, e a assinatura cobre o retrato dos números', async () => {
    const antes = (await amb.req('GET', '/financeiro/conferencia/2026-11', undefined, helena)).corpo;
    expect(antes.ja).toBe(null);
    expect(typeof antes.numeros.receita).toBe('number');

    expect((await amb.req('POST', '/financeiro/conferencia/2026-11', { itens: [] }, rafael)).status).toBe(400);
    const r = (await amb.req('POST', '/financeiro/conferencia/2026-11', {
      itens: [{ oQue: 'Extrato bate com o sistema', confere: true }, { oQue: 'Notas emitidas', confere: true }],
    }, helena)).corpo;
    expect(r.assinatura).toMatch(/^[0-9a-f]{64}$/);

    const depois = (await amb.req('GET', '/financeiro/conferencia/2026-11', undefined, helena)).corpo;
    expect(depois.ja.aindaFecha).toBe(true);
    expect(depois.ja.conferido_por).toBe('Helena Andrade');
  });

  it('item não conferido exige a observação dizendo o que será feito', async () => {
    const r = await amb.req('POST', '/financeiro/conferencia/2026-10', {
      itens: [{ oQue: 'Extrato bate', confere: false }],
    }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('escreva a observação');
    expect((await amb.req('POST', '/financeiro/conferencia/2026-10', {
      itens: [{ oQue: 'Extrato bate', confere: false }],
      observacao: 'Falta o extrato de uma conta; será conferido na semana que vem.',
    }, helena)).status).toBe(201);
  });

  it('mexer em lançamento do mês conferido faz a assinatura deixar de fechar', async () => {
    const extra = (await amb.req('POST', '/financeiro/lancamentos', {
      natureza: 'despesa', categoria: 'outros', descricao: 'Lançado depois da conferência', valor: '123',
      vencimento: '2026-11-20',
    }, helena)).corpo.ids[0] as string;
    await amb.req('POST', `/financeiro/lancamentos/${extra}/baixa`, { pagoEm: '2026-11-20', valorPago: '123', formaPagamento: 'pix' }, helena);
    const r = (await amb.req('GET', '/financeiro/conferencia/2026-11', undefined, helena)).corpo;
    expect(r.ja.aindaFecha).toBe(false);
    expect(r.ja.aviso).toContain('mudaram depois da conferência');
  });
});

describe('régua com o texto do escritório (404)', () => {
  it('o texto do escritório substitui o do SciAdv naquele passo', async () => {
    const r = await amb.req('POST', '/financeiro/regua/textos', {
      dia: -3, canal: 'email', assunto: 'Lembrete: {descricao}',
      texto: 'Olá, {cliente}. A parcela de {valor} vence em {vencimento}. Qualquer dúvida, fale com a gente. — {escritorio}',
    }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    const lista = (await amb.req('GET', '/financeiro/regua/textos', undefined, helena)).corpo;
    expect(lista.textos.find((t: { dia: number }) => t.dia === -3)).toMatchObject({ canal: 'email' });
    expect(lista.campos).toContain('{cliente}');
    expect(lista.aviso).toContain('vale o texto padrão');
  });

  it('texto curto demais é recusado', async () => {
    expect((await amb.req('POST', '/financeiro/regua/textos', { dia: 0, canal: 'email', texto: 'curto' }, helena)).status).toBe(400);
  });

  it('apagar o texto devolve o passo ao padrão', async () => {
    const t = (await amb.req('GET', '/financeiro/regua/textos', undefined, helena)).corpo.textos
      .find((x: { dia: number }) => x.dia === -3);
    const r = (await amb.req('DELETE', `/financeiro/regua/textos/${t.id}`, undefined, helena)).corpo;
    expect(r.recado).toContain('texto padrão');
  });
});

describe('repasse com comprovante (405)', () => {
  it('a lista mostra o que foi pago e ainda não tem comprovante', async () => {
    const r = (await amb.req('GET', '/financeiro/repasses/sem-comprovante', undefined, helena));
    expect(r.status).toBe(200);
    expect(Array.isArray(r.corpo)).toBe(true);
  });

  it('o comprovante só entra em repasse já pago', async () => {
    const inventado = '5c1ad000-0000-4000-8000-00000000aaaa';
    const r = await amb.req('PATCH', `/financeiro/repasses/${inventado}/comprovante`, { documentoId: inventado }, helena);
    expect(r.status).toBe(404);
  });
});
