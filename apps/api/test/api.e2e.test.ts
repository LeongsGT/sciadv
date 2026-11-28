// Testes de ponta a ponta da API: sobe banco e API reais (ver ambiente.ts) e exercita os
// fluxos do dia a dia. Rodam em `pnpm test` e no CI antes de qualquer release.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Ambiente, cnj, DEMO } from './ambiente.js';

const amb = new Ambiente();
let helena = '';
let luisa = '';
let rafael = '';

beforeAll(async () => {
  await amb.iniciar();
  [helena, luisa, rafael] = await Promise.all([
    amb.entrar('helena@demo.sciadv.test'), amb.entrar('luisa@demo.sciadv.test'), amb.entrar('rafael@demo.sciadv.test'),
  ]);
}, 120_000);

afterAll(async () => {
  await amb.parar();
});

const alertasDe = async (token: string) => (await amb.req('GET', '/alertas', undefined, token)).corpo as { tipo: string; titulo: string; nivel: string; id: string }[];

describe('login e sessão', () => {
  it('recusa senha errada e token adulterado', async () => {
    expect((await amb.req('POST', '/auth/entrar', { email: 'luisa@demo.sciadv.test', senha: 'errada' })).status).toBe(401);
    expect((await amb.req('GET', '/auth/eu', undefined, `${luisa}x`)).status).toBe(401);
    expect((await amb.req('GET', '/cockpit')).status).toBe(401);
  });

  it('devolve quem está logado', async () => {
    const eu = await amb.req('GET', '/auth/eu', undefined, luisa);
    expect(eu.corpo).toMatchObject({ nome: 'Luísa Martins', papel: 'associado' });
  });
});

describe('cockpit por papel', () => {
  it('sócia vê os prazos do escritório; associada vê só os dela', async () => {
    const s = (await amb.req('GET', '/cockpit', undefined, helena)).corpo;
    const a = (await amb.req('GET', '/cockpit', undefined, luisa)).corpo;
    expect(s.prazos.length).toBeGreaterThan(a.prazos.length);
    expect(a.prazos.every((p: { responsavel: string }) => p.responsavel === 'Luísa Martins')).toBe(true);
  });
});

describe('processos', () => {
  it('cadastra sem informar o polo (padrão autor) e identifica o tribunal pelo número', async () => {
    const r = await amb.req('POST', '/processos', { numeroCnj: cnj(7001), cliente: 'Cliente E2E Ltda' }, luisa);
    expect(r.status).toBe(201);
    const ficha = (await amb.req('GET', `/processos/${r.corpo.id}`, undefined, luisa)).corpo;
    expect(ficha.tribunal).toBe('TJMG');
    expect(ficha.partes).toEqual([expect.objectContaining({ nome: 'Cliente E2E Ltda', polo: 'ativo', eh_cliente: true })]);
  });

  it('recusa número CNJ com dígito verificador errado e número repetido', async () => {
    const errado = cnj(7002).slice(0, 7) + '00' + cnj(7002).slice(9);
    expect((await amb.req('POST', '/processos', { numeroCnj: errado, cliente: 'X' }, luisa)).corpo.message).toMatch(/dígito verificador/);
    expect((await amb.req('POST', '/processos', { numeroCnj: cnj(7001), cliente: 'X' }, luisa)).status).toBe(409);
  });

  it('edita dados básicos', async () => {
    const r = await amb.req('PATCH', `/processos/${DEMO.procHorizonte}`, { fase: 'instrução', valorCausa: '1.234,56' }, helena);
    expect(r.status).toBe(200);
    const ficha = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo;
    expect(ficha.fase).toBe('instrução');
    expect(Number(ficha.valor_causa)).toBe(1234.56);
  });
});

describe('prazos', () => {
  let prazoId = '';

  it('calcula atravessando o recesso', async () => {
    const r = await amb.req('POST', '/prazos/calcular',
      { processoId: DEMO.procHorizonte, dataDisponibilizacao: '2026-11-30', quantidade: 15, unidade: 'dias_uteis' }, luisa);
    expect(r.corpo).toMatchObject({ dataPublicacao: '2026-12-01', inicioContagem: '2026-12-02', vencimento: '2027-01-22' });
  });

  it('cria com esteira, marcos e alerta para o responsável', async () => {
    const tipos = (await amb.req('GET', '/tipos-prazo', undefined, helena)).corpo as { id: string; codigo: string }[];
    const contestacao = tipos.find((t) => t.codigo === 'contestacao')!;
    const r = await amb.req('POST', '/prazos', {
      processoId: DEMO.procHorizonte, tipoPrazoId: contestacao.id, descricao: 'Contestação E2E', quantidade: 15,
      unidade: 'dias_uteis', dataDisponibilizacao: '2026-11-30', criarEsteira: true, responsavelId: DEMO.luisa,
    }, helena);
    expect(r.status).toBe(201);
    prazoId = r.corpo.id;
    const ficha = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo;
    const prazo = ficha.prazos.find((p: { id: string }) => p.id === prazoId);
    expect(prazo.marcos.map((m: { tipo: string }) => m.tipo)).toEqual(['minuta', 'revisao', 'protocolo']);
    const esteira = ficha.tarefas.filter((t: { etapa_ordem: number | null; titulo: string }) => t.etapa_ordem && /contestação|cliente|Protocolar/i.test(t.titulo));
    expect(esteira.length).toBeGreaterThanOrEqual(4);
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'prazo_atribuido')).toBe(true);
  });

  it('associada não baixa sem comprovante; com comprovante sim, e as tarefas fecham', async () => {
    const sem = await amb.req('POST', `/prazos/${prazoId}/baixa`, { modo: 'sem_comprovante', justificativa: 'protocolado no balcão' }, luisa);
    expect(sem.status).toBe(403);
    const com = await amb.req('POST', `/prazos/${prazoId}/baixa`, {
      modo: 'comprovante', arquivoNome: 'recibo.pdf', mime: 'application/pdf',
      arquivoBase64: Buffer.from('%PDF-1.4 recibo').toString('base64'),
    }, luisa);
    expect(com.status).toBe(201);
    const ficha = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo;
    const prazo = ficha.prazos.find((p: { id: string }) => p.id === prazoId);
    expect(prazo).toMatchObject({ status: 'cumprido', comprovante: 'recibo.pdf', baixado_por: 'Luísa Martins' });
    expect((await amb.req('POST', `/prazos/${prazoId}/baixa`, { modo: 'comprovante', arquivoNome: 'r.pdf', arquivoBase64: 'eA==' }, luisa)).status).toBe(400);
  });
});

describe('tarefas e alertas', () => {
  it('delegar, revisar, devolver e passar adiante geram o alerta certo para a pessoa certa', async () => {
    const t = await amb.req('POST', '/tarefas', { titulo: 'Tarefa E2E', responsavelId: DEMO.luisa, revisorId: DEMO.helena }, helena);
    expect(t.status).toBe(201);
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'tarefa_atribuida' && a.titulo.includes('Tarefa E2E'))).toBe(true);

    await amb.req('PATCH', `/tarefas/${t.corpo.id}`, { status: 'em_revisao' }, luisa);
    expect((await alertasDe(helena)).some((a) => a.tipo === 'revisao_pendente' && a.titulo.includes('Tarefa E2E'))).toBe(true);

    await amb.req('PATCH', `/tarefas/${t.corpo.id}`, { status: 'em_elaboracao' }, helena);
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'tarefa_devolvida')).toBe(true);
  });

  it('ninguém é avisado da própria ação nem dá ciência em alerta alheio', async () => {
    const antes = (await alertasDe(luisa)).length;
    await amb.req('POST', '/tarefas', { titulo: 'Minha própria' }, luisa);
    expect((await alertasDe(luisa)).length).toBe(antes);
    const alheio = (await alertasDe(luisa))[0]!;
    expect((await amb.req('POST', `/alertas/${alheio.id}/ciente`, {}, helena)).status).toBe(404);
    expect((await amb.req('POST', `/alertas/${alheio.id}/ciente`, {}, luisa)).status).toBe(200);
  });

  it('etapa bloqueada não muda de status', async () => {
    const tarefas = (await amb.req('GET', '/tarefas?escopo=todas', undefined, helena)).corpo as { id: string; status: string }[];
    const bloqueada = tarefas.find((x) => x.status === 'bloqueada');
    if (bloqueada) {
      expect((await amb.req('PATCH', `/tarefas/${bloqueada.id}`, { status: 'em_elaboracao' }, helena)).status).toBe(400);
    }
  });
});

describe('vigia de prazos', () => {
  it('prazo vencido sem baixa vira alerta crítico para o responsável', async () => {
    await amb.req('POST', '/prazos', {
      processoId: DEMO.procCumprimento, descricao: 'Prazo esquecido E2E', quantidade: 5, unidade: 'dias_uteis',
      dataPublicacao: '2026-11-02', responsavelId: DEMO.rafael,
    }, helena);
    let critico;
    for (let i = 0; i < 20 && !critico; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      critico = (await alertasDe(rafael)).find((a) => a.nivel === 'critico' && a.titulo.includes('Prazo esquecido E2E'));
    }
    expect(critico?.titulo).toMatch(/VENCIDO/);
  }, 40_000);
});

describe('intimações e captura do DJEN', () => {
  it('captura por OAB, não duplica, vincula ao cadastrar o processo e avisa', async () => {
    const numero = cnj(7100);
    amb.djenItens = [{ id: 990001, numero_processo: numero, data_disponibilizacao: '2026-11-27',
      texto: '<p>Fica a parte intimada para manifesta&ccedil;&atilde;o no prazo de 15 dias.</p>' }];
    const oab = await amb.req('POST', '/oabs', { numero: '99999', uf: 'mg', nomeAdvogado: 'OAB E2E', usuarioId: DEMO.luisa }, helena);
    expect(oab.status).toBe(201);
    expect((await amb.req('POST', '/oabs', { numero: '1', uf: 'MG', nomeAdvogado: 'X' }, luisa)).status).toBe(403);

    const r1 = await amb.req('POST', `/oabs/${oab.corpo.id}/capturar`, {}, helena);
    expect(r1.corpo).toMatchObject({ recebidas: 1, novas: 1 });
    const r2 = await amb.req('POST', `/oabs/${oab.corpo.id}/capturar`, {}, helena);
    expect(r2.corpo).toMatchObject({ recebidas: 1, novas: 0 });

    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string; numero_cnj: string; processo_id: string | null; resumo: string }[];
    const nova = caixa.find((i) => i.numero_cnj?.replace(/\D/g, '') === numero)!;
    expect(nova.processo_id).toBeNull();
    expect(nova.resumo).toContain('manifestação');
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'nova_intimacao')).toBe(true);

    await amb.req('POST', '/processos', { numeroCnj: numero, cliente: 'Cliente da intimação' }, helena);
    const depois = (await amb.req('GET', `/intimacoes/${nova.id}`, undefined, helena)).corpo;
    expect(depois.processo_id).not.toBeNull();
  });

  it('triagem arquiva e registra quem triou', async () => {
    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string }[];
    const r = await amb.req('POST', `/intimacoes/${caixa[0]!.id}/triar`, { acao: 'ciencia' }, helena);
    expect(r.status).toBe(201);
    const triadas = (await amb.req('GET', '/intimacoes?caixa=triadas', undefined, helena)).corpo as { id: string; triada_por: string }[];
    expect(triadas.find((i) => i.id === caixa[0]!.id)?.triada_por).toBe('Helena Andrade');
  });
});

describe('agenda', () => {
  it('cria compromisso com participantes no fuso de Brasília e recusa link sem https', async () => {
    const r = await amb.req('POST', '/agenda', {
      tipo: 'audiencia', titulo: 'Audiência E2E', data: '2026-12-03', horaInicio: '14:00',
      participantes: [DEMO.luisa, DEMO.helena], processoId: DEMO.procHorizonte,
    }, luisa);
    expect(r.status).toBe(201);
    const ag = (await amb.req('GET', '/agenda?de=2026-11-30', undefined, luisa)).corpo;
    const ev = ag.eventos.find((e: { titulo: string }) => e.titulo === 'Audiência E2E');
    expect(ev.inicio).toBe('2026-12-03T17:00:00.000Z');
    expect(ev.participantes).toHaveLength(2);
    expect((await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'x', data: '2026-12-03', horaInicio: '10:00', linkSala: 'http://x' }, luisa)).status).toBe(400);
  });
});

describe('equipe e senhas', () => {
  it('só a sócia cadastra; a pessoa nova entra, troca a senha e, desativada, não entra mais', async () => {
    const novo = { nome: 'Pessoa E2E', email: 'pessoa.e2e@demo.sciadv.test', papel: 'associado', senha: 'senha-inicial' };
    expect((await amb.req('POST', '/usuarios', novo, luisa)).status).toBe(403);
    const r = await amb.req('POST', '/usuarios', novo, helena);
    expect(r.status).toBe(201);
    const t = await amb.entrar(novo.email, 'senha-inicial');
    expect((await amb.req('POST', '/auth/senha', { atual: 'errada', nova: 'nova-senha-1' }, t)).status).toBe(400);
    expect((await amb.req('POST', '/auth/senha', { atual: 'senha-inicial', nova: 'nova-senha-1' }, t)).status).toBe(200);
    await expect(amb.entrar(novo.email, 'senha-inicial')).rejects.toThrow();
    await amb.entrar(novo.email, 'nova-senha-1');
    await amb.req('PATCH', `/usuarios/${r.corpo.id}`, { ativo: false }, helena);
    await expect(amb.entrar(novo.email, 'nova-senha-1')).rejects.toThrow();
    expect((await amb.req('PATCH', `/usuarios/${DEMO.helena}`, { ativo: false }, helena)).status).toBe(400);
  });
});
