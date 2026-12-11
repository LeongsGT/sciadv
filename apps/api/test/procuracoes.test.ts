import { describe, expect, it, vi } from 'vitest';
import { DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente } from './apoio.js';

// Procurações, substabelecimentos e validade de documento (backlog 421 e 432): quem tem poderes em
// cada processo, o que falta, e o aviso antes de a validade passar.
prepararAmbiente('procuracoes');

const MARCOS = '5c1ad000-0000-4000-8000-00000000c002';
const ANA_CLARA = '5c1ad000-0000-4000-8000-00000000c003';
const HORIZONTE = '5c1ad000-0000-4000-8000-00000000c001';

const emDias = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Uma procuração pronta, com o mínimo que o cadastro exige. */
const procuracaoDe = (pessoaId: string, extra: Record<string, unknown> = {}) => ({
  pessoaId,
  outorgados: [{ nome: 'Helena Andrade', oab: '123456', uf: 'MG' }],
  poderes: ['ad_judicia'],
  abrangencia: 'geral',
  assinadaEm: '2026-01-10',
  ...extra,
});

const criar = async (corpo: Record<string, unknown>) => {
  const r = await amb.req('POST', '/procuracoes', corpo, helena);
  expect(r.status, JSON.stringify(r.corpo)).toBe(201);
  return r.corpo.id as string;
};

const oQueFalta = async () => (await amb.req('GET', '/o-que-falta', undefined, helena)).corpo as {
  resumo: { processos: number; cobertos: number; semProcuracao: number; cobertosPorProcuracaoGeral: number; vencendo: number };
  semProcuracao: { id: string; numero: string }[];
  vencendo: { id: string }[];
  processos: { id: string; cobertura: string | null; procuracao_id: string | null; vencendo: boolean }[];
};

const doProcesso = async (processoId: string) => (await oQueFalta()).processos.find((p) => p.id === processoId)!;

describe('a lista de poderes (421)', () => {
  it('separa o geral do especial, e diz que a lista não é exaustiva', async () => {
    const r = await amb.req('GET', '/poderes', undefined, luisa);
    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(r.corpo.exaustiva).toBe(false);
    expect(r.corpo.gerais.map((p: { codigo: string }) => p.codigo)).toContain('ad_judicia');
    const especiais = r.corpo.especiais as { codigo: string; rotulo: string; base: string }[];
    // Os do art. 105 do CPC: é a falta de um deles que invalida o ato.
    expect(especiais.map((p) => p.codigo)).toEqual(expect.arrayContaining([
      'confessar', 'reconhecer_procedencia', 'transigir', 'desistir', 'renunciar_direito',
      'receber', 'dar_quitacao', 'firmar_compromisso',
    ]));
    expect(especiais.every((p) => p.base === 'art. 105 do CPC')).toBe(true);
    // O poder geral e o especial não se confundem na mesma lista.
    expect(especiais.map((p) => p.codigo)).not.toContain('ad_judicia');
  });

  it('poder que o sistema não conhece é recusado no cadastro, com o nome do poder errado', async () => {
    const r = await amb.req('POST', '/procuracoes', procuracaoDe(MARCOS, { poderes: ['ad_judicia', 'vender_imovel'] }), helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('vender_imovel');
  });
});

describe('cobertura do processo: geral e restrita (421)', () => {
  it('a procuração geral do cliente cobre o processo dele sem vínculo nenhum', async () => {
    const antes = await doProcesso(DEMO.procMarcos);
    expect(antes.procuracao_id).toBeNull();

    const id = await criar(procuracaoDe(MARCOS, { validaAte: '2030-12-31' }));
    const depois = await doProcesso(DEMO.procMarcos);
    expect(depois.cobertura).toBe('geral');
    expect(depois.procuracao_id).toBe(id);
  });

  it('a procuração restrita a processos não cobre o processo a que não foi vinculada', async () => {
    const id = await criar(procuracaoDe(ANA_CLARA, { abrangencia: 'processos', validaAte: '2030-12-31' }));
    expect((await doProcesso(DEMO.procAnaClara)).procuracao_id).toBeNull();

    // Vinculada ao processo, passa a cobrir — e a cobertura é direta, não geral.
    const v = await amb.req('POST', `/procuracoes/${id}/processos`, { processoId: DEMO.procAnaClara, juntadaEm: '2026-02-01' }, helena);
    expect(v.status, JSON.stringify(v.corpo)).toBe(201);
    const p = await doProcesso(DEMO.procAnaClara);
    expect(p.cobertura).toBe('direta');
    expect(p.procuracao_id).toBe(id);

    // Desvinculada, o processo volta para a lista do que falta.
    expect((await amb.req('DELETE', `/procuracoes/${id}/processos/${DEMO.procAnaClara}`, undefined, helena)).status).toBe(200);
    expect((await doProcesso(DEMO.procAnaClara)).procuracao_id).toBeNull();
  });

  it('o-que-falta mostra o processo sem procuração, e é essa a lista que faz agir', async () => {
    const painel = await oQueFalta();
    // A Construtora Horizonte tem dois processos na carteira e nenhuma procuração até aqui.
    expect(painel.semProcuracao.map((p) => p.id)).toEqual(expect.arrayContaining([DEMO.procHorizonte, DEMO.procCumprimento]));
    expect(painel.resumo.semProcuracao).toBe(painel.semProcuracao.length);
    expect(painel.resumo.cobertos + painel.resumo.semProcuracao).toBe(painel.resumo.processos);
    expect(painel.resumo.cobertosPorProcuracaoGeral).toBeGreaterThanOrEqual(1);

    // Uma procuração geral da Horizonte cobre os dois processos dela de uma vez.
    await criar(procuracaoDe(HORIZONTE, { validaAte: '2030-12-31' }));
    const depois = await oQueFalta();
    expect(depois.semProcuracao.map((p) => p.id)).not.toContain(DEMO.procHorizonte);
    expect(depois.semProcuracao.map((p) => p.id)).not.toContain(DEMO.procCumprimento);
  });

  it('procuração vencida não cobre nada, e o estado continua sendo o que o advogado gravou', async () => {
    const id = await criar(procuracaoDe(ANA_CLARA, { assinadaEm: '2026-01-10', validaAte: emDias(-1) }));
    const p = await doProcesso(DEMO.procAnaClara);
    expect(p.procuracao_id).toBeNull();

    // O estado segue 'vigente' no banco (nada muda estado sozinho); quem avisa é o campo calculado.
    const vista = (await amb.req('GET', `/procuracoes/${id}`, undefined, helena)).corpo;
    expect(vista.estado).toBe('vigente');
    expect(vista.vencida).toBe(true);
    expect(vista.vale_hoje).toBe(false);
  });
});

describe('revogação (421)', () => {
  it('revogar sem motivo é recusado; com motivo, fica na trilha', async () => {
    const id = await criar(procuracaoDe(MARCOS));
    const sem = await amb.req('POST', `/procuracoes/${id}/revogar`, {}, helena);
    expect(sem.status).toBe(400);
    expect(sem.corpo.message).toContain('motivo');

    const com = await amb.req('POST', `/procuracoes/${id}/revogar`, { motivo: 'O cliente constituiu outro advogado.' }, helena);
    expect(com.status, JSON.stringify(com.corpo)).toBe(201);
    expect(com.corpo.estado).toBe('revogada');

    // Revogada duas vezes não: a segunda é erro de quem clicou, e o sistema diz isso.
    expect((await amb.req('POST', `/procuracoes/${id}/revogar`, { motivo: 'De novo.' }, helena)).status).toBe(400);
    // E deixa de cobrir o processo.
    const painel = await oQueFalta();
    expect(painel.processos.find((p) => p.id === DEMO.procMarcos)!.procuracao_id).not.toBe(id);
  });
});

describe('substabelecimento (421)', () => {
  it('exige dizer se é com reserva, e recusa poder que a origem não tem', async () => {
    const origem = await criar(procuracaoDe(MARCOS, { poderes: ['ad_judicia', 'substabelecer'], validaAte: '2030-12-31' }));

    const semReserva = await amb.req('POST', `/procuracoes/${origem}/substabelecer`,
      { outorgados: [{ nome: 'Luísa Martins', oab: '234567', uf: 'MG' }] }, helena);
    expect(semReserva.status).toBe(400);
    expect(semReserva.corpo.message).toContain('reserva');

    const demais = await amb.req('POST', `/procuracoes/${origem}/substabelecer`,
      { comReserva: true, outorgados: [{ nome: 'Luísa Martins' }], poderes: ['ad_judicia', 'transigir'] }, helena);
    expect(demais.status).toBe(400);
    expect(demais.corpo.message).toContain('transigir');

    const bom = await amb.req('POST', `/procuracoes/${origem}/substabelecer`,
      { comReserva: false, outorgados: [{ nome: 'Luísa Martins', oab: '234567', uf: 'MG' }] }, helena);
    expect(bom.status, JSON.stringify(bom.corpo)).toBe(201);
    expect(bom.corpo).toMatchObject({ especie: 'substabelecimento', com_reserva: false, origem_id: origem });
    expect(bom.corpo.aviso).toContain('deixa de atuar');

    // A procuração de origem mostra o que saiu dela.
    const vista = (await amb.req('GET', `/procuracoes/${origem}`, undefined, helena)).corpo;
    expect(vista.substabelecimentos).toHaveLength(1);
  });

  it('procuração revogada não se substabelece: quem não tem poderes não os passa adiante', async () => {
    const origem = await criar(procuracaoDe(ANA_CLARA, { validaAte: '2030-12-31' }));
    expect((await amb.req('POST', `/procuracoes/${origem}/revogar`, { motivo: 'Cliente revogou em cartório.' }, helena)).status).toBe(201);

    const r = await amb.req('POST', `/procuracoes/${origem}/substabelecer`,
      { comReserva: true, outorgados: [{ nome: 'Luísa Martins' }] }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('revogada');
    // Nada foi criado no caminho.
    expect((await amb.req('GET', `/procuracoes/${origem}`, undefined, helena)).corpo.substabelecimentos).toHaveLength(0);
  });

  it('procuração vencida também não se substabelece', async () => {
    const origem = await criar(procuracaoDe(ANA_CLARA, { assinadaEm: '2026-01-10', validaAte: emDias(-2) }));
    const r = await amb.req('POST', `/procuracoes/${origem}/substabelecer`,
      { comReserva: true, outorgados: [{ nome: 'Luísa Martins' }] }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('vencida');
  });
});

describe('validade de documento (432)', () => {
  it('a validade entra, sai e aparece na lista do que está vencendo', async () => {
    const doc = await amb.req('POST', '/documentos', {
      processoId: DEMO.procMarcos, tipo: 'documento_pessoal', descricao: 'Certidão negativa',
      arquivoNome: 'certidao.pdf', mime: 'application/pdf', arquivoBase64: Buffer.from('certidao').toString('base64'),
    }, helena);
    expect(doc.status, JSON.stringify(doc.corpo)).toBe(201);
    const id = doc.corpo.id as string;

    const vence = emDias(10);
    const posto = await amb.req('PATCH', `/documentos/${id}/validade`, { validoAte: vence }, helena);
    expect(posto.status, JSON.stringify(posto.corpo)).toBe(200);
    expect(posto.corpo.validoAte).toBe(vence);

    const lista = (await amb.req('GET', '/documentos-vencendo', undefined, helena)).corpo;
    expect(lista.documentos.map((d: { id: string }) => d.id)).toContain(id);
    expect(lista.documentos.find((d: { id: string }) => d.id === id)).toMatchObject({ valido_ate: vence, vencido: false });

    // Limpar a validade tira o documento da lista: nem tudo vence.
    expect((await amb.req('PATCH', `/documentos/${id}/validade`, { validoAte: null }, helena)).corpo.validoAte).toBeNull();
    const semValidade = (await amb.req('GET', '/documentos-vencendo', undefined, helena)).corpo;
    expect(semValidade.documentos.map((d: { id: string }) => d.id)).not.toContain(id);
  });
});

describe('aviso antes de vencer (421 e 432)', () => {
  it('avisa uma vez e não repete na segunda chamada', async () => {
    // Uma procuração e um documento vencendo dentro de uma semana.
    await criar(procuracaoDe(MARCOS, { validaAte: emDias(5) }));
    const doc = await amb.req('POST', '/documentos', {
      pessoaId: MARCOS, tipo: 'documento_pessoal', descricao: 'RG do cliente',
      arquivoNome: 'rg.pdf', mime: 'application/pdf', arquivoBase64: Buffer.from('rg').toString('base64'),
    }, helena);
    await amb.req('PATCH', `/documentos/${doc.corpo.id}/validade`, { validoAte: emDias(6) }, helena);

    const primeira = await amb.req('POST', '/procuracoes/avisar-vencimentos', {}, helena);
    expect(primeira.status, JSON.stringify(primeira.corpo)).toBe(201);

    // O que importa é o efeito, e sobre os itens DESTE teste.
    //
    // Contar a caixa inteira não serve, nem afirmar quantos a chamada manual criou: o vigia roda a
    // mesma rotina a cada ciclo, e a caixa da sócia também recebe avisos de outros itens que outros
    // testes deste arquivo criaram. Os dois números dependem de quem chegou primeiro, que é corrida
    // e não comportamento. Já o título nomeia o item, então dá para afirmar o que a regra promete:
    // este documento e esta procuração geram um aviso cada, uma vez só.
    // Genéricos de propósito: o filtro só precisa do título, mas quem chama ainda quer os outros
    // campos do alerta (o nível, logo abaixo). Tipar o parâmetro como `{ titulo: string }[]`
    // achataria o retorno e perderia o resto.
    const doMeuDocumento = <T extends { titulo: string }>(lista: T[]) => lista.filter((a) => a.titulo.includes('RG do cliente'));
    const daMinhaProcuracao = <T extends { titulo: string }>(lista: T[]) => lista.filter((a) => a.titulo.startsWith('Procuração de Marcos Pereira'));

    let caixa: { tipo: string; titulo: string; nivel: string }[] = [];
    await vi.waitFor(async () => {
      caixa = await alertasDe(helena);
      expect(doMeuDocumento(caixa)).toHaveLength(1);
      expect(daMinhaProcuracao(caixa)).toHaveLength(1);
    }, { timeout: 10_000, interval: 250 });
    // A 7 dias ou menos o aviso é alto: é o que faz alguém olhar hoje.
    expect([...doMeuDocumento(caixa), ...daMinhaProcuracao(caixa)].every((a) => a.nivel === 'alto')).toBe(true);

    // Chamar de novo no mesmo dia não duplica o aviso destes itens.
    expect((await amb.req('POST', '/procuracoes/avisar-vencimentos', {}, helena)).status).toBe(201);
    const depois = await alertasDe(helena);
    expect(doMeuDocumento(depois)).toHaveLength(1);
    expect(daMinhaProcuracao(depois)).toHaveLength(1);
  });

  it('o aviso é da gestão: quem não é sócio nem coordenação não dispara', async () => {
    expect((await amb.req('POST', '/procuracoes/avisar-vencimentos', {}, luisa)).status).toBe(403);
  });
});
