import { describe, expect, it } from 'vitest';
import { DEMO, pdfComTexto } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';
import { textoSatisfacao } from '../src/empresa/satisfacao-texto.js';

// Cliente empresa e departamento jurídico (backlog 386 a 400): diretrizes de faturamento, orçamento
// aprovado, fatura LEDES, portal da empresa, prazo combinado, consultivo, contrato de ponta a ponta,
// aprovações, contingência no padrão do cliente, parceiros, canal de denúncia, satisfação e reunião.
prepararAmbiente('empresa');

/** A Construtora Horizonte é o cliente pessoa jurídica da demonstração. */
const HORIZONTE = '5c1ad000-0000-4000-8000-00000000c001';
const MARCOS = '5c1ad000-0000-4000-8000-00000000c002';

const criar = async (chave: string, corpo: Record<string, unknown>, quem = helena) => {
  const r = await amb.req('POST', `/areas/registros/${chave}`, corpo, quem);
  expect(r.status, JSON.stringify(r.corpo)).toBe(201);
  return r.corpo;
};

describe('diretrizes de faturamento na hora de apontar (386)', () => {
  it('a hora do que o cliente não paga entra como não faturável, com o motivo', async () => {
    // A diretriz é por tipo de tarefa: o cliente paga o trabalho jurídico e não paga reunião interna.
    const tipos = (await amb.req('GET', '/pontos/tipos', undefined, helena)).corpo.itens;
    const tipoReuniao = tipos.find((t: { nome: string }) => t.nome.toLowerCase().includes('reuni')) ?? tipos[0];
    await criar('diretrizes-cliente', {
      pessoa_id: HORIZONTE, especie: 'faturamento', titulo: 'Não pago reunião interna',
      tipo_tarefa_id: tipoReuniao.id, faturavel: false, ativo: true,
    });
    // Uma tarefa daquele tipo: a hora lançada nela passa pela diretriz do cliente.
    const tarefa = (await amb.req('POST', '/tarefas', {
      titulo: 'Reunião interna da Horizonte', processoId: DEMO.procHorizonte,
      responsavelId: DEMO.helena, tipoTarefaId: tipoReuniao.id,
    }, helena)).corpo;
    const r = (await amb.req('POST', '/timesheet', {
      data: '2026-03-10', tempo: '1:00', tarefaId: tarefa.id, descricao: 'Reunião interna',
    }, helena));
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    expect(r.corpo.faturavel).toBe(false);
    expect(r.corpo.diretriz).toContain('Não pago reunião interna');
  });

  it('cliente sem diretriz não muda nada: a hora continua faturável', async () => {
    const r = (await amb.req('POST', '/timesheet', {
      data: '2026-03-10', tempo: '1:00', processoId: DEMO.procMarcos, descricao: 'Petição',
    }, helena));
    expect(r.corpo.faturavel).toBe(true);
    expect(r.corpo.diretriz).toBe(null);
  });

  it('a diretriz é da gestão: associada não cadastra', async () => {
    const r = await amb.req('POST', '/areas/registros/diretrizes-cliente', {
      pessoa_id: HORIZONTE, especie: 'faturamento', titulo: 'Da associada', faturavel: false,
    }, luisa);
    expect(r.status).toBe(403);
  });
});

describe('diretrizes na peça (393)', () => {
  it('aponta a palavra que o cliente não quer ver, e não trava', async () => {
    await criar('diretrizes-cliente', {
      pessoa_id: HORIZONTE, especie: 'peca', titulo: 'Nunca falar de acordo na inicial',
      texto: 'Não mencionar transação antes de autorização expressa.',
      proibido: 'transacao\nacordo', ativo: true,
    });
    const r = (await amb.req('POST', `/empresa/clientes/${HORIZONTE}/conferir-peca`, {
      texto: 'Excelência, o autor requer a condenação, sem prejuízo de eventual TRANSAÇÃO.',
    }, helena)).corpo;
    const ponto = r.pontos.find((p: { diretriz: string }) => p.diretriz === 'Nunca falar de acordo na inicial');
    expect(ponto.situacao).toBe('atencao');
    expect(ponto.comentario).toContain('"transacao"');
    expect(r.aviso).toContain('Nada está travado');
  });

  it('cliente sem diretriz de redação diz isso, em vez de ficar em silêncio', async () => {
    const r = (await amb.req('POST', `/empresa/clientes/${MARCOS}/conferir-peca`, { texto: 'Peça qualquer.' }, helena)).corpo;
    expect(r.pontos).toEqual([]);
    expect(r.aviso).toContain('não tem diretriz de redação');
  });
});

describe('orçamento por caso (387)', () => {
  let orcamento = '';

  it('o orçamento precisa de horas ou de valor', async () => {
    const r = await amb.req('POST', '/empresa/orcamentos', { pessoaId: HORIZONTE, titulo: 'Sem nada' }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('horas previstas');
  });

  it('nasce em rascunho, vai ao cliente e volta aprovado com o nome de quem aprovou', async () => {
    const r = await amb.req('POST', '/empresa/orcamentos', {
      pessoaId: HORIZONTE, processoId: DEMO.procHorizonte, titulo: 'Defesa na ação da Horizonte',
      horasPrevistas: 10, avisoPct: 80, escopo: 'Contestação e acompanhamento até a sentença.',
    }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    orcamento = r.corpo.id;
    expect(r.corpo.estado).toBe('rascunho');
    expect((await amb.req('PATCH', `/empresa/orcamentos/${orcamento}`, { estado: 'enviado' }, helena)).corpo.estado).toBe('enviado');
    // Aprovar sem dizer quem aprovou é recusado: é o nome que sustenta a cobrança depois.
    const semNome = await amb.req('PATCH', `/empresa/orcamentos/${orcamento}`, { estado: 'aprovado' }, helena);
    expect(semNome.status).toBe(400);
    expect(semNome.corpo.message).toContain('quem aprovou');
    expect((await amb.req('PATCH', `/empresa/orcamentos/${orcamento}`, { estado: 'aprovado', aprovadoPor: 'Diretoria jurídica' }, helena)).corpo.estado).toBe('aprovado');
  });

  it('a lista compara o aprovado com o que já foi feito, e diz onde está', async () => {
    const lista = (await amb.req('GET', `/empresa/orcamentos?pessoaId=${HORIZONTE}`, undefined, helena)).corpo;
    const meu = lista.find((o: { id: string }) => o.id === orcamento);
    expect(meu.situacao.pctHoras).toBeGreaterThanOrEqual(0);
    expect(meu.situacao.recado).toContain('aprovad');
  });

  it('orçamento é dinheiro: quem não vê o financeiro não vê', async () => {
    expect((await amb.req('GET', '/empresa/orcamentos', undefined, luisa)).corpo).toEqual([]);
  });
});

describe('consultivo e o prazo combinado (390 e 391)', () => {
  let demanda = '';

  it('o prazo combinado cadastrado diz, na criação, quando a resposta vence', async () => {
    await criar('sla-cliente', { pessoa_id: HORIZONTE, tipo: 'duvida', horas_resposta: 4, horas_entrega: 24, so_expediente: true });
    const r = await amb.req('POST', '/demandas', {
      pessoaId: HORIZONTE, tipo: 'duvida', titulo: 'Pode rescindir o contrato de locação?',
      solicitante: 'Compras', responsavelId: DEMO.luisa,
    }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    demanda = r.corpo.id;
    expect(r.corpo.prazoCombinado.soExpediente).toBe(true);
    expect(r.corpo.prazoCombinado.resposta).toBeTruthy();
    expect(r.corpo.prazoCombinado.entrega).toBeTruthy();
  });

  it('tipo sem prazo combinado não inventa prazo', async () => {
    const r = (await amb.req('POST', '/demandas', { pessoaId: HORIZONTE, tipo: 'parecer', titulo: 'Parecer sem SLA' }, helena)).corpo;
    expect(r.prazoCombinado).toBe(null);
  });

  it('a primeira mexida marca a primeira resposta sozinha', async () => {
    const antes = (await amb.req('GET', `/demandas/${demanda}`, undefined, helena)).corpo.demanda;
    expect(antes.primeira_resposta_em).toBe(null);
    await amb.req('PATCH', `/demandas/${demanda}`, { estado: 'em_andamento' }, luisa);
    const depois = (await amb.req('GET', `/demandas/${demanda}`, undefined, helena)).corpo.demanda;
    expect(depois.primeira_resposta_em).toBeTruthy();
    // E não é reescrita na segunda mexida.
    await amb.req('PATCH', `/demandas/${demanda}`, { titulo: 'Pode rescindir a locação?' }, luisa);
    expect((await amb.req('GET', `/demandas/${demanda}`, undefined, helena)).corpo.demanda.primeira_resposta_em).toBe(depois.primeira_resposta_em);
  });

  it('a hora apontada na demanda fica na demanda', async () => {
    expect((await amb.req('POST', '/timesheet', { data: '2026-03-11', tempo: '2:00', demandaId: demanda, descricao: 'Pesquisa' }, luisa)).status).toBe(201);
    const v = (await amb.req('GET', `/demandas/${demanda}`, undefined, helena)).corpo;
    expect(v.horas.some((h: { minutos: number }) => h.minutos === 120)).toBe(true);
  });

  it('entregar põe a data, e voltar atrás a tira (a trava do banco exige os dois juntos)', async () => {
    expect((await amb.req('PATCH', `/demandas/${demanda}`, { estado: 'entregue', entrega: 'Pode, com aviso de 30 dias.' }, luisa)).corpo.entregue_em).toBeTruthy();
    expect((await amb.req('PATCH', `/demandas/${demanda}`, { estado: 'em_andamento' }, luisa)).corpo.entregue_em).toBe(null);
    await amb.req('PATCH', `/demandas/${demanda}`, { estado: 'entregue' }, luisa);
  });

  it('demanda com hora apontada não é apagada: é cancelada', async () => {
    const r = await amb.req('DELETE', `/demandas/${demanda}`, undefined, helena);
    expect(r.status).toBe(404);
    expect(r.corpo.message).toContain('cancele');
  });

  it('a apuração mede o cumprimento e aponta os casos que estouraram', async () => {
    const r = (await amb.req('GET', `/empresa/clientes/${HORIZONTE}/prazo-combinado`, undefined, helena)).corpo;
    const duvida = r.apuracao.find((a: { tipo: string }) => a.tipo === 'duvida');
    expect(duvida.respondidas).toBeGreaterThanOrEqual(1);
    expect(duvida.acertoResposta).not.toBe(null);
  });

  it('cliente sem prazo combinado diz o que fazer', async () => {
    const r = (await amb.req('GET', `/empresa/clientes/${MARCOS}/prazo-combinado`, undefined, helena)).corpo;
    expect(r.apuracao).toEqual([]);
    expect(r.aviso).toContain('não tem prazo de resposta combinado');
  });
});

describe('aprovações do cliente (394)', () => {
  let pedido = '';

  it('diz se a diretriz exige a autorização, em vez de só registrar', async () => {
    await criar('diretrizes-cliente', {
      pessoa_id: HORIZONTE, especie: 'aprovacao', titulo: 'Recorrer sempre precisa de autorização',
      gatilho: 'recurso', ativo: true,
    });
    const exigido = (await amb.req('POST', '/empresa/aprovacoes', {
      pessoaId: HORIZONTE, processoId: DEMO.procHorizonte, tipo: 'recurso',
      titulo: 'Apelar da sentença', justificativa: 'Chance razoável de reverter.',
    }, helena)).corpo;
    pedido = exigido.id;
    expect(exigido.exigidoPelaDiretriz).toContain('Recorrer sempre precisa');

    const naoExigido = (await amb.req('POST', '/empresa/aprovacoes', {
      pessoaId: HORIZONTE, tipo: 'despesa', titulo: 'Cópia autenticada', valor: 50,
    }, helena)).corpo;
    expect(naoExigido.exigidoPelaDiretriz).toBe(null);
    expect(naoExigido.recado).toContain('Nenhuma diretriz');
  });

  it('a resposta por telefone é registrada com o nome de quem decidiu', async () => {
    const r = (await amb.req('PATCH', `/empresa/aprovacoes/${pedido}`, {
      estado: 'aprovada', decididaPor: 'Dra. Inês, jurídico', resposta: 'Pode apelar.',
    }, helena));
    expect(r.status).toBe(200);
    expect(r.corpo.estado).toBe('aprovada');
    // Decidir duas vezes não vale.
    expect((await amb.req('PATCH', `/empresa/aprovacoes/${pedido}`, { estado: 'recusada', decididaPor: 'Outro' }, helena)).status).toBe(404);
  });
});

describe('portal do cliente empresa (389, 390, 394 e 395)', () => {
  let token = '';

  it('o portal da empresa traz os blocos que a pessoa física não recebe', async () => {
    token = (await amb.req('POST', `/clientes/${HORIZONTE}/portal`, {}, helena)).corpo.token;
    expect(token).toBeTruthy();
    const r = (await amb.req('GET', `/portal/${token}/empresa`)).corpo;
    expect(r.empresa).toBe(true);
    expect(Array.isArray(r.demandas)).toBe(true);
    expect(r.prazoCombinado.length).toBeGreaterThanOrEqual(1);
    expect(r.contingencia.faixas.length).toBeGreaterThanOrEqual(1);
    expect(r.orcamentos.length).toBeGreaterThanOrEqual(1);
    // O portal comum continua funcionando igual.
    expect((await amb.req('GET', `/portal/${token}`)).corpo.processos.length).toBeGreaterThanOrEqual(1);
  });

  it('o portal da pessoa física não recebe os blocos da empresa', async () => {
    const tokenPf = (await amb.req('POST', `/clientes/${MARCOS}/portal`, {}, helena)).corpo.token;
    expect((await amb.req('GET', `/portal/${tokenPf}/empresa`)).corpo).toEqual({ empresa: false });
  });

  it('o cliente aprova pelo portal, dizendo quem é', async () => {
    const pendente = (await amb.req('POST', '/empresa/aprovacoes', {
      pessoaId: HORIZONTE, tipo: 'acordo', titulo: 'Acordo de R$ 50 mil', valor: 50_000,
    }, helena)).corpo.id;
    // Sem nome, não registra: é o nome que fica na autorização.
    expect((await amb.req('POST', `/portal/${token}/aprovacoes/${pendente}`, { aprovar: true })).status).toBe(400);
    const r = await amb.req('POST', `/portal/${token}/aprovacoes/${pendente}`, { aprovar: true, quem: 'Dra. Inês', resposta: 'De acordo.' });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.recado).toContain('Autorização registrada');
    const lista = (await amb.req('GET', `/empresa/aprovacoes?pessoaId=${HORIZONTE}`, undefined, helena)).corpo;
    expect(lista.find((a: { id: string }) => a.id === pendente)).toMatchObject({ estado: 'aprovada', decidida_por: 'Dra. Inês' });
    // E a decisão do cliente fica na trilha de auditoria.
    expect(JSON.stringify((await amb.req('GET', '/seguranca/auditoria?acao=aprovacao_cliente', undefined, helena)).corpo)).toContain('aprovacao_cliente');
  });

  it('o mesmo pedido não é decidido duas vezes pelo portal', async () => {
    const pendente = (await amb.req('POST', '/empresa/aprovacoes', { pessoaId: HORIZONTE, tipo: 'outro', titulo: 'Qualquer' }, helena)).corpo.id;
    expect((await amb.req('POST', `/portal/${token}/aprovacoes/${pendente}`, { aprovar: false, quem: 'Alguém' })).status).toBe(200);
    expect((await amb.req('POST', `/portal/${token}/aprovacoes/${pendente}`, { aprovar: true, quem: 'Alguém' })).status).toBe(400);
  });
});

describe('contingência no padrão do cliente (395)', () => {
  it('sai com os rótulos do cliente e separa o que ele provisiona', async () => {
    await criar('contingencia-cliente', {
      pessoa_id: HORIZONTE,
      mapa_risco: { alto: 'Provável', medio: 'Possível', baixo: 'Remoto' },
      provisiona: 'alto\nmedio',
      observacao: 'Fecha o balanço em 31 de dezembro.',
    });
    const r = (await amb.req('GET', `/empresa/clientes/${HORIZONTE}/contingencia`, undefined, helena)).corpo;
    expect(r.padraoDoCliente).toBe(true);
    expect(r.observacao).toContain('31 de dezembro');
    expect(r.linhas.length).toBeGreaterThanOrEqual(1);
    expect(typeof r.totalProvisionado).toBe('number');
    expect(typeof r.totalInformado).toBe('number');
  });

  it('a contingência é financeiro', async () => {
    expect((await amb.req('GET', `/empresa/clientes/${HORIZONTE}/contingencia`, undefined, luisa)).status).toBe(404);
  });
});

describe('fatura no formato do cliente (388)', () => {
  it('a prévia diz o total, o que está faltando e o que a diretriz tirou', async () => {
    await amb.req('POST', '/faturas/config', { lawFirmId: 'LF-TESTE', moeda: 'BRL' }, helena);
    const r = (await amb.req('GET', `/faturas/previa?pessoaId=${HORIZONTE}&de=2026-03-01&ate=2026-03-31`, undefined, helena));
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.cliente).toBe('Construtora Horizonte Ltda.');
    // A hora da reunião interna saiu por diretriz do cliente.
    expect(r.corpo.foraPorDiretriz.apontamentos).toBeGreaterThanOrEqual(1);
    // E o que falta é dito: o código do cliente não está cadastrado.
    expect(r.corpo.faltando.join(' ')).toContain('CLIENT_ID');
  });

  /** O arquivo da fatura é texto, não JSON: aqui a resposta é lida crua. */
  const baixar = async (formato: string) => {
    const r = await fetch(`${amb.api}/faturas/arquivo?pessoaId=${HORIZONTE}&de=2026-03-01&ate=2026-03-31&formato=${formato}`,
      { headers: { authorization: `Bearer ${helena}` } });
    return { status: r.status, nome: r.headers.get('content-disposition') ?? '', texto: await r.text() };
  };

  it('o arquivo LEDES sai com a linha de versão e a de campos', async () => {
    // Cadastra o código do cliente: agora o arquivo sai completo.
    await amb.req('PATCH', `/clientes/${HORIZONTE}`, { codigoCliente: 'ACME', codigoMatter: 'M-77' }, helena);
    // Garante ao menos uma hora faturável no período.
    await amb.req('POST', '/timesheet', { data: '2026-03-12', tempo: '1:30', processoId: DEMO.procHorizonte, descricao: 'Contestação' }, helena);
    const r = await baixar('ledes');
    expect(r.status, r.texto.slice(0, 200)).toBe(200);
    expect(r.nome).toContain('.txt');
    expect(r.texto.startsWith('LEDES1998B[]')).toBe(true);
    expect(r.texto).toContain('INVOICE_DATE|INVOICE_NUMBER|CLIENT_ID|');
    // O código do cliente cadastrado aparece na linha, e a hora lançada também.
    expect(r.texto).toContain('|ACME|');
    expect(r.texto).toContain('|1.5|');
  });

  it('a planilha sai do mesmo período, com o mesmo total', async () => {
    const r = await baixar('planilha');
    expect(r.status).toBe(200);
    expect(r.nome).toContain('.csv');
    expect(r.texto).toContain('Data;Profissional;');
    expect(r.texto).toContain('12/03/2026');
  });

  it('período sem hora faturável é recusado com o motivo', async () => {
    const r = await amb.req('GET', `/faturas/arquivo?pessoaId=${HORIZONTE}&de=2020-01-01&ate=2020-01-31`, undefined, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('hora faturável');
  });

  it('a fatura é financeiro', async () => {
    expect((await amb.req('GET', `/faturas/previa?pessoaId=${HORIZONTE}&de=2026-03-01&ate=2026-03-31`, undefined, luisa)).status).toBe(400);
  });
});

describe('contrato do cliente de ponta a ponta (392)', () => {
  it('a minuta ganha versões, com o que mudou e de quem veio', async () => {
    const contrato = await criar('contratos-cliente', {
      pessoa_id: HORIZONTE, tipo: 'prestacao_servico', objeto: 'Assessoria jurídica mensal',
      inicio: '2026-01-01', fim: '2026-12-31', estado: 'minuta', valor: 15_000,
      reajuste_indice: 'ipca', reajuste_mes: 1, renovacao: 'automatica', aviso_dias: 60,
    });
    await criar('contrato-versoes', { contrato_id: contrato.id, versao: 1, origem: 'nossa', o_que_mudou: 'Minuta inicial.' });
    await criar('contrato-versoes', { contrato_id: contrato.id, versao: 2, origem: 'contraparte', o_que_mudou: 'Reduziram a multa para 10%.' });
    const versoes = (await amb.req('GET', `/areas/registros/contrato-versoes?paiId=${contrato.id}`, undefined, helena)).corpo;
    expect(versoes).toHaveLength(2);
    expect(versoes[0]).toMatchObject({ versao: 2, origem: 'contraparte' });

    // A mesma versão duas vezes é recusada pelo banco.
    const repetida = await amb.req('POST', '/areas/registros/contrato-versoes', { contrato_id: contrato.id, versao: 2 }, helena);
    expect(repetida.status).toBe(400);

    // E o contrato anda até a assinatura.
    expect((await amb.req('PATCH', `/areas/registros/contratos-cliente/${contrato.id}`,
      { estado: 'vigente', assinado_em: '2026-01-05' }, helena)).corpo.estado).toBe('vigente');
  });

  it('o PDF do contrato vai para assinar pelo SciAdv, o link sai por e-mail e o contrato fica vigente quando assinam', async () => {
    const contrato = await criar('contratos-cliente', {
      pessoa_id: HORIZONTE, tipo: 'prestacao_servico', objeto: 'Assessoria contenciosa', inicio: '2026-02-01', estado: 'minuta', renovacao: 'nenhuma', aviso_dias: 30,
    });
    const pdf = pdfComTexto([['Contrato de assessoria contenciosa']]);
    const doc = (await amb.req('POST', '/documentos', { pessoaId: HORIZONTE, tipo: 'contrato', arquivoNome: 'assessoria.pdf', mime: 'application/pdf', arquivoBase64: pdf.toString('base64') }, helena)).corpo.id;
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <contratos@demo.sciadv.test>', ativo: true }, helena);
    amb.emails.length = 0;

    const r = await amb.req('POST', `/contratos-cliente/${contrato.id}/assinatura`, {
      documentoId: doc, signatarios: [{ nome: 'Diretora da Horizonte', email: 'diretoria@horizonte.test' }],
    }, helena);
    expect(r.status).toBe(201);
    expect(r.corpo.signatarios).toHaveLength(1);
    expect(r.corpo.signatarios[0]).toMatchObject({ email: 'diretoria@horizonte.test', enviado: true });
    const token = String(r.corpo.signatarios[0].link).split('/assinar/')[1]!;
    await new Promise((ok) => setTimeout(ok, 300));
    expect(amb.emails.some((e) => e.para.includes('<diretoria@horizonte.test>') && e.dados.includes(token.slice(0, 20)))).toBe(true);
    const aguardando = (await amb.req('GET', `/areas/registros/contratos-cliente?pessoaId=${HORIZONTE}`, undefined, helena)).corpo.find((x: { id: string }) => x.id === contrato.id);
    expect(aguardando.estado).toBe('assinatura');
    expect((await amb.req('POST', `/contratos-cliente/${contrato.id}/assinatura`, { documentoId: doc }, helena)).status).toBe(400);

    expect((await amb.req('POST', `/assinar/${token}/aceitar`, {})).corpo.concluida).toBe(true);
    const assinado = (await amb.req('GET', `/areas/registros/contratos-cliente?pessoaId=${HORIZONTE}`, undefined, helena)).corpo.find((x: { id: string }) => x.id === contrato.id);
    expect(assinado.estado).toBe('vigente');
    expect(assinado.assinado_em).toBeTruthy();
    expect((await amb.req('POST', `/contratos-cliente/${contrato.id}/assinatura`, { documentoId: doc }, helena)).status).toBe(400);
  });
});

describe('parceiros no caso e jurídico interno (396 e 397)', () => {
  it('o parceiro fica no caso com o papel e o rateio', async () => {
    await criar('caso-parceiros', {
      processo_id: DEMO.procHorizonte, nome: 'Silva & Associados', papel: 'correspondente',
      o_que_faz: 'Audiências na comarca de Belo Horizonte.', percentual: 20, contato: 'contato@silva.adv.br',
    });
    const lista = (await amb.req('GET', `/areas/registros/caso-parceiros?processoId=${DEMO.procHorizonte}`, undefined, helena)).corpo;
    expect(lista.find((p: { nome: string }) => p.nome === 'Silva & Associados')).toMatchObject({ papel: 'correspondente' });
  });

  it('o rateio com o parceiro é financeiro: quem não vê não vê o parceiro com dinheiro', async () => {
    // O parceiro sem percentual nem valor fixo é visível a todo mundo (quem faz o quê é do caso);
    // com dinheiro, só quem tem a permissão.
    await criar('caso-parceiros', {
      processo_id: DEMO.procHorizonte, nome: 'Parecerista sem rateio', papel: 'parecerista',
      o_que_faz: 'Parecer sobre a tese.',
    });
    const comDinheiro = (await amb.req('GET', `/areas/registros/caso-parceiros?processoId=${DEMO.procHorizonte}`, undefined, helena)).corpo;
    expect(comDinheiro.some((p: { nome: string }) => p.nome === 'Silva & Associados')).toBe(true);
    const semFinanceiro = (await amb.req('GET', `/areas/registros/caso-parceiros?processoId=${DEMO.procHorizonte}`, undefined, luisa)).corpo;
    expect(semFinanceiro.some((p: { nome: string }) => p.nome === 'Silva & Associados')).toBe(false);
    expect(semFinanceiro.some((p: { nome: string }) => p.nome === 'Parecerista sem rateio')).toBe(true);
  });

  it('o modo jurídico interno é da gestão e diz o que muda', async () => {
    expect((await amb.req('PATCH', '/empresa/modo-juridico-interno', { ligado: true }, luisa)).status).toBe(403);
    const r = (await amb.req('PATCH', '/empresa/modo-juridico-interno', { ligado: true }, helena)).corpo;
    expect(r.ligado).toBe(true);
    expect(r.recado).toContain('escritórios externos');
    // 397: a tela troca o vocabulário a partir do /auth/eu de qualquer pessoa do escritório.
    expect((await amb.req('GET', '/auth/eu', undefined, luisa)).corpo.juridicoInterno).toBe(true);
    await amb.req('PATCH', '/empresa/modo-juridico-interno', { ligado: false }, helena);
    expect((await amb.req('GET', '/auth/eu', undefined, luisa)).corpo.juridicoInterno).toBe(false);
  });
});

describe('canal de denúncia (398)', () => {
  let token = '';
  let protocolo = '';
  let denuncia = '';

  it('só o sócio administrador abre o canal, e o endereço aparece uma vez', async () => {
    expect((await amb.req('POST', '/denuncias/canais', { nome: 'Canal da associada' }, luisa)).status).toBe(400);
    const r = await amb.req('POST', '/denuncias/canais', {
      nome: 'Canal de ética da Horizonte', pessoaId: HORIZONTE, aceitaAnonima: true,
      textoAbertura: 'Este canal é operado por escritório externo.',
    }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    token = r.corpo.token;
    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(r.corpo.recado).toContain('não aparece de novo');
  });

  it('a página aberta mostra o canal sem pedir login', async () => {
    const r = (await amb.req('GET', `/publico/denuncia/${token}`)).corpo;
    expect(r.nome).toBe('Canal de ética da Horizonte');
    expect(r.aceitaAnonima).toBe(true);
    expect(r.texto).toContain('escritório externo');
  });

  it('a denúncia anônima entra e devolve o protocolo', async () => {
    const curta = await amb.req('POST', `/publico/denuncia/${token}`, { anonima: true, relato: 'curto' });
    expect(curta.status).toBe(400);
    expect(curta.corpo.message).toContain('20 caracteres');

    const r = await amb.req('POST', `/publico/denuncia/${token}`, {
      anonima: true, categoria: 'assedio',
      relato: 'O gerente da filial faz comentários constrangedores nas reuniões de equipe, toda semana.',
    });
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    protocolo = r.corpo.protocolo;
    expect(protocolo).toMatch(/^[0-9A-F]{10}$/);
    expect(r.corpo.recado).toContain('Guarde este protocolo');
  });

  it('o denunciante acompanha pelo protocolo, e vê só o estado e o retorno', async () => {
    const r = (await amb.req('POST', `/publico/denuncia/${token}/acompanhar`, { protocolo })).corpo;
    expect(r.estado).toBe('recebida');
    expect(Object.keys(r).sort()).toEqual(['estado', 'recebida_em', 'retorno']);
    expect((await amb.req('POST', `/publico/denuncia/${token}/acompanhar`, { protocolo: 'INVENTADO1' })).status).toBe(404);
  });

  it('só o sócio administrador e quem apura leem a denúncia', async () => {
    const lista = (await amb.req('GET', '/denuncias', undefined, helena)).corpo;
    expect(lista.length).toBeGreaterThanOrEqual(1);
    denuncia = lista[0].id;
    // O coordenador não é apurador: a RLS esconde.
    expect((await amb.req('GET', '/denuncias', undefined, rafael)).corpo).toEqual([]);
    expect((await amb.req('GET', `/denuncias/${denuncia}`, undefined, rafael)).status).toBe(404);
  });

  it('o passo da apuração põe a denúncia em apuração e fica registrado', async () => {
    expect((await amb.req('POST', `/denuncias/${denuncia}/passos`, { oQue: 'Entrevista com três colegas da filial.' }, helena)).status).toBe(201);
    const v = (await amb.req('GET', `/denuncias/${denuncia}`, undefined, helena)).corpo;
    expect(v.denuncia.estado).toBe('em_apuracao');
    expect(v.passos).toHaveLength(1);
    expect(v.passos[0].o_que).toContain('Entrevista');
  });

  it('o apurador designado passa a ver a sua denúncia', async () => {
    await amb.req('PATCH', `/denuncias/${denuncia}`, { apuradorId: DEMO.rafael }, helena);
    expect((await amb.req('GET', `/denuncias/${denuncia}`, undefined, rafael)).status).toBe(200);
  });

  it('concluir põe a data, e o retorno chega ao denunciante', async () => {
    const r = (await amb.req('PATCH', `/denuncias/${denuncia}`, {
      estado: 'procedente', conclusao: 'Conduta confirmada por três testemunhas.',
      retorno: 'A apuração foi concluída e medidas foram tomadas. Obrigado por relatar.',
    }, helena));
    expect(r.status).toBe(200);
    const fora = (await amb.req('POST', `/publico/denuncia/${token}/acompanhar`, { protocolo })).corpo;
    expect(fora.estado).toBe('procedente');
    expect(fora.retorno).toContain('medidas foram tomadas');
  });

  it('o relatório é agregado: não traz relato nem nome', async () => {
    const canal = (await amb.req('GET', '/denuncias/canais', undefined, helena)).corpo[0];
    const r = (await amb.req('GET', `/denuncias/relatorio/${canal.id}`, undefined, helena)).corpo;
    expect(r.porCategoria.find((x: { categoria: string }) => x.categoria === 'assedio')).toMatchObject({ total: 1, procedentes: 1 });
    expect(JSON.stringify(r)).not.toContain('gerente da filial');
    expect(r.aviso).toContain('agregado de propósito');
  });

  it('canal desligado não recebe mais denúncia', async () => {
    const canal = (await amb.req('GET', '/denuncias/canais', undefined, helena)).corpo[0];
    await amb.req('PATCH', `/denuncias/canais/${canal.id}`, { ativo: false }, helena);
    expect((await amb.req('GET', `/publico/denuncia/${token}`)).status).toBe(404);
    await amb.req('PATCH', `/denuncias/canais/${canal.id}`, { ativo: true }, helena);
  });
});

describe('reunião de carteira (400)', () => {
  let reuniao = '';

  it('a pauta sai do sistema, com o que está pendente de verdade', async () => {
    const pauta = (await amb.req('GET', `/empresa/clientes/${HORIZONTE}/pauta`, undefined, helena)).corpo;
    expect(Array.isArray(pauta.demandasAbertas)).toBe(true);
    expect(Array.isArray(pauta.aprovacoesPendentes)).toBe(true);
    expect(Array.isArray(pauta.audiencias)).toBe(true);
  });

  it('a reunião congela a pauta do momento em que foi marcada', async () => {
    const r = await amb.req('POST', `/empresa/clientes/${HORIZONTE}/reunioes`, {
      dataHora: '2026-04-10T15:00:00Z', participantes: 'Helena, Dra. Inês',
    }, helena);
    expect(r.status, JSON.stringify(r.corpo)).toBe(201);
    reuniao = r.corpo.id;
    expect(r.corpo.pauta.demandasAbertas).toBeDefined();
    const lista = (await amb.req('GET', `/empresa/clientes/${HORIZONTE}/reunioes`, undefined, helena)).corpo;
    expect(lista.find((x: { id: string }) => x.id === reuniao)).toBeTruthy();
  });

  it('o compromisso nosso vira tarefa com responsável e prazo; o do cliente não', async () => {
    const r = (await amb.req('PATCH', `/empresa/reunioes/${reuniao}`, {
      ata: 'Revisamos a carteira; dois pontos ficaram para resolver.',
      compromissos: [
        { oQue: 'Mandar a minuta revisada do contrato de locação', deQuem: 'nosso', prazo: '2026-04-20', responsavelId: DEMO.luisa },
        { oQue: 'Enviar o organograma atualizado', deQuem: 'cliente', prazo: '2026-04-15' },
      ],
    }, helena)).corpo;
    expect(r).toMatchObject({ compromissos: 2, tarefas: 1 });
    expect(r.recado).toContain('virou');
    expect(r.tarefaIds).toHaveLength(1);
    const tarefa = (await amb.req('GET', `/tarefas/${r.tarefaIds[0]}`, undefined, helena)).corpo;
    expect(tarefa.titulo).toContain('minuta revisada do contrato');
    expect(tarefa.responsavel_id).toBe(DEMO.luisa);
    expect(String(tarefa.data_interna)).toContain('2026-04-20');
    const depois = (await amb.req('GET', `/empresa/clientes/${HORIZONTE}/reunioes`, undefined, helena)).corpo
      .find((x: { id: string }) => x.id === reuniao);
    expect(depois.compromissos).toBe(2);
    expect(depois.realizada_em).toBeTruthy();
  });
});

describe('satisfação do cliente empresa (399)', () => {
  it('sem pesquisa enviada, diz o que fazer em vez de mostrar zero', async () => {
    const r = (await amb.req('GET', `/empresa/clientes/${HORIZONTE}/satisfacao`, undefined, helena)).corpo;
    expect(r.enviadas).toBe(0);
    expect(r.aviso).toContain('por caso');
  });

  it('o resumo do mês vai ao sócio responsável, por alerta e e-mail', async () => {
    const pesquisa = (await amb.req('POST', `/clientes/${HORIZONTE}/nps`, { canais: [] }, helena)).corpo;
    const token = String(pesquisa.link).split('/avaliar/')[1]!;
    expect((await amb.req('POST', `/publico/avaliacao/${token}`, { nota: 5, comentario: 'Faltou retorno sobre a obra.' })).status).toBe(200);
    const mes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).slice(0, 7);

    expect((await amb.req('POST', `/empresa/clientes/${HORIZONTE}/satisfacao/enviar`, { mes }, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/empresa/clientes/${HORIZONTE}/satisfacao/enviar`, { mes: '2026-13' }, helena)).status).toBe(400);
    expect((await amb.req('POST', `/empresa/clientes/${MARCOS}/satisfacao/enviar`, { mes }, helena)).status).toBe(404);

    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <avisos@demo.sciadv.test>', ativo: true }, helena);
    amb.emails.length = 0;
    const r = (await amb.req('POST', `/empresa/clientes/${HORIZONTE}/satisfacao/enviar`, { mes }, helena)).corpo;
    expect(r).toMatchObject({ mes, respostas: 1, media: 5, nps: -100 });
    expect(r.destinatarios).toBeGreaterThanOrEqual(1);
    expect(r.emails).toBe(r.destinatarios);
    const alertas = [...await alertasDe(helena), ...await alertasDe(rafael)].filter((a) => a.tipo === 'satisfacao_cliente');
    expect(alertas[0]).toMatchObject({ nivel: 'alto' });
    expect(alertas[0]!.titulo).toContain('Construtora Horizonte');
    await new Promise((ok) => setTimeout(ok, 300));
    expect(amb.emails.length).toBe(r.emails);

    // Clicar duas vezes em "enviar agora" não manda o mesmo resumo duas vezes ao sócio: o registro
    // do mês existe justamente para isso. Quem quiser mandar de novo pede o reenvio.
    const enviadosAntes = amb.emails.length;
    const repetido = (await amb.req('POST', `/empresa/clientes/${HORIZONTE}/satisfacao/enviar`, { mes }, helena)).corpo;
    expect(repetido.jaEnviado).toBe(true);
    expect(repetido.emails).toBe(0);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(amb.emails.length).toBe(enviadosAntes);

    const reenviado = (await amb.req('POST', `/empresa/clientes/${HORIZONTE}/satisfacao/enviar`, { mes, reenviar: true }, helena)).corpo;
    expect(reenviado.jaEnviado).toBe(false);
    expect(reenviado.emails).toBeGreaterThanOrEqual(1);
  });

  // Conferir se o mês já foi e depois gravar são duas coisas: dois pedidos ao mesmo tempo (o vigia
  // das 8h cruzando com o "enviar agora", ou dois cliques) não achavam nada e os dois mandavam. A
  // correção é reservar o mês numa só instrução, como na régua de cobrança.
  it('399: dois envios ao mesmo tempo não mandam o resumo duas vezes ao sócio', async () => {
    // Sem informar o mês, a rota usa o mês anterior — que é o do vigia, e não o já enviado acima.
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <avisos@demo.sciadv.test>', ativo: true }, helena);

    const antes = amb.emails.length;
    const respostas = await Promise.all([
      amb.req('POST', `/empresa/clientes/${HORIZONTE}/satisfacao/enviar`, {}, helena),
      amb.req('POST', `/empresa/clientes/${HORIZONTE}/satisfacao/enviar`, {}, helena),
    ]);
    expect(respostas.map((r) => r.status)).toEqual([201, 201]);
    // Um reserva e manda; o outro encontra reservado e para.
    expect(respostas.filter((r) => r.corpo.jaEnviado === true)).toHaveLength(1);
    expect(respostas.filter((r) => r.corpo.jaEnviado === false)).toHaveLength(1);

    await new Promise((ok) => setTimeout(ok, 500));
    const mandados = respostas.find((r) => r.corpo.jaEnviado === false)!.corpo.emails as number;
    expect(amb.emails.length - antes).toBe(mandados);
  });

  // Reservar não é entregar. A linha do mês nascia marcada como enviada, então um servidor de
  // e-mail fora do ar no instante do envio fazia o resumo nunca sair e nunca ser tentado de novo —
  // a rotina mensal pula qualquer mês que já tenha linha. O sócio ficava sem o e-mail, calado.
  it('399: resumo que não saiu por falha de e-mail é tentado de novo', async () => {
    const mes = `${new Date().getFullYear() - 1}-07`;

    // Primeira tentativa com o e-mail apontando para uma porta onde não há ninguém.
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: 1, remetente: 'SciAdv <avisos@demo.sciadv.test>', ativo: true }, helena);
    const falhou = (await amb.req('POST', `/empresa/clientes/${HORIZONTE}/satisfacao/enviar`, { mes }, helena)).corpo;
    expect(falhou.jaEnviado).toBe(false);
    expect(falhou.emails).toBe(0);

    // Com o e-mail de volta, a tentativa seguinte sai — sem ninguém pedir reenvio.
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <avisos@demo.sciadv.test>', ativo: true }, helena);
    const antes = amb.emails.length;
    const saiu = (await amb.req('POST', `/empresa/clientes/${HORIZONTE}/satisfacao/enviar`, { mes }, helena)).corpo;
    expect(saiu.jaEnviado).toBe(false);
    expect(saiu.emails).toBeGreaterThanOrEqual(1);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(amb.emails.length).toBeGreaterThan(antes);

    // E depois de sair, não repete.
    const repetido = (await amb.req('POST', `/empresa/clientes/${HORIZONTE}/satisfacao/enviar`, { mes }, helena)).corpo;
    expect(repetido.jaEnviado).toBe(true);
  });

  it('o texto do e-mail diz o mês, a média e onde doeu, sem número inventado', () => {
    const t = textoSatisfacao({ cliente: 'Empresa X', mes: '2026-11-01', respostas: 2, media: 7.5, nps: 0, piores: [{ numero: '0001', nota: 6, comentario: 'Demorou', responsavel: 'Helena' }] });
    expect(t).toContain('Satisfação de Empresa X em novembro de 2026.');
    expect(t).toContain('2 respostas, nota média 7,5 e NPS 0.');
    expect(t).toContain('- Nota 6 no processo 0001 (responsável: Helena): "Demorou"');
    expect(textoSatisfacao({ cliente: 'Y', mes: '2026-01-01', respostas: 0, media: null, nps: null, piores: [] })).toContain('Nenhuma pesquisa foi respondida no mês.');
  });
});

describe('a tela abre pela lista de clientes empresa (389)', () => {
  it('traz o que está pendente em cada um', async () => {
    const r = (await amb.req('GET', '/empresa/clientes', undefined, helena)).corpo;
    const horizonte = r.find((x: { id: string }) => x.id === HORIZONTE);
    expect(horizonte.nome).toBe('Construtora Horizonte Ltda.');
    expect(horizonte.diretrizes).toBeGreaterThanOrEqual(3);
    expect(horizonte.prazos_combinados).toBeGreaterThanOrEqual(1);
    expect(horizonte.processos).toBeGreaterThanOrEqual(1);
    // A pessoa física não entra nesta lista.
    expect(r.find((x: { id: string }) => x.id === MARCOS)).toBeUndefined();
  });
});
