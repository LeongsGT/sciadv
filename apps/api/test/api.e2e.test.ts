// Testes de ponta a ponta da API: sobe banco e API reais (ver ambiente.ts) e exercita os
// fluxos do dia a dia. Rodam em `pnpm test` e no CI antes de qualquer release.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Ambiente, cnj, DEMO, pdfComImagem, pdfComTexto as pdfDiario } from './ambiente.js';
import { createECDH, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import zlib from 'node:zlib';
import { codigoNoPasso, passoAtual } from '../src/seguranca/totp.js';
import { crc16 } from '../src/financeiro/pix.js';
import forge from 'node-forge';
import { gerarDocx } from '../src/modelos/docx.js';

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

  it('calendário: horas no fuso, edição com troca de participantes, tarefas com data e período limitado', async () => {
    const r = await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'Reunião E2E', data: '2026-12-07', horaInicio: '09:30', horaFim: '10:15' }, rafael);
    const id = r.corpo.id as string;
    const mes = async () => (await amb.req('GET', '/agenda?de=2026-11-29&ate=2027-01-09', undefined, rafael)).corpo;
    let ev = (await mes()).eventos.find((e: { id: string }) => e.id === id);
    expect(ev).toMatchObject({ data: '2026-12-07', hora_inicio: '09:30', hora_fim: '10:15', criado_por: DEMO.rafael });
    expect(ev.participantes.map((p: { id: string }) => p.id)).toEqual([DEMO.rafael]);

    const editado = await amb.req('PATCH', `/agenda/${id}`, {
      tipo: 'pericia', titulo: 'Perícia E2E', data: '2026-12-08', horaInicio: '23:00', participantes: [DEMO.helena, DEMO.luisa],
    }, rafael);
    expect(editado.status).toBe(200);
    ev = (await mes()).eventos.find((e: { id: string }) => e.id === id);
    expect(ev).toMatchObject({ tipo: 'pericia', titulo: 'Perícia E2E', data: '2026-12-08', hora_inicio: '23:00', hora_fim: '00:00' });
    expect(ev.participantes).toHaveLength(2);
    expect((await amb.req('GET', '/agenda?de=2026-11-29&ate=2027-01-09&escopo=minha', undefined, luisa)).corpo.eventos.some((e: { id: string }) => e.id === id)).toBe(true);

    expect((await amb.req('PATCH', `/agenda/${id}`, { tipo: 'reuniao', titulo: 'x', data: '2026-12-08', horaInicio: '10:00', horaFim: '09:00' }, rafael)).status).toBe(400);
    expect((await amb.req('GET', '/agenda?de=2026-01-01&ate=2027-12-31', undefined, rafael)).status).toBe(400);

    const t = await amb.req('POST', '/tarefas', { titulo: 'Tarefa com data E2E', dataInterna: '2026-12-09', responsavelId: DEMO.rafael }, rafael);
    expect(t.status).toBe(201);
    expect((await mes()).tarefas.some((x: { titulo: string; data: string }) => x.titulo === 'Tarefa com data E2E' && x.data === '2026-12-09')).toBe(true);

    await amb.req('POST', `/agenda/${id}/cancelar`, {}, rafael);
    expect((await amb.req('PATCH', `/agenda/${id}`, { tipo: 'reuniao', titulo: 'x', data: '2026-12-08', horaInicio: '10:00' }, rafael)).status).toBe(404);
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
    const sessaoAberta = await amb.entrar(novo.email, 'nova-senha-1');
    expect((await amb.req('GET', '/processos', undefined, sessaoAberta)).status).toBe(200);
    await amb.req('PATCH', `/usuarios/${r.corpo.id}`, { ativo: false }, helena);
    await expect(amb.entrar(novo.email, 'nova-senha-1')).rejects.toThrow();
    // A sessão que já estava aberta para de valer na hora, não só quando vence.
    const depois = await amb.req('GET', '/processos', undefined, sessaoAberta);
    expect(depois.status).toBe(401);
    expect(depois.corpo.message).toMatch(/desativado/);
    expect((await amb.req('PATCH', `/usuarios/${DEMO.helena}`, { ativo: false }, helena)).status).toBe(400);
  });
});

describe('andamentos pelo DataJud', () => {
  const movimento = (codigo: number, nome: string, dataHora: string, complemento?: string) => ({
    codigo, nome, dataHora,
    ...(complemento ? { complementosTabelados: [{ codigo: 1, descricao: 'tipo_de_documento', nome: complemento, valor: 1 }] } : {}),
  });
  const numero = cnj(9101);
  const instancia = (movimentos: object[]) => [{
    grau: 'G1', classe: { codigo: 7, nome: 'Procedimento Comum Cível' },
    assuntos: [{ codigo: 7780, nome: 'Indenização por Dano Moral' }],
    orgaoJulgador: { codigo: 1, nome: '2ª Vara Cível de Belo Horizonte' }, movimentos,
  }];
  const historico = [
    movimento(26, 'Distribuição', '2026-03-02T10:00:00.000Z'),
    movimento(11010, 'Mero expediente', '2026-03-10T14:00:00.000Z'),
    movimento(219, 'Procedência', '20260601153000'),
  ];
  let processoId = '';

  const ficha = async () => (await amb.req('GET', `/processos/${processoId}`, undefined, luisa)).corpo;

  it('no cadastro, preenche o que ficou em branco e traz o histórico sem alertar', async () => {
    amb.datajudProcessos.set(numero, instancia(historico));
    const r = await amb.req('POST', '/processos', {
      numeroCnj: numero, cliente: 'Cliente DataJud', assunto: 'Assunto digitado', responsavelId: DEMO.luisa,
    }, helena);
    expect(r.status).toBe(201);
    processoId = r.corpo.id;

    const fim = Date.now() + 15_000;
    let f = await ficha();
    while (!f.andamentos_consultados_em && Date.now() < fim) {
      await new Promise((ok) => setTimeout(ok, 200));
      f = await ficha();
    }
    expect(amb.datajudConsultas.some((u) => u.includes('api_publica_tjmg'))).toBe(true);
    expect(f.classe).toBe('Procedimento Comum Cível');
    expect(f.assunto).toBe('Assunto digitado');
    expect(f.orgao_julgador).toBe('2ª Vara Cível de Belo Horizonte');
    expect(f.origem_campos).toEqual({ classe: 'tribunal', orgao_julgador: 'tribunal' });
    expect(f.andamentos).toHaveLength(3);
    expect(f.andamentos[0].descricao).toBe('Procedência');
    expect(f.andamentos.map((a: { eh_decisao: boolean }) => a.eh_decisao)).toEqual([true, false, false]);
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'nova_decisao')).toBe(false);
  });

  it('"Atualizar andamentos" insiste quando o CNJ está sobrecarregado, não duplica e avisa a decisão nova', async () => {
    amb.datajudProcessos.set(numero, instancia([
      ...historico,
      movimento(332, 'Concessão de antecipação de tutela', '2026-11-20T13:00:00.000Z', 'Decisão'),
      movimento(60, 'Expedição de documento', '2026-11-20T15:00:00.000Z', 'Mandado'),
    ]));
    amb.datajudRecusar = 2;
    const r = await amb.req('POST', `/processos/${processoId}/andamentos`, undefined, luisa);
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ novos: 2, decisoes: 1 });

    const alerta = (await alertasDe(luisa)).find((a) => a.tipo === 'nova_decisao');
    expect(alerta?.nivel).toBe('alto');
    expect(alerta?.titulo).toMatch(/^Decisão no processo /);

    const de_novo = await amb.req('POST', `/processos/${processoId}/andamentos`, undefined, luisa);
    expect(de_novo.corpo).toMatchObject({ novos: 0, decisoes: 0 });
    const f = await ficha();
    expect(f.andamentos).toHaveLength(5);
    expect(f.andamentos.find((a: { descricao: string }) => a.descricao === 'Expedição de documento').complemento).toBe('tipo de documento: Mandado');
  });

  it('CNJ fora do ar vira mensagem clara, sem erro; processo inexistente é 404', async () => {
    amb.datajudRecusar = 10;
    const r = await amb.req('POST', `/processos/${processoId}/andamentos`, undefined, luisa);
    amb.datajudRecusar = 0;
    expect(r.status).toBe(200);
    expect(r.corpo.mensagem).toMatch(/^Falha ao consultar o DataJud: o DataJud está sobrecarregado/);
    expect((await ficha()).andamentos_resultado).toBe(r.corpo.mensagem);
    expect((await amb.req('POST', '/processos/5c1ad000-0000-4000-8000-00000000ffff/andamentos', undefined, luisa)).status).toBe(404);
  });
});

describe('clientes', () => {
  let clienteId = '';

  it('valida CPF/CNPJ, não duplica e deduz o tipo de pessoa', async () => {
    expect((await amb.req('POST', '/clientes', { nome: 'CPF Errado', documento: '123.456.789-00' }, luisa)).status).toBe(400);
    expect((await amb.req('POST', '/clientes', { nome: 'Repetido', documento: '111.111.111-11' }, luisa)).status).toBe(400);
    expect((await amb.req('POST', '/clientes', { nome: 'Sem DDD', telefone: '9999-1234' }, luisa)).status).toBe(400);
    const r = await amb.req('POST', '/clientes', {
      nome: 'Comercial Alfa Ltda', documento: '11.222.333/0001-81', email: 'Contato@Alfa.com.br',
      whatsapp: '(34) 99999-0000', cep: '38010-000', cidade: 'Uberaba', uf: 'mg', representante: 'Joana Alfa',
    }, luisa);
    expect(r.status).toBe(201);
    clienteId = r.corpo.id;
    expect((await amb.req('POST', '/clientes', { nome: 'Outra', documento: '11222333000181' }, luisa)).status).toBe(400);
    const lista = (await amb.req('GET', '/clientes?busca=11.222', undefined, luisa)).corpo;
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ tipo: 'juridica', email: 'contato@alfa.com.br', whatsapp: '34999990000', uf: 'MG' });
  });

  it('processo com cliente cadastrado, ficha com processos, prazos, documentos e atendimentos', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(9201), clienteId, poloCliente: 'passivo', parteContraria: 'Fulano' }, luisa);
    expect(p.status).toBe(201);
    const at = await amb.req('POST', `/clientes/${clienteId}/atendimentos`, { canal: 'whatsapp', resumo: 'Cliente enviou a citação.', processoId: p.corpo.id }, luisa);
    expect(at.status).toBe(201);

    const editado = await amb.req('PATCH', `/clientes/${clienteId}`, { nome: 'Comercial Alfa S.A.' }, luisa);
    expect(editado.status).toBe(200);
    const f = (await amb.req('GET', `/clientes/${clienteId}`, undefined, luisa)).corpo;
    expect(f.nome).toBe('Comercial Alfa S.A.');
    expect(f.processos).toHaveLength(1);
    expect(f.processos[0]).toMatchObject({ polo: 'passivo', parte_contraria: 'Fulano' });
    expect(f.atendimentos[0]).toMatchObject({ canal: 'whatsapp', atendido_por: 'Luísa Martins' });
    const proc = (await amb.req('GET', `/processos/${p.corpo.id}`, undefined, luisa)).corpo;
    expect(proc.partes.find((x: { eh_cliente: boolean }) => x.eh_cliente)).toMatchObject({ nome: 'Comercial Alfa S.A.', pessoa_id: clienteId });
  });

  it('documentos: envia, baixa só quem enxerga, exclui de forma reversível e protege o comprovante', async () => {
    const conteudo = Buffer.from('%PDF-1.4 procuração de teste');
    const r = await amb.req('POST', '/documentos', {
      pessoaId: clienteId, tipo: 'procuracao', descricao: 'Procuração ad judicia',
      arquivoNome: 'procuração.pdf', mime: 'application/pdf', arquivoBase64: conteudo.toString('base64'),
    }, luisa);
    expect(r.status).toBe(201);
    expect((await amb.req('POST', '/documentos', { tipo: 'outro', arquivoNome: 'x.txt', arquivoBase64: 'eA==' }, luisa)).status).toBe(400);

    const baixar = (token: string) => fetch(`${amb.api}/documentos/${r.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${token}` } });
    const resp = await baixar(luisa);
    expect(resp.status).toBe(200);
    expect(resp.headers.get('content-type')).toBe('application/pdf');
    expect(resp.headers.get('content-disposition')).toBe("inline; filename*=UTF-8''procura%C3%A7%C3%A3o.pdf");
    expect(Buffer.from(await resp.arrayBuffer()).equals(conteudo)).toBe(true);

    const ficha = (await amb.req('GET', `/clientes/${clienteId}`, undefined, helena)).corpo;
    expect(ficha.documentos.map((d: { descricao: string }) => d.descricao)).toContain('Procuração ad judicia');

    expect((await amb.req('DELETE', `/documentos/${r.corpo.id}`, undefined, luisa)).status).toBe(200);
    expect((await baixar(luisa)).status).toBe(404);
    expect((await amb.req('GET', `/clientes/${clienteId}`, undefined, luisa)).corpo.documentos).toHaveLength(0);

    // O teste de prazos deu baixa com recibo.pdf no processo Horizonte.
    const procs = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo;
    const recibo = procs.documentos.find((d: { tipo: string; nome_arquivo: string }) => d.tipo === 'comprovante_protocolo' && d.nome_arquivo === 'recibo.pdf');
    expect(recibo).toBeDefined();
    const recusa = await amb.req('DELETE', `/documentos/${recibo.id}`, undefined, helena);
    expect(recusa.status).toBe(400);
    expect(recusa.corpo.message).toMatch(/prova da baixa/);
  });
});

describe('backups e segurança do login', () => {
  it('gestor vê e pede backup; associada não; só sócia agenda e cancela restauração', async () => {
    const { existsSync, readFileSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    expect((await amb.req('GET', '/backups', undefined, luisa)).status).toBe(403);
    const vazio = (await amb.req('GET', '/backups', undefined, rafael)).corpo;
    expect(vazio).toMatchObject({ disponivel: true, backups: [], pedidoPendente: false });

    expect((await amb.req('POST', '/backups', {}, rafael)).status).toBe(202);
    expect(existsSync(join(amb.pastaBackups, 'pedido-backup'))).toBe(true);
    expect((await amb.req('GET', '/backups', undefined, rafael)).corpo.pedidoPendente).toBe(true);

    const nome = 'sciadv-2026-11-29-101500.tar.gz';
    writeFileSync(join(amb.pastaBackups, nome), 'falso');
    writeFileSync(join(amb.pastaBackups, 'nao-e-backup.txt'), 'x');
    const lista = (await amb.req('GET', '/backups', undefined, helena)).corpo.backups;
    expect(lista.map((b: { nome: string }) => b.nome)).toEqual([nome]);

    expect((await amb.req('POST', `/backups/${nome}/restaurar`, {}, rafael)).status).toBe(403);
    expect((await amb.req('POST', '/backups/..%2F..%2Fsegredo/restaurar', {}, helena)).status).toBe(400);
    expect((await amb.req('POST', '/backups/sciadv-2020-01-01-000000.tar.gz/restaurar', {}, helena)).status).toBe(404);
    expect((await amb.req('POST', `/backups/${nome}/restaurar`, {}, helena)).status).toBe(202);
    expect(JSON.parse(readFileSync(join(amb.pastaBackups, 'restaurar.json'), 'utf8'))).toMatchObject({ arquivo: nome, por: DEMO.helena });
    expect((await amb.req('GET', '/backups', undefined, helena)).corpo.restauracaoPendente.arquivo).toBe(nome);
    expect((await amb.req('POST', '/backups/restaurar/cancelar', {}, helena)).status).toBe(200);
    expect(existsSync(join(amb.pastaBackups, 'restaurar.json'))).toBe(false);
  });

  it('5 senhas erradas bloqueiam o e-mail por 5 minutos, sem afetar os outros', async () => {
    const alvo = 'pedro@demo.sciadv.test';
    for (let i = 0; i < 5; i++) expect((await amb.req('POST', '/auth/entrar', { email: alvo, senha: `errada-${i}` })).status).toBe(401);
    const bloqueado = await amb.req('POST', '/auth/entrar', { email: alvo, senha: 'sciadv123' });
    expect(bloqueado.status).toBe(429);
    expect(bloqueado.corpo.message).toMatch(/Muitas tentativas/);
    expect((await amb.req('POST', '/auth/entrar', { email: 'PEDRO@demo.sciadv.test', senha: 'sciadv123' })).status).toBe(429);
    await amb.entrar('rafael@demo.sciadv.test');
  });
});

describe('financeiro', () => {
  const cliente = '5c1ad000-0000-4000-8000-00000000c002'; // Marcos Pereira
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

  it('associada não acessa; parcelas dividem os centavos; despesa reembolsável vira cobrança', async () => {
    expect((await amb.req('GET', '/financeiro/resumo', undefined, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'honorarios', descricao: 'x', valor: 10, vencimento: hoje }, luisa)).status).toBe(403);

    const r = await amb.req('POST', '/financeiro/lancamentos', {
      natureza: 'receita', categoria: 'honorarios', descricao: 'Honorários iniciais', valor: '1.000,00', vencimento: '2027-01-31', parcelas: 3, pessoaId: cliente,
    }, rafael);
    expect(r.status).toBe(201);
    expect(r.corpo.ids).toHaveLength(3);
    const lista = (await amb.req('GET', `/financeiro/lancamentos?pessoaId=${cliente}`, undefined, rafael)).corpo as { descricao: string; valor: string; vencimento: string }[];
    const parcelas = lista.filter((l) => l.descricao.startsWith('Honorários iniciais')).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
    expect(parcelas.map((l) => [l.valor, l.vencimento])).toEqual([['333.33', '2027-01-31'], ['333.33', '2027-02-28'], ['333.34', '2027-03-31']]);

    const d = await amb.req('POST', '/financeiro/lancamentos', {
      natureza: 'despesa', categoria: 'custas', descricao: 'Custas de apelação', valor: '250,50', vencimento: hoje, pessoaId: cliente,
      processoId: DEMO.procMarcos, reembolsavel: true, jaPago: true, formaPagamento: 'pix',
    }, rafael);
    expect(d.status).toBe(201);
    const reembolso = (await amb.req('GET', `/financeiro/lancamentos?processoId=${DEMO.procMarcos}`, undefined, rafael)).corpo
      .find((l: { descricao: string }) => l.descricao === 'Reembolso: Custas de apelação');
    expect(reembolso).toMatchObject({ natureza: 'receita', valor: '250.50', descricao: 'Reembolso: Custas de apelação', situacao: 'aberto' });
    expect((await amb.req('POST', '/financeiro/lancamentos', { natureza: 'despesa', categoria: 'custas', descricao: 'x', valor: 1, vencimento: hoje, reembolsavel: true }, rafael)).status).toBe(400);
  });

  it('baixa, recibo por extenso, estorno e cancelamento com as travas certas', async () => {
    const r = await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'exito', descricao: 'Êxito acordo', valor: 1234.5, vencimento: '2026-11-10', pessoaId: cliente }, helena);
    const id = r.corpo.ids[0];
    const lista = async () => (await amb.req('GET', '/financeiro/lancamentos?natureza=receita&situacao=vencido', undefined, helena)).corpo as { id: string }[];
    expect((await lista()).some((l) => l.id === id)).toBe(true);
    expect((await amb.req('GET', `/financeiro/recibo/${id}`, undefined, helena)).status).toBe(400);

    expect((await amb.req('POST', `/financeiro/lancamentos/${id}/baixa`, { pagoEm: '2026-11-20', formaPagamento: 'pix' }, helena)).status).toBe(200);
    expect((await amb.req('POST', `/financeiro/lancamentos/${id}/baixa`, { pagoEm: '2026-11-20' }, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/financeiro/lancamentos/${id}`, { valor: 10 }, helena)).status).toBe(400);
    expect((await amb.req('POST', `/financeiro/lancamentos/${id}/cancelar`, {}, helena)).status).toBe(400);
    const recibo = (await amb.req('GET', `/financeiro/recibo/${id}`, undefined, helena)).corpo;
    expect(recibo).toMatchObject({ pagador: 'Marcos Pereira', valor_pago: '1234.50', pago_em: '2026-11-20',
      valor_extenso: 'mil, duzentos e trinta e quatro reais e cinquenta centavos' });

    expect((await amb.req('POST', `/financeiro/lancamentos/${id}/estorno`, {}, helena)).status).toBe(200);
    expect((await amb.req('POST', `/financeiro/lancamentos/${id}/cancelar`, {}, helena)).status).toBe(200);
    expect((await lista()).some((l) => l.id === id)).toBe(false);
  });

  it('contrato mensal gera as mensalidades; cancelar o contrato cancela as abertas; resumo e prestação de contas', async () => {
    const c = await amb.req('POST', '/financeiro/contratos', {
      pessoaId: cliente, processoId: DEMO.procMarcos, tipo: 'mensal', descricao: 'Mensalidade de acompanhamento', valor: '800',
      parcelas: 4, primeiroVencimento: '2026-11-05',
    }, helena);
    expect(c.status).toBe(201);
    expect((await amb.req('POST', '/financeiro/contratos', { pessoaId: cliente, tipo: 'exito', descricao: 'Só êxito' }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/financeiro/contratos', { pessoaId: cliente, tipo: 'exito', descricao: 'Só êxito', percentualExito: '20' }, helena)).status).toBe(201);

    const contratos = (await amb.req('GET', `/financeiro/contratos?pessoaId=${cliente}`, undefined, helena)).corpo;
    expect(contratos.find((x: { id: string }) => x.id === c.corpo.id)).toMatchObject({ lancado: '3200.00', parcelas_abertas: 4 });

    const resumo = (await amb.req('GET', '/financeiro/resumo?mes=2026-11', undefined, rafael)).corpo;
    expect(resumo.periodo).toMatchObject({ de: '2026-11-01', ate: '2026-11-30' });
    expect(Number(resumo.atrasado.receber.total)).toBeGreaterThanOrEqual(800);
    expect(resumo.devedores.some((d: { nome: string }) => d.nome === 'Marcos Pereira')).toBe(true);

    const prest = (await amb.req('GET', `/financeiro/prestacao/${cliente}`, undefined, helena)).corpo;
    expect(prest.totais.despesasCobradas).toBe(737.82); // 250,50 deste teste + 487,32 da demonstração
    expect(prest.itens.length).toBeGreaterThan(5);

    expect((await amb.req('PATCH', `/financeiro/contratos/${c.corpo.id}`, { status: 'cancelado' }, helena)).status).toBe(200);
    const depois = (await amb.req('GET', `/financeiro/contratos?pessoaId=${cliente}`, undefined, helena)).corpo;
    expect(depois.find((x: { id: string }) => x.id === c.corpo.id)).toMatchObject({ status: 'cancelado', lancado: '0', parcelas_abertas: 0 });
  });
});

describe('calendário do escritório e prazos', () => {
  let processoId = '';
  let prazoId = '';
  let vencimentoOriginal = '';

  it('feriado da comarca entra no cálculo só daquela comarca, aponta os prazos afetados e o recálculo move o vencimento', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(9301), cliente: 'Cliente Calendário', comarca: 'Uberaba' }, helena);
    processoId = p.corpo.id;
    const base = { processoId, descricao: 'Manifestação E2E', quantidade: 5, unidade: 'dias_uteis', dataDisponibilizacao: '2027-04-26', responsavelId: DEMO.luisa };
    const criado = await amb.req('POST', '/prazos', base, helena);
    expect(criado.status).toBe(201);
    prazoId = criado.corpo.id;
    vencimentoOriginal = criado.corpo.vencimento;

    expect((await amb.req('POST', '/calendario/eventos', { descricao: 'x', dataInicio: vencimentoOriginal, abrangencia: 'todos' }, luisa)).status).toBe(403);
    const tjmg = ((await amb.req('GET', '/tribunais', undefined, helena)).corpo as { id: number; sigla: string }[]).find((t) => t.sigla === 'TJMG')!.id;
    const ev = await amb.req('POST', '/calendario/eventos', {
      descricao: 'Feriado municipal E2E', dataInicio: vencimentoOriginal.split('-').reverse().join('/'), abrangencia: 'comarca',
      tribunalId: tjmg, comarca: 'UBERABA', fonte: 'Lei municipal de teste',
    }, helena);
    expect(ev.status).toBe(201);
    // O feriado novo recalcula sozinho os prazos atingidos (backlog 144).
    const auto = ev.corpo.recalculados.find((a: { id: string }) => a.id === prazoId);
    expect(auto).toMatchObject({ antes: vencimentoOriginal, mudou: true });
    expect(auto.depois > vencimentoOriginal).toBe(true);

    // Outra comarca do mesmo tribunal não é afetada.
    const outra = await amb.req('POST', '/processos', { numeroCnj: cnj(9302), cliente: 'Cliente BH', comarca: 'Belo Horizonte' }, helena);
    const simBh = await amb.req('POST', '/prazos/calcular', { ...base, processoId: outra.corpo.id }, helena);
    expect(simBh.corpo.vencimento).toBe(vencimentoOriginal);

    const r = await amb.req('POST', `/prazos/${prazoId}/recalcular`, {}, helena);
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ antes: auto.depois, mudou: false });
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'prazo_recalculado')).toBe(true);

    const cal = (await amb.req('GET', '/calendario/eventos?ano=2027', undefined, luisa)).corpo;
    expect(cal.escritorio.some((e: { descricao: string }) => e.descricao === 'Feriado municipal E2E')).toBe(true);
    expect(cal.referencia.length).toBeGreaterThan(5);
  });

  it('importa lista colada; linha inválida recusa tudo', async () => {
    const ok = await amb.req('POST', '/calendario/importar', {
      abrangencia: 'uf', uf: 'MG', efeito: 'suspensao_prazos', texto: '14/06/2027 Portaria de teste A\n2027-06-21 a 2027-06-22; Portaria de teste B',
    }, helena);
    expect(ok.status).toBe(201);
    expect(ok.corpo.importados).toBe(2);
    const ruim = await amb.req('POST', '/calendario/importar', { abrangencia: 'todos', texto: '01/07/2027 Boa\n31/02/2027 Data que não existe' }, helena);
    expect(ruim.status).toBe(400);
    expect(ruim.corpo.message).toMatch(/Linha 2/);
  });

  it('conferência por outra pessoa; lista sem conferência; reabrir só gestão e com justificativa', async () => {
    expect((await amb.req('POST', `/prazos/${prazoId}/conferir`, {}, helena)).status).toBe(400); // quem criou
    const sem = (await amb.req('GET', '/prazos?filtro=sem_conferencia', undefined, rafael)).corpo as { id: string }[];
    expect(sem.some((x) => x.id === prazoId)).toBe(true);
    expect((await amb.req('POST', `/prazos/${prazoId}/conferir`, {}, rafael)).status).toBe(200);
    const lista = (await amb.req('GET', `/prazos?responsavelId=${DEMO.luisa}`, undefined, rafael)).corpo as { id: string; conferido_por: string }[];
    expect(lista.find((x) => x.id === prazoId)?.conferido_por).toBe('Rafael Costa');

    await amb.req('POST', `/prazos/${prazoId}/baixa`, { modo: 'sem_comprovante', justificativa: 'protocolado no balcão, recibo depois' }, helena);
    expect((await amb.req('POST', `/prazos/${prazoId}/reabrir`, { justificativa: 'baixado no processo errado' }, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/prazos/${prazoId}/reabrir`, { justificativa: 'curta' }, helena)).status).toBe(400);
    expect((await amb.req('POST', `/prazos/${prazoId}/reabrir`, { justificativa: 'baixado no processo errado' }, helena)).status).toBe(200);
    const aberto = ((await amb.req('GET', '/prazos', undefined, helena)).corpo as { id: string; justificativa_reabertura: string }[]).find((x) => x.id === prazoId);
    expect(aberto?.justificativa_reabertura).toBe('baixado no processo errado');
  });
});

describe('tarefas: checklist, comentários, recorrência e esteira editável', () => {
  it('checklist e menção em comentário avisam as pessoas certas', async () => {
    const t = await amb.req('POST', '/tarefas', { titulo: 'Tarefa com checklist E2E', responsavelId: DEMO.pedro,
      checklist: [{ texto: 'Juntar procuração' }, { texto: 'Conferir custas' }] }, rafael);
    expect(t.status).toBe(201);
    const id = t.corpo.id;
    expect((await amb.req('PATCH', `/tarefas/${id}`, { checklist: [{ texto: 'Juntar procuração', feito: true }, { texto: 'Conferir custas' }] }, rafael)).status).toBe(200);
    expect((await amb.req('PATCH', `/tarefas/${id}`, { checklist: [{ texto: '' }] }, rafael)).status).toBe(400);
    const quadro = ((await amb.req('GET', '/tarefas?escopo=todas', undefined, rafael)).corpo as { id: string; checklist_feitos: number; checklist_total: number }[]).find((x) => x.id === id);
    expect(quadro).toMatchObject({ checklist_feitos: 1, checklist_total: 2 });

    const c = await amb.req('POST', `/tarefas/${id}/comentarios`, { corpo: 'Pode revisar, @Luísa? A procuração está na pasta.' }, rafael);
    expect(c.corpo.mencoes).toBe(1);
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'mencao' && a.titulo.includes('Tarefa com checklist E2E'))).toBe(true);
    const det = (await amb.req('GET', `/tarefas/${id}`, undefined, rafael)).corpo;
    expect(det.comentarios).toHaveLength(1);
    expect(det.comentarios[0]).toMatchObject({ autor: 'Rafael Costa', meu: true });
  });

  it('recorrente semanal: concluir cria a próxima com checklist desmarcado, até a data final', async () => {
    const t = await amb.req('POST', '/tarefas', { titulo: 'Relatório semanal E2E', responsavelId: DEMO.rafael, dataInterna: '2027-03-01',
      recorrencia: 'semanal', recorrenciaAte: '2027-03-10', checklist: [{ texto: 'Enviar ao cliente', feito: true }] }, rafael);
    expect((await amb.req('POST', '/tarefas', { titulo: 'x', recorrencia: 'semanal' }, rafael)).status).toBe(400);
    await amb.req('PATCH', `/tarefas/${t.corpo.id}`, { status: 'concluida' }, rafael);
    const todas = () => amb.req('GET', '/tarefas?escopo=todas', undefined, rafael).then((r) => (r.corpo as { id: string; titulo: string; status: string; data_interna: string }[])
      .filter((x) => x.titulo === 'Relatório semanal E2E'));
    const segunda = (await todas()).find((x) => x.status === 'a_fazer')!;
    expect(segunda.data_interna.slice(0, 10)).toBe('2027-03-08');
    expect((await amb.req('GET', `/tarefas/${segunda.id}`, undefined, rafael)).corpo.checklist).toEqual([{ texto: 'Enviar ao cliente', feito: false }]);
    await amb.req('PATCH', `/tarefas/${segunda.id}`, { status: 'concluida' }, rafael);
    expect((await todas()).filter((x) => x.status === 'a_fazer')).toHaveLength(0); // 15/03 passaria da data final
  });

  it('esteira editável: só gestão, etapas em ordem e prazos novos usam o modelo novo', async () => {
    const modelos = (await amb.req('GET', '/esteiras/modelos', undefined, luisa)).corpo as { id: string; codigo: string; etapas: unknown[] }[];
    const contestacao = modelos.find((m) => m.codigo === 'contestacao')!;
    const etapas = [{ titulo: 'Entrevista com o cliente', dias: 8, papel: 'associado' }, { titulo: 'Minuta', dias: 5 },
      { titulo: 'Revisão do sócio', dias: 3, papel: 'socio_admin' }, { titulo: 'Conferir anexos', dias: 2 }, { titulo: 'Protocolar', dias: 1, papel: 'estagiario' }];
    expect((await amb.req('PUT', `/esteiras/modelos/${contestacao.id}/etapas`, { etapas }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', `/esteiras/modelos/${contestacao.id}/etapas`, { etapas: [{ titulo: 'Antes', dias: 1 }, { titulo: 'Depois', dias: 3 }] }, helena)).status).toBe(400);
    expect((await amb.req('PUT', `/esteiras/modelos/${contestacao.id}/etapas`, { etapas }, helena)).status).toBe(200);
    const depois = ((await amb.req('GET', '/esteiras/modelos', undefined, helena)).corpo as { id: string; etapas: { titulo: string }[] }[]).find((m) => m.id === contestacao.id)!;
    expect(depois.etapas.map((e) => e.titulo)).toEqual(etapas.map((e) => e.titulo));
  });
});

describe('intimações: nome monitorado, sugestões, lote, audiência e saúde da captura', () => {
  let nomeId = '';
  const numCarteira = cnj(9401);
  const numFora = cnj(9402);

  it('captura por nome: da carteira entra pendente; fora dela, verificar (homônimo)', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: numCarteira, cliente: 'Cliente Nome E2E' }, helena);
    expect(p.status).toBe(201);
    expect((await amb.req('POST', '/nomes-monitorados', { tipo: 'advogado', nome: 'Helena' }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/nomes-monitorados', { tipo: 'advogado', nome: 'Helena Andrade' }, luisa)).status).toBe(403);
    const n = await amb.req('POST', '/nomes-monitorados', { tipo: 'advogado', nome: 'Helena Andrade' }, helena);
    expect(n.status).toBe(201);
    nomeId = n.corpo.id;
    amb.djenItens = [
      { id: 990001, numero_processo: numCarteira, texto: 'Intime-se a parte autora para, no prazo de 15 (quinze) dias, apresentar réplica à contestação.', data_disponibilizacao: '2026-11-26' },
      { id: 990002, numero_processo: numFora, texto: 'Designo audiência de conciliação para o dia 15/12/2026, às 14h30, por videoconferência.', data_disponibilizacao: '2026-11-26' },
    ];
    const r = await amb.req('POST', `/nomes-monitorados/${nomeId}/capturar`, {}, helena);
    expect(r.corpo).toMatchObject({ recebidas: 2, novas: 2 });
    expect(amb.djenUltimaUrl).toContain('nomeAdvogado=Helena+Andrade');
    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { numero_cnj: string; status: string; nome_monitorado: string }[];
    const daCarteira = caixa.find((i) => i.numero_cnj?.replace(/\D/g, '') === numCarteira)!;
    const fora = caixa.find((i) => i.numero_cnj?.replace(/\D/g, '') === numFora)!;
    expect(daCarteira).toMatchObject({ status: 'pendente', nome_monitorado: 'Helena Andrade' });
    expect(fora.status).toBe('verificar');
  });

  it('o detalhe traz a sugestão de prazo e de audiência; agendar cria o compromisso e dá por triada', async () => {
    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string; numero_cnj: string }[];
    const idReplica = caixa.find((i) => i.numero_cnj?.replace(/\D/g, '') === numCarteira)!.id;
    const det = (await amb.req('GET', `/intimacoes/${idReplica}`, undefined, helena)).corpo;
    expect(det.sugestao.prazo).toMatchObject({ tipoCodigo: 'replica', tipoNome: 'Réplica', quantidade: 15, diasDoTexto: true });

    const idAud = caixa.find((i) => i.numero_cnj?.replace(/\D/g, '') === numFora)!.id;
    const detAud = (await amb.req('GET', `/intimacoes/${idAud}`, undefined, helena)).corpo;
    expect(detAud.sugestao.audiencia).toMatchObject({ data: '2026-12-15', hora: '14:30', virtual: true });
    expect((await amb.req('POST', `/intimacoes/${idAud}/audiencia`, { titulo: 'Audiência', data: '2026-12-15', horaInicio: '14:30' }, helena)).status).toBe(400);

    const procFora = await amb.req('POST', '/processos', { numeroCnj: numFora, cliente: 'Cliente Audiência E2E', responsavelId: DEMO.luisa }, helena);
    expect((await amb.req('GET', `/intimacoes/${idAud}`, undefined, helena)).corpo.status).toBe('pendente'); // cadastro vinculou
    const ag = await amb.req('POST', `/intimacoes/${idAud}/audiencia`, { titulo: 'Audiência de conciliação', data: '2026-12-15', horaInicio: '14:30', modalidade: 'virtual' }, helena);
    expect(ag.status).toBe(201);
    expect((await amb.req('GET', `/intimacoes/${idAud}`, undefined, helena)).corpo).toMatchObject({ status: 'triada', acao: 'audiencia_agendada' });
    const ficha = (await amb.req('GET', `/processos/${procFora.corpo.id}`, undefined, helena)).corpo;
    expect(ficha.eventos[0]).toMatchObject({ titulo: 'Audiência de conciliação', tipo: 'audiencia' });
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'audiencia_agendada')).toBe(true);
  });

  it('triagem em lote e estatísticas; 3 falhas seguidas avisam a gestão', async () => {
    amb.djenItens = [
      { id: 990011, numero_processo: cnj(9411), texto: 'Ciência às partes.', data_disponibilizacao: '2026-11-27' },
      { id: 990012, numero_processo: cnj(9412), texto: 'Ciência às partes.', data_disponibilizacao: '2026-11-27' },
    ];
    await amb.req('POST', `/nomes-monitorados/${nomeId}/capturar`, {}, helena);
    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string; numero_cnj: string }[];
    const ids = caixa.filter((i) => [cnj(9411), cnj(9412)].includes(i.numero_cnj?.replace(/\D/g, ''))).map((i) => i.id);
    expect(ids).toHaveLength(2);
    const lote = await amb.req('POST', '/intimacoes/triar-lote', { ids, acao: 'nao_e_do_escritorio' }, helena);
    expect(lote.corpo.triadas).toBe(2);

    amb.djenFalhar = true;
    for (let i = 0; i < 3; i++) await amb.req('POST', `/nomes-monitorados/${nomeId}/capturar`, {}, helena);
    amb.djenFalhar = false;
    expect((await alertasDe(rafael)).some((a) => a.tipo === 'captura_falhando')).toBe(true);
    const est = (await amb.req('GET', '/intimacoes/estatisticas', undefined, helena)).corpo;
    expect(est.dias).toHaveLength(14);
    expect(est.fontes.find((f: { rotulo: string }) => f.rotulo === 'Helena Andrade')).toMatchObject({ falhas_seguidas: 3 });
    await amb.req('POST', `/nomes-monitorados/${nomeId}/capturar`, {}, helena);
    expect((await amb.req('GET', '/nomes-monitorados', undefined, helena)).corpo[0].falhas_seguidas).toBe(0);
  });
});

describe('processos: importação, carteira da OAB, notas, partes, relações, sigilo, encerramento', () => {
  it('importação de planilha: simula, aponta erros por linha e importa as válidas', async () => {
    const linhas = [
      { numeroCnj: cnj(9501), cliente: 'Importado Um', parteContraria: 'Banco X', poloCliente: 'passivo', responsavel: 'luisa@demo.sciadv.test', etiquetas: 'bancário, revisional' },
      { numeroCnj: '123', cliente: 'Número ruim' },
      { numeroCnj: cnj(9502), cliente: 'Importado Dois', responsavel: 'Ninguém Desconhecido' },
      { numeroCnj: cnj(9501), cliente: 'Repetido' },
      { numeroCnj: cnj(9503), cliente: 'Importado Três', area: 'trabalhista', comarca: 'Uberaba' },
    ];
    const sim = (await amb.req('POST', '/processos/importar', { linhas, simular: true }, helena)).corpo;
    expect(sim).toMatchObject({ simulado: true, importados: 0, erros: 3 });
    const r = (await amb.req('POST', '/processos/importar', { linhas }, helena)).corpo;
    expect(r).toMatchObject({ importados: 2, erros: 3 });
    expect(r.resultados.find((x: { linha: number }) => x.linha === 3).erro).toMatch(/Ninguém Desconhecido/);
    expect(r.resultados.find((x: { linha: number }) => x.linha === 4).erro).toMatch(/repetido/);
    const lista = (await amb.req('GET', '/processos?etiqueta=bancário', undefined, helena)).corpo as { numero_cnj: string; responsavel: string; tags: string[] }[];
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({ responsavel: 'Luísa Martins', tags: ['bancário', 'revisional'] });
    expect((await amb.req('POST', '/processos/importar', { linhas: [linhas[0]] }, helena)).corpo.resultados[0].erro).toMatch(/já está cadastrado/);
  });

  it('carteira pela OAB agrupa por processo e marca o que já está cadastrado', async () => {
    const oab = ((await amb.req('GET', '/oabs', undefined, helena)).corpo as { id: string }[])[0]!;
    amb.djenItens = [
      { id: 990101, numero_processo: cnj(9601), texto: 'a', data_disponibilizacao: '2026-10-01' },
      { id: 990102, numero_processo: cnj(9601), texto: 'b', data_disponibilizacao: '2026-11-01' },
      { id: 990103, numero_processo: cnj(9501), texto: 'c', data_disponibilizacao: '2026-11-05' },
    ];
    const r = (await amb.req('GET', `/oabs/${oab.id}/carteira`, undefined, helena)).corpo;
    expect(amb.djenUltimaUrl).toContain('numeroOab=');
    const novo = r.processos.find((p: { numeroCnj: string }) => p.numeroCnj === cnj(9601));
    expect(novo).toMatchObject({ publicacoes: 2, ultima: '2026-11-01', jaCadastrado: false });
    expect(r.processos.find((p: { numeroCnj: string }) => p.numeroCnj === cnj(9501)).jaCadastrado).toBe(true);
  });

  it('notas com menção, partes, relacionados, filtros salvos', async () => {
    const lista = (await amb.req('GET', '/processos?busca=Importado Um', undefined, helena)).corpo as { id: string }[];
    const id = lista[0]!.id;
    const nota = await amb.req('POST', `/processos/${id}/notas`, { corpo: '@Rafael o cliente quer acordo, ver proposta.' }, helena);
    expect(nota.corpo.mencoes).toBe(1);
    expect((await alertasDe(rafael)).some((a) => a.tipo === 'mencao' && a.titulo.includes('citou você no processo'))).toBe(true);

    const parte = await amb.req('POST', `/processos/${id}/partes`, { nome: 'Testemunha Fulana', polo: 'terceiro' }, helena);
    expect(parte.status).toBe(201);
    let ficha = (await amb.req('GET', `/processos/${id}`, undefined, helena)).corpo;
    const cliente = ficha.partes.find((x: { eh_cliente: boolean }) => x.eh_cliente);
    expect((await amb.req('DELETE', `/processos/${id}/partes/${cliente.id}`, undefined, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/processos/${id}/partes/${parte.corpo.id}`, { polo: 'ativo' }, helena)).status).toBe(200);
    expect((await amb.req('DELETE', `/processos/${id}/partes/${parte.corpo.id}`, undefined, helena)).status).toBe(200);

    expect((await amb.req('POST', `/processos/${id}/relacionados`, { numeroCnj: cnj(9999), tipo: 'recurso' }, helena)).status).toBe(404);
    expect((await amb.req('POST', `/processos/${id}/relacionados`, { numeroCnj: cnj(9503), tipo: 'apenso' }, helena)).status).toBe(201);
    ficha = (await amb.req('GET', `/processos/${id}`, undefined, helena)).corpo;
    expect(ficha.notas[0].autor).toBe('Helena Andrade');
    expect(ficha.relacionados[0]).toMatchObject({ tipo: 'apenso', numero_cnj: expect.any(String) });
    const outro = (await amb.req('GET', `/processos/${ficha.relacionados[0].id}`, undefined, helena)).corpo;
    expect(outro.relacionados[0].id).toBe(id);

    const f = await amb.req('POST', '/filtros', { nome: 'Bancários', consulta: 'etiqueta=banc%C3%A1rio&status=ativo' }, helena);
    expect(f.status).toBe(201);
    expect((await amb.req('POST', '/filtros', { nome: 'Ruim', consulta: '<script>' }, helena)).status).toBe(400);
    expect((await amb.req('GET', '/filtros', undefined, helena)).corpo.map((x: { nome: string }) => x.nome)).toEqual(['Bancários']);
    expect((await amb.req('GET', '/filtros', undefined, luisa)).corpo).toEqual([]);
  });

  it('sigilo: só quem está na lista enxerga; encerramento exige baixar prazos e grava o resultado', async () => {
    const id = ((await amb.req('GET', '/processos?busca=Importado Dois', undefined, helena)).corpo as { id: string }[])[0]?.id
      ?? ((await amb.req('GET', '/processos?busca=Importado Três', undefined, helena)).corpo as { id: string }[])[0]!.id;
    expect((await amb.req('POST', `/processos/${id}/sigilo`, { sigiloso: true, acessos: [] }, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/processos/${id}/sigilo`, { sigiloso: true, acessos: [DEMO.rafael] }, helena)).status).toBe(200);
    expect((await amb.req('GET', `/processos/${id}`, undefined, luisa)).status).toBe(404);
    expect((await amb.req('GET', `/processos/${id}`, undefined, rafael)).status).toBe(200);
    expect((await amb.req('GET', `/processos/${id}`, undefined, helena)).corpo.acessos.map((a: { nome: string }) => a.nome).sort()).toEqual(['Helena Andrade', 'Rafael Costa']);
    await amb.req('POST', `/processos/${id}/sigilo`, { sigiloso: false, acessos: [] }, helena);
    expect((await amb.req('GET', `/processos/${id}`, undefined, luisa)).status).toBe(200);

    await amb.req('POST', '/prazos', { processoId: id, descricao: 'Prazo antes de encerrar', quantidade: 5, unidade: 'dias_uteis', dataDisponibilizacao: '2027-02-01' }, helena);
    expect((await amb.req('POST', `/processos/${id}/encerrar`, { resultado: 'acordo' }, helena)).status).toBe(400);
    const enc = await amb.req('POST', `/processos/${id}/encerrar`, { resultado: 'acordo', motivo: 'Acordo homologado', mesmoComPrazos: true, encerradoEm: '2027-02-10' }, helena);
    expect(enc.status).toBe(200);
    const ficha = (await amb.req('GET', `/processos/${id}`, undefined, helena)).corpo;
    expect(ficha).toMatchObject({ status: 'arquivado', resultado: 'acordo', encerrado_em: '2027-02-10' });
    expect((await amb.req('PATCH', `/processos/${id}`, { risco: 'remoto', valorProvisionado: '1.500,00' }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/processos?status=arquivado&risco=remoto', undefined, helena)).corpo.some((p: { id: string }) => p.id === id)).toBe(true);
    expect((await amb.req('POST', `/processos/${id}/reativar`, {}, helena)).status).toBe(200);
  });
});

describe('notificações e e-mail', () => {
  /** Data e hora de Brasília daqui a `ms` milissegundos, no formato que a agenda recebe. */
  const emBrasilia = (ms: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(Date.now() + ms)).map((x) => [x.type, x.value]));
    return { data: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
  };
  /** Corpo legível de uma mensagem (desfaz o quoted-printable do nodemailer). */
  const legivel = (bruto: string) => Buffer.from(bruto.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
  const esperar = async (cond: () => boolean | Promise<boolean>, segundos = 20) => {
    for (let i = 0; i < segundos * 2; i++) {
      if (await cond()) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  };

  it('preferências: padrão, validação do silêncio e gravação por pessoa', async () => {
    const p = (await amb.req('GET', '/notificacoes/preferencias', undefined, rafael)).corpo;
    expect(p).toMatchObject({ notificar_windows: true, som: true, nivel_minimo: 'alto', email_diario: false, email_hora: '07:00', emailConfigurado: false });
    expect((await amb.req('PUT', '/notificacoes/preferencias', { silencioInicio: '22:00' }, rafael)).status).toBe(400);
    expect((await amb.req('PUT', '/notificacoes/preferencias', { emailHora: '25:00' }, rafael)).status).toBe(400);
    const r = await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, som: false, nivelMinimo: 'medio', silencioInicio: '22:00', silencioFim: '07:00' }, rafael);
    expect(r.corpo).toMatchObject({ som: false, nivel_minimo: 'medio', silencio_inicio: '22:00', silencio_fim: '07:00' });
    expect((await amb.req('GET', '/notificacoes/preferencias', undefined, luisa)).corpo.nivel_minimo).toBe('alto');
  });

  it('avisos novos respeitam o nível mínimo, o silêncio e o desligamento', async () => {
    const desde = new Date(Date.now() - 1000).toISOString();
    await amb.req('POST', '/tarefas', { titulo: 'Aviso médio E2E', responsavelId: DEMO.rafael }, helena);
    const novas = async () => (await amb.req('GET', `/notificacoes/novas?desde=${encodeURIComponent(desde)}`, undefined, rafael)).corpo as
      { som: boolean; alertas: { titulo: string; nivel: string; link: string }[] };
    const aviso = (n: Awaited<ReturnType<typeof novas>>) => n.alertas.find((a) => a.titulo.includes('Aviso médio E2E'));

    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, som: true, nivelMinimo: 'medio' }, rafael);
    const n1 = await novas();
    expect(aviso(n1)).toMatchObject({ nivel: 'medio', link: '/tarefas' });
    expect(n1.som).toBe(true);

    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, nivelMinimo: 'alto' }, rafael);
    expect(aviso(await novas())).toBeUndefined();

    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, nivelMinimo: 'informativo', silencioInicio: '00:00', silencioFim: '23:59' }, rafael);
    expect(aviso(await novas())).toBeUndefined();

    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: false, nivelMinimo: 'informativo' }, rafael);
    expect((await novas()).alertas).toHaveLength(0);
    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, som: true, nivelMinimo: 'alto' }, rafael);
  });

  it('compromisso gera lembrete na véspera e duas horas antes para os participantes', async () => {
    const daqui1h = emBrasilia(60 * 60_000);
    const amanha = emBrasilia(20 * 60 * 60_000);
    expect((await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'Lembrete curto E2E', data: daqui1h.data, horaInicio: daqui1h.hora, participantes: [DEMO.rafael] }, helena)).status).toBe(201);
    expect((await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'Lembrete véspera E2E', data: amanha.data, horaInicio: amanha.hora, participantes: [DEMO.rafael] }, helena)).status).toBe(201);
    let alertas: Awaited<ReturnType<typeof alertasDe>> = [];
    expect(await esperar(async () => {
      alertas = await alertasDe(rafael);
      return alertas.some((a) => a.titulo === 'Daqui a pouco: Lembrete curto E2E') && alertas.some((a) => a.titulo === 'Amanhã: Lembrete véspera E2E');
    })).toBe(true);
    expect(alertas.find((a) => a.titulo === 'Daqui a pouco: Lembrete curto E2E')).toMatchObject({ tipo: 'lembrete_2h', nivel: 'alto' });
    expect(alertas.find((a) => a.titulo === 'Amanhã: Lembrete véspera E2E')).toMatchObject({ tipo: 'lembrete_1d', nivel: 'medio' });
    // Não repete a cada volta do vigia.
    await new Promise((r) => setTimeout(r, 3500));
    expect((await alertasDe(rafael)).filter((a) => a.titulo === 'Daqui a pouco: Lembrete curto E2E')).toHaveLength(1);
  }, 40_000);

  it('e-mail do escritório: só a gestão configura, a senha não volta, teste e resumo diário chegam uma vez', async () => {
    const cfg = { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <prazos@demo.sciadv.test>', ativo: true };
    expect((await amb.req('PUT', '/notificacoes/email', cfg, luisa)).status).toBe(403);
    expect((await amb.req('GET', '/notificacoes/email', undefined, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/notificacoes/email', { ...cfg, remetente: 'sem arroba' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/notificacoes/email', { ...cfg, usuario: 'conta', senha: 'segredo-smtp' }, helena)).status).toBe(200);
    const lido = (await amb.req('GET', '/notificacoes/email', undefined, helena)).corpo;
    expect(lido).toMatchObject({ host: '127.0.0.1', tem_senha: true, usuario: 'conta' });
    expect(JSON.stringify(lido)).not.toContain('segredo-smtp');
    expect(lido.senha_cifrada).toBeUndefined();
    // Sem usuário, a senha guardada é apagada (o SMTP falso não autentica).
    expect((await amb.req('PUT', '/notificacoes/email', cfg, helena)).status).toBe(200);
    expect((await amb.req('GET', '/notificacoes/email', undefined, helena)).corpo.tem_senha).toBe(false);
    expect((await amb.req('GET', '/notificacoes/preferencias', undefined, luisa)).corpo.emailConfigurado).toBe(true);

    amb.emails.length = 0;
    expect((await amb.req('POST', '/notificacoes/email/teste', { resumo: false }, luisa)).status).toBe(403);
    const t = await amb.req('POST', '/notificacoes/email/teste', { resumo: false }, helena);
    expect(t.corpo.mensagem).toMatch(/Enviado para helena@/);
    expect(amb.emails.at(-1)?.para).toEqual(['<helena@demo.sciadv.test>']);
    expect(amb.emails.at(-1)?.dados).toContain('SciAdv: teste de e-mail');
    expect((await amb.req('GET', '/notificacoes/email', undefined, helena)).corpo.ultimo_teste_resultado).toMatch(/Enviado/);

    const previa = await amb.req('POST', '/notificacoes/email/teste', { resumo: true }, rafael);
    expect(previa.status).toBe(200);
    const corpo = legivel(amb.emails.at(-1)!.dados);
    expect(corpo).toContain('Bom dia, Rafael');
    expect(corpo).toContain('Prazo esquecido E2E');

    amb.emails.length = 0;
    await amb.req('PUT', '/notificacoes/preferencias', { notificarWindows: true, nivelMinimo: 'alto', emailDiario: true, emailHora: '00:00' }, rafael);
    expect(await esperar(() => amb.emails.some((e) => e.para.includes('<rafael@demo.sciadv.test>')))).toBe(true);
    expect((await amb.req('GET', '/notificacoes/preferencias', undefined, rafael)).corpo.email_enviado_em).toBeTruthy();
    await new Promise((r) => setTimeout(r, 3500));
    expect(amb.emails.filter((e) => e.para.includes('<rafael@demo.sciadv.test>'))).toHaveLength(1);

    // Servidor fora do ar: a mensagem de erro chega à tela e fica registrada no último teste.
    await amb.req('PUT', '/notificacoes/email', { ...cfg, porta: 1 }, helena);
    const falha = await amb.req('POST', '/notificacoes/email/teste', { resumo: false }, helena);
    expect(falha.status).toBe(400);
    expect(falha.corpo.message).toMatch(/^Falhou/);
    expect((await amb.req('GET', '/notificacoes/email', undefined, helena)).corpo.ultimo_teste_resultado).toMatch(/^Falhou/);
    await amb.req('PUT', '/notificacoes/email', { ...cfg, ativo: false }, helena);
  }, 60_000);
});

describe('segurança e acesso', () => {
  const criarPessoa = async (email: string, papel = 'associado', senha = 'senha-e2e-123') => {
    const r = await amb.req('POST', '/usuarios', { nome: `Pessoa ${email}`, email, papel, senha }, helena);
    expect(r.status).toBe(201);
    return { id: r.corpo.id as string, token: await amb.entrar(email, senha) };
  };
  const login = (email: string, senha: string, codigo?: string) => amb.req('POST', '/auth/entrar', { email, senha, codigo });

  it('dois fatores: QR, confirmação, código no login, sem reuso, e o sócio desliga', async () => {
    const email = 'dois.fatores.e2e@demo.sciadv.test';
    const p = await criarPessoa(email);
    const prep = await amb.req('POST', '/seguranca/2fa/preparar', {}, p.token);
    expect(prep.corpo.url).toMatch(/^otpauth:\/\/totp\/.*secret=[A-Z2-7]{32}&issuer=SciAdv/);
    const segredo = prep.corpo.segredo as string;
    expect((await amb.req('POST', '/seguranca/2fa/confirmar', { codigo: '000000' === codigoNoPasso(segredo, passoAtual()) ? '111111' : '000000' }, p.token)).status).toBe(400);
    expect((await amb.req('POST', '/seguranca/2fa/confirmar', { codigo: codigoNoPasso(segredo, passoAtual()) }, p.token)).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, p.token)).corpo.totpAtivo).toBe(true);

    expect((await login(email, 'senha-e2e-123')).corpo).toMatchObject({ precisaCodigo: true, codigo: true, passkey: null });
    expect((await login(email, 'errada', codigoNoPasso(segredo, passoAtual() + 1))).status).toBe(401);
    expect((await login(email, 'senha-e2e-123', codigoNoPasso(segredo, passoAtual()))).status).toBe(401); // já usado na confirmação
    const ok = await login(email, 'senha-e2e-123', codigoNoPasso(segredo, passoAtual() + 1));
    expect(ok.corpo.token).toBeTruthy();
    expect((await login(email, 'senha-e2e-123', codigoNoPasso(segredo, passoAtual() + 1))).status).toBe(401); // reuso

    expect((await amb.req('POST', `/usuarios/${p.id}/2fa/desligar`, {}, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/usuarios/${p.id}/2fa/desligar`, {}, helena)).status).toBe(200);
    expect((await login(email, 'senha-e2e-123')).corpo.token).toBeTruthy();

    const acessos = (await amb.req('GET', `/auditoria?tipo=acesso&pessoa=${p.id}`, undefined, helena)).corpo.registros as { detalhe: { acao: string } }[];
    const acoes = acessos.map((a) => a.detalhe.acao);
    expect(acoes).toEqual(expect.arrayContaining(['login', 'login_recusado', 'login_2fa_recusado', '2fa_ligado']));
    const desligado = (await amb.req('GET', '/auditoria?tipo=acesso', undefined, helena)).corpo.registros as { detalhe: { acao: string }; usuario: string; rotulo: string }[];
    expect(desligado.find((a) => a.detalhe.acao === '2fa_desligado')).toMatchObject({ usuario: 'Helena Andrade', rotulo: `Pessoa ${email}` });
  });

  it('encerrar sessões derruba os outros dispositivos e a troca de senha também', async () => {
    const email = 'sessoes.e2e@demo.sciadv.test';
    const p = await criarPessoa(email);
    const outro = await amb.entrar(email, 'senha-e2e-123');
    const r = await amb.req('POST', '/seguranca/sessoes/encerrar', {}, p.token);
    expect(r.corpo.token).toBeTruthy();
    const eu = (t: string) => amb.req('GET', '/auth/eu', undefined, t);
    expect((await eu(outro)).status).toBe(401);
    expect((await eu(outro)).corpo.message).toMatch(/encerrada/);
    expect((await eu(p.token)).status).toBe(401);
    expect((await eu(r.corpo.token)).status).toBe(200);

    const troca = await amb.req('POST', '/auth/senha', { atual: 'senha-e2e-123', nova: 'senha-nova-456' }, r.corpo.token);
    expect(troca.corpo.token).toBeTruthy();
    expect((await eu(r.corpo.token)).status).toBe(401);
    expect((await eu(troca.corpo.token)).status).toBe(200);

    expect((await amb.req('POST', `/usuarios/${p.id}/sessoes/encerrar`, {}, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/usuarios/${p.id}/sessoes/encerrar`, {}, helena)).status).toBe(200);
    expect((await eu(troca.corpo.token)).status).toBe(401);
  });

  it('política de senha e de 2FA do escritório', async () => {
    expect((await amb.req('PUT', '/seguranca/politica', { senhaMinima: 12 }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/seguranca/politica', { senhaMinima: 4 }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/seguranca/politica', { senhaMinima: 12, senhaVariada: true, senhaValidadeDias: 90, exigir2fa: true, inatividadeMinutos: 15 }, helena)).status).toBe(200);
    const nova = (senha: string) => amb.req('POST', '/usuarios', { nome: 'Política E2E', email: `politica.${senha.length}.${senha[0]}@demo.sciadv.test`, papel: 'estagiario', senha }, helena);
    expect((await nova('curta12')).corpo.message).toMatch(/12 caracteres/);
    expect((await nova('somenteletrasaqui')).corpo.message).toMatch(/letras e números/);
    expect((await nova('letras1e2numeros')).status).toBe(201);
    const eu = (await amb.req('GET', '/auth/eu', undefined, luisa)).corpo;
    expect(eu).toMatchObject({ precisa2fa: true, senhaVencida: false, inatividadeMinutos: 15 });
    expect((await amb.req('GET', '/seguranca/politica', undefined, luisa)).corpo).toMatchObject({ senha_minima: 12, exigir_2fa: true });
    expect((await amb.req('PUT', '/seguranca/politica', { senhaMinima: 8 }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, luisa)).corpo).toMatchObject({ precisa2fa: false, inatividadeMinutos: null });
  });

  it('perfis de permissão: o sócio libera e restringe por papel, e a auditoria registra', async () => {
    const estagiario = (await criarPessoa('estagio.permissoes.e2e@demo.sciadv.test', 'estagiario')).token;
    const padrao = (await amb.req('GET', '/seguranca/permissoes', undefined, luisa)).corpo as { papel: string; permissao: string; permitido: boolean }[];
    expect(padrao.find((x) => x.papel === 'associado' && x.permissao === 'financeiro')?.permitido).toBe(false);
    expect(padrao.find((x) => x.papel === 'coordenador' && x.permissao === 'financeiro')?.permitido).toBe(true);
    expect((await amb.req('GET', '/financeiro/resumo', undefined, luisa)).status).toBe(403);
    expect((await amb.req('GET', '/auditoria', undefined, luisa)).status).toBe(403);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).corpo.permissoes).toEqual(expect.arrayContaining(['financeiro', 'auditoria']));

    const marcadas = padrao.filter((x) => x.permitido).map((x) => `${x.papel}:${x.permissao}`);
    const liberar = [...marcadas, 'associado:financeiro'].filter((x) => x !== 'associado:dar_baixa');
    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: liberar }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: ['socio_admin:financeiro'] }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: liberar }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/financeiro/resumo', undefined, luisa)).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, luisa)).corpo.permissoes).toContain('financeiro');
    const prazo = await amb.req('POST', '/prazos', {
      processoId: DEMO.procHorizonte, descricao: 'Prazo permissão E2E', quantidade: 15, unidade: 'dias_uteis', dataPublicacao: '2026-11-20', responsavelId: DEMO.luisa,
    }, helena);
    const baixa = await amb.req('POST', `/prazos/${prazo.corpo.id}/baixa`, { modo: 'comprovante', arquivoNome: 'p.pdf', arquivoBase64: Buffer.from('%PDF-1.4 e2e').toString('base64') }, luisa);
    expect(baixa.status).toBe(403);
    expect((await amb.req('DELETE', `/processos/${DEMO.procHorizonte}/relacionados/${DEMO.procCumprimento}`, undefined, estagiario)).status).toBe(403);

    expect((await amb.req('PUT', '/seguranca/permissoes', { permitidas: marcadas }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/financeiro/resumo', undefined, luisa)).status).toBe(403);
    const trilha = (await amb.req('GET', '/auditoria?tipo=app.permissoes_papel', undefined, rafael)).corpo;
    expect(trilha.registros.length).toBeGreaterThanOrEqual(2);
    expect(trilha.registros[0]).toMatchObject({ usuario: 'Helena Andrade', tabela: 'app.permissoes_papel' });
    const pag = (await amb.req('GET', '/auditoria?pagina=1', undefined, helena)).corpo;
    expect(pag.registros).toHaveLength(50);
    expect(pag.temMais).toBe(true);
  });
});

describe('relatórios e painel', () => {
  it('painel da gestão: produtividade por pessoa, carteira por área e risco, só com permissão', async () => {
    expect((await amb.req('GET', '/relatorios/painel', undefined, luisa)).status).toBe(403);
    expect((await amb.req('GET', '/relatorios/painel?de=2026-12-01&ate=2026-11-01', undefined, helena)).status).toBe(400);
    const p = (await amb.req('GET', '/relatorios/painel?de=2026-01-01', undefined, rafael)).corpo;
    expect(p.de).toBe('2026-01-01');
    const lu = p.pessoas.find((x: { nome: string }) => x.nome === 'Luísa Martins');
    expect(lu).toMatchObject({ papel: 'associado' });
    expect(typeof lu.cumpridos).toBe('number');
    expect(lu.no_prazo).toBeLessThanOrEqual(lu.cumpridos);
    expect(p.areas.reduce((s: number, a: { ativos: number }) => s + a.ativos, 0)).toBeGreaterThan(0);
    expect(Array.isArray(p.risco)).toBe(true);
  });

  it('êxito por área, vara e juiz lê o resultado pelo lado do cliente', async () => {
    const criar = async (n: number, polo: string, resultado: string) => {
      const r = await amb.req('POST', '/processos', { numeroCnj: cnj(7300 + n), cliente: `Cliente Êxito ${n}`, poloCliente: polo, area: 'tributario' }, helena);
      expect(r.status).toBe(201);
      expect((await amb.req('PATCH', `/processos/${r.corpo.id}`, { orgaoJulgador: '9ª Vara Federal E2E', juiz: 'Juíza Exemplo E2E' }, helena)).status).toBe(200);
      expect((await amb.req('POST', `/processos/${r.corpo.id}/encerrar`, { resultado, encerradoEm: '2026-11-20' }, helena)).status).toBe(200);
      return r.corpo.id as string;
    };
    await criar(1, 'ativo', 'procedente');
    await criar(2, 'passivo', 'improcedente');
    await criar(3, 'ativo', 'improcedente');
    await criar(4, 'ativo', 'acordo');
    expect((await amb.req('GET', '/relatorios/exito', undefined, luisa)).status).toBe(403);
    const e = (await amb.req('GET', '/relatorios/exito?de=2026-11-01', undefined, helena)).corpo;
    expect(e.vara.find((v: { nome: string }) => v.nome === '9ª Vara Federal E2E')).toMatchObject({ favoravel: 2, desfavoravel: 1, acordo: 1, total: 4, taxa: 67 });
    expect(e.juiz.find((v: { nome: string }) => v.nome === 'Juíza Exemplo E2E')?.favoravel).toBe(2);
    expect(e.area.find((v: { nome: string }) => v.nome === 'tributario')?.total).toBeGreaterThanOrEqual(4);
    expect((await amb.req('GET', '/relatorios/exito?ate=2026-11-01', undefined, helena)).corpo.vara.some((v: { nome: string }) => v.nome === '9ª Vara Federal E2E')).toBe(false);
  });

  it('processos por cliente: lista, filtro, sigilo respeitado e planilha do Excel', async () => {
    const r = await amb.req('POST', '/processos', { numeroCnj: cnj(7310), cliente: 'Cliente Relatório E2E', parteContraria: 'Empresa Contrária E2E', area: 'civel' }, helena);
    const ficha = (await amb.req('GET', `/processos/${r.corpo.id}`, undefined, helena)).corpo;
    const pessoaId = ficha.partes.find((x: { eh_cliente: boolean }) => x.eh_cliente).pessoa_id as string;
    const rel = (await amb.req('GET', `/relatorios/processos?clienteId=${pessoaId}`, undefined, luisa)).corpo;
    expect(rel.cliente.nome).toBe('Cliente Relatório E2E');
    expect(rel.linhas).toHaveLength(1);
    expect(rel.linhas[0]).toMatchObject({ cliente: 'Cliente Relatório E2E', parte_contraria: 'Empresa Contrária E2E', area: 'civel', status: 'ativo' });
    const todos = (await amb.req('GET', '/relatorios/processos?status=em_andamento', undefined, helena)).corpo.linhas as { status: string; cliente: string }[];
    expect(todos.every((l) => l.status !== 'arquivado')).toBe(true);
    expect(todos.length).toBeGreaterThan(1);

    // Sigilo: o processo some do relatório de quem não está na lista.
    await amb.req('POST', `/processos/${r.corpo.id}/sigilo`, { sigiloso: true, acessos: [] }, helena);
    expect((await amb.req('GET', `/relatorios/processos?clienteId=${pessoaId}`, undefined, luisa)).corpo.linhas).toHaveLength(0);
    await amb.req('POST', `/processos/${r.corpo.id}/sigilo`, { sigiloso: false, acessos: [] }, helena);

    const x = await fetch(`${amb.api}/relatorios/processos.xlsx?clienteId=${pessoaId}`, { headers: { authorization: `Bearer ${luisa}` } });
    expect(x.status).toBe(200);
    expect(x.headers.get('content-type')).toMatch(/spreadsheetml/);
    expect(x.headers.get('content-disposition')).toMatch(/processos-cliente-relatorio-e2e-\d{4}-\d{2}-\d{2}\.xlsx/);
    const bin = Buffer.from(await x.arrayBuffer());
    expect(bin.subarray(0, 2).toString()).toBe('PK');
    expect(bin.readUInt32LE(bin.length - 22)).toBe(0x06054b50);
    expect(bin.toString('utf8')).toContain('Empresa Contrária E2E');
    expect(bin.toString('utf8')).toContain('[Content_Types].xml');
  });
});

describe('agenda: séries, salas, disponibilidade e iCal', () => {
  const doMes = async (token: string, de: string, ate: string) =>
    (await amb.req('GET', `/agenda?de=${de}&ate=${ate}`, undefined, token)).corpo.eventos as
      { id: string; titulo: string; data: string; hora_inicio: string; serie_id: string | null; sala: string | null }[];

  it('compromisso semanal vira série; editar e cancelar "este e os seguintes"', async () => {
    const r = await amb.req('POST', '/agenda', {
      tipo: 'reuniao', titulo: 'Reunião semanal E2E', data: '2027-02-01', horaInicio: '09:00', horaFim: '10:00',
      recorrencia: 'semanal', repetirAte: '2027-03-01', participantes: [DEMO.luisa],
    }, helena);
    expect(r.corpo.ocorrencias).toBe(5);
    expect((await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'x', data: '2027-02-01', horaInicio: '09:00', recorrencia: 'semanal', repetirAte: '2027-01-01' }, helena)).status).toBe(400);
    const serie = (await doMes(helena, '2027-02-01', '2027-03-05')).filter((e) => e.titulo === 'Reunião semanal E2E');
    expect(serie.map((e) => e.data)).toEqual(['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22', '2027-03-01']);
    const terceira = serie[2]!;
    const ed = await amb.req('PATCH', `/agenda/${terceira.id}`, {
      tipo: 'reuniao', titulo: 'Reunião semanal E2E (nova hora)', data: '2027-02-16', horaInicio: '14:00', horaFim: '15:00', participantes: [DEMO.luisa], escopo: 'seguintes',
    }, helena);
    expect(ed.corpo.alterados).toBe(3);
    const depois = (await doMes(helena, '2027-02-01', '2027-03-05')).filter((e) => e.titulo.startsWith('Reunião semanal E2E'));
    expect(depois.map((e) => `${e.data} ${e.hora_inicio}`)).toEqual(['2027-02-01 09:00', '2027-02-08 09:00', '2027-02-16 14:00', '2027-02-23 14:00', '2027-03-02 14:00']);
    const c = await amb.req('POST', `/agenda/${depois[3]!.id}/cancelar`, { escopo: 'seguintes' }, helena);
    expect(c.corpo.cancelados).toBe(2);
    expect((await doMes(helena, '2027-02-01', '2027-03-05')).filter((e) => e.titulo.startsWith('Reunião semanal E2E'))).toHaveLength(3);
    // Mensal no dia 31 cai no último dia dos meses curtos.
    const m = await amb.req('POST', '/agenda', { tipo: 'outro', titulo: 'Fechamento mensal E2E', data: '2027-01-31', horaInicio: '17:00', recorrencia: 'mensal', repetirAte: '2027-04-30' }, helena);
    expect(m.corpo.ocorrencias).toBe(4);
    expect((await doMes(helena, '2027-01-01', '2027-04-30')).filter((e) => e.titulo === 'Fechamento mensal E2E').map((e) => e.data))
      .toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  });

  it('sala não pode ser reservada duas vezes no mesmo horário; só a gestão cadastra salas', async () => {
    expect((await amb.req('POST', '/salas', { nome: 'Sala X' }, luisa)).status).toBe(403);
    const sala = await amb.req('POST', '/salas', { nome: 'Sala de reuniões E2E', capacidade: 8 }, helena);
    expect(sala.status).toBe(201);
    expect((await amb.req('POST', '/salas', { nome: 'Sala de reuniões E2E' }, helena)).status).toBe(400);
    const base = { tipo: 'reuniao', data: '2027-05-10', salaId: sala.corpo.id };
    expect((await amb.req('POST', '/agenda', { ...base, titulo: 'Reunião na sala E2E', horaInicio: '10:00', horaFim: '11:00' }, luisa)).status).toBe(201);
    const choque = await amb.req('POST', '/agenda', { ...base, titulo: 'Outra reunião', horaInicio: '10:30', horaFim: '11:30' }, rafael);
    expect(choque.status).toBe(400);
    expect(choque.corpo.message).toMatch(/Sala de reuniões E2E.*10\/05 às 10:00.*Reunião na sala E2E/);
    expect((await amb.req('POST', '/agenda', { ...base, titulo: 'Logo depois', horaInicio: '11:00', horaFim: '12:00' }, rafael)).status).toBe(201);
    // Série com uma ocorrência em choque: nada é criado.
    const serie = await amb.req('POST', '/agenda', { ...base, data: '2027-05-03', titulo: 'Série na sala', horaInicio: '10:15', recorrencia: 'semanal', repetirAte: '2027-05-17' }, rafael);
    expect(serie.status).toBe(400);
    expect((await doMes(rafael, '2027-05-01', '2027-05-31')).some((e) => e.titulo === 'Série na sala')).toBe(false);
    expect((await doMes(rafael, '2027-05-10', '2027-05-10')).find((e) => e.titulo === 'Logo depois')?.sala).toBe('Sala de reuniões E2E');
  });

  it('disponibilidade mostra os horários livres em comum', async () => {
    await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'Ocupa Luísa E2E', data: '2027-06-07', horaInicio: '09:00', horaFim: '12:00', participantes: [DEMO.luisa] }, helena);
    await amb.req('POST', '/agenda', { tipo: 'reuniao', titulo: 'Ocupa Rafael E2E', data: '2027-06-07', horaInicio: '14:00', horaFim: '15:30', participantes: [DEMO.rafael] }, helena);
    const r = (await amb.req('GET', `/agenda/disponibilidade?de=2027-06-07&dias=2&duracao=60&participantes=${DEMO.luisa},${DEMO.rafael}`, undefined, helena)).corpo;
    expect(r.dias[0].livres).toEqual([{ inicio: '08:00', fim: '09:00' }, { inicio: '12:00', fim: '14:00' }, { inicio: '15:30', fim: '19:00' }]);
    expect(r.dias[0].ocupados.map((o: { titulo: string }) => o.titulo)).toEqual(['Ocupa Luísa E2E', 'Ocupa Rafael E2E']);
    expect(r.dias[1].livres).toEqual([{ inicio: '08:00', fim: '19:00' }]);
    const longa = (await amb.req('GET', `/agenda/disponibilidade?de=2027-06-07&duracao=150&participantes=${DEMO.luisa},${DEMO.rafael}`, undefined, helena)).corpo;
    expect(longa.dias[0].livres).toEqual([{ inicio: '15:30', fim: '19:00' }]);
    expect((await amb.req('GET', '/agenda/disponibilidade?de=2027-06-07', undefined, helena)).status).toBe(400);
  });

  it('link iCal pessoal: compromissos e prazos da pessoa, sem sessão, e pode ser desligado', async () => {
    expect((await amb.req('GET', '/agenda/assinatura', undefined, luisa)).corpo.ativa).toBe(false);
    const { token } = (await amb.req('POST', '/agenda/assinatura', {}, luisa)).corpo;
    const ics = await fetch(`${amb.api}/ical/${token}.ics`);
    expect(ics.status).toBe(200);
    expect(ics.headers.get('content-type')).toMatch(/text\/calendar/);
    const texto = await ics.text();
    expect(texto).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(texto).toContain('X-WR-CALNAME:SciAdv · Luísa Martins');
    expect(texto).toContain('SUMMARY:Reunião na sala E2E');
    expect(texto).toContain('LOCATION:Sala Sala de reuniões E2E');
    expect(texto).toMatch(/SUMMARY:Prazo fatal: /);
    expect(texto).not.toContain('Ocupa Rafael E2E');
    expect(texto.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect((await fetch(`${amb.api}/ical/${token.slice(0, -2)}xx`)).status).toBe(404);
    await amb.req('DELETE', '/agenda/assinatura', undefined, luisa);
    expect((await fetch(`${amb.api}/ical/${token}`)).status).toBe(404);
  });
});

describe('timesheet e cronômetro', () => {
  it('cronômetro na tarefa, lançamento manual, totais e quem vê o quê', async () => {
    const t = await amb.req('POST', '/tarefas', { titulo: 'Tarefa cronometrada E2E', responsavelId: DEMO.luisa, processoId: DEMO.procHorizonte }, helena);
    const ini = await amb.req('POST', '/timesheet/iniciar', { tarefaId: t.corpo.id }, luisa);
    expect(ini.status).toBe(200);
    const rodando = (await amb.req('GET', '/timesheet/rodando', undefined, luisa)).corpo;
    expect(rodando).toMatchObject({ tarefa: 'Tarefa cronometrada E2E', processo_id: DEMO.procHorizonte, minutos: null });
    // Ligar outro cronômetro encerra o anterior.
    const outro = await amb.req('POST', '/timesheet/iniciar', { descricao: 'Estudo E2E' }, luisa);
    expect(outro.corpo.parado.id).toBe(ini.corpo.id);
    expect((await amb.req('POST', '/timesheet/parar', {}, luisa)).corpo.minutos).toBe(1);
    expect((await amb.req('POST', '/timesheet/parar', {}, luisa)).status).toBe(400);

    expect((await amb.req('POST', '/timesheet', { data: '2026-11-25', tempo: 'abc' }, luisa)).status).toBe(400);
    const man = await amb.req('POST', '/timesheet', { data: '2026-11-25', tempo: '1:30', processoId: DEMO.procHorizonte, descricao: 'Petição E2E' }, luisa);
    expect(man.status).toBe(201);
    await amb.req('POST', '/timesheet', { data: '2026-11-26', tempo: '2', descricao: 'Interno E2E', faturavel: false }, rafael);

    const minha = (await amb.req('GET', '/timesheet?de=2026-11-01', undefined, luisa)).corpo;
    expect(minha.itens.every((i: { usuario: string }) => i.usuario === 'Luísa Martins')).toBe(true);
    expect(minha.itens.find((i: { descricao: string }) => i.descricao === 'Petição E2E')).toMatchObject({ minutos: 90, cliente: 'Construtora Horizonte Ltda.' });
    expect(minha.porCliente.find((x: { nome: string }) => x.nome === 'Construtora Horizonte Ltda.').minutos).toBeGreaterThanOrEqual(91);

    const gestao = (await amb.req('GET', '/timesheet?de=2026-11-01', undefined, helena)).corpo;
    const rafa = gestao.porPessoa.find((x: { nome: string }) => x.nome === 'Rafael Costa');
    expect(rafa).toMatchObject({ minutos: 120, faturaveis: 0 });
    expect(gestao.total).toBeGreaterThanOrEqual(212);

    expect((await amb.req('PATCH', `/timesheet/${man.corpo.id}`, { tempo: '45min' }, helena)).status).toBe(404);
    expect((await amb.req('PATCH', `/timesheet/${man.corpo.id}`, { tempo: '45min' }, luisa)).status).toBe(200);
    expect((await amb.req('DELETE', `/timesheet/${man.corpo.id}`, undefined, rafael)).status).toBe(404);
    const x = await fetch(`${amb.api}/timesheet/planilha?de=2026-11-01`, { headers: { authorization: `Bearer ${helena}` } });
    expect(x.status).toBe(200);
    expect(Buffer.from(await x.arrayBuffer()).toString('utf8')).toContain('Interno E2E');
    expect((await amb.req('DELETE', `/timesheet/${man.corpo.id}`, undefined, luisa)).status).toBe(200);
  });
});

describe('documentos: modelos, Word e busca no texto', () => {
  /** PDF mínimo e válido com uma linha de texto (Helvetica), com a tabela xref certa. */
  const pdfComTexto = (texto: string) => {
    const conteudo = `BT /F1 12 Tf 72 720 Td (${texto}) Tj ET`;
    const objetos = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ];
    let saida = '%PDF-1.4\n';
    const offsets: number[] = [];
    objetos.forEach((o, i) => { offsets.push(Buffer.byteLength(saida, 'latin1')); saida += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(saida, 'latin1');
    saida += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    saida += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(saida, 'latin1');
  };
  const buscar = async (q: string, token = helena) => (await amb.req('GET', `/documentos/busca?q=${encodeURIComponent(q)}`, undefined, token)).corpo as
    { resultados: { id: string; nome_arquivo: string; trecho: string | null; numero_cnj: string | null }[]; pendentes: number };
  const esperar = async (cond: () => Promise<boolean>) => {
    for (let i = 0; i < 40; i++) { if (await cond()) return true; await new Promise((r) => setTimeout(r, 250)); }
    return false;
  };

  it('modelos padrão, campos, criação, duplicação e padrão protegido', async () => {
    const lista = (await amb.req('GET', '/modelos', undefined, luisa)).corpo as { id: string; nome: string; padrao: boolean }[];
    expect(lista.filter((m) => m.padrao).map((m) => m.nome)).toEqual(expect.arrayContaining([
      'Procuração ad judicia et extra', 'Contrato de prestação de serviços advocatícios', 'Declaração de hipossuficiência', 'Substabelecimento com reserva de poderes']));
    expect((await amb.req('GET', '/modelos/campos', undefined, luisa)).corpo.flatMap((g: { campos: string[][] }) => g.campos.map((c) => c[0]))).toContain('cliente.qualificacao');
    const proc = lista.find((m) => m.nome === 'Procuração ad judicia et extra')!;
    expect((await amb.req('PATCH', `/modelos/${proc.id}`, { nome: 'x', categoria: 'outro', conteudo: 'texto qualquer aqui' }, helena)).status).toBe(404);
    const copia = await amb.req('POST', `/modelos/${proc.id}/duplicar`, {}, luisa);
    expect(copia.status).toBe(201);
    expect((await amb.req('GET', `/modelos/${copia.corpo.id}`, undefined, luisa)).corpo).toMatchObject({ nome: 'Procuração ad judicia et extra (cópia)', padrao: false });
    const novo = await amb.req('POST', '/modelos', { nome: 'Notificação E2E', categoria: 'notificacao', conteudo: 'Prezado {{cliente.nome}}, processo {{processo.numero}}. {{campo.inexistente}}' }, luisa);
    expect(novo.status).toBe(201);
    expect((await amb.req('POST', '/modelos', { nome: 'notificação e2e', categoria: 'outro', conteudo: 'outro texto aqui' }, luisa)).status).toBe(400);
    const g = (await amb.req('POST', `/modelos/${novo.corpo.id}/gerar`, { processoId: DEMO.procHorizonte }, luisa)).corpo;
    expect(g.texto).toMatch(/^Prezado Construtora Horizonte Ltda\., processo \d{7}-\d{2}\.\d{4}/);
    expect(g.desconhecidos).toEqual(['campo.inexistente']);
    expect((await amb.req('DELETE', `/modelos/${proc.id}`, undefined, helena)).status).toBe(404);
    expect((await amb.req('DELETE', `/modelos/${novo.corpo.id}`, undefined, luisa)).status).toBe(200);
  });

  it('procuração e contrato preenchidos pelo cadastro, com o que falta apontado', async () => {
    const lista = (await amb.req('GET', '/modelos', undefined, helena)).corpo as { id: string; nome: string }[];
    const id = (n: string) => lista.find((m) => m.nome === n)!.id;
    const ficha = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo;
    const pessoaId = ficha.partes.find((x: { eh_cliente: boolean; pessoa_id: string | null }) => x.eh_cliente && x.pessoa_id).pessoa_id as string;

    const p = (await amb.req('POST', `/modelos/${id('Procuração ad judicia et extra')}/gerar`, { processoId: DEMO.procHorizonte }, helena)).corpo;
    expect(p.texto).toContain('**Construtora Horizonte Ltda.**, pessoa jurídica de direito privado');
    expect(p.texto).toContain('Helena Andrade, advogado(a), inscrito(a) na OAB/MG nº 123.456');
    expect(p.texto).toMatch(/FINALIDADE ESPECÍFICA:\*\* Processo nº \d{7}-/);

    await amb.req('POST', '/financeiro/contratos', { pessoaId, tipo: 'misto', descricao: 'Defesa na ação de cobrança', valor: '5.000,00', percentualExito: '20' }, helena);
    const c = (await amb.req('POST', `/modelos/${id('Contrato de prestação de serviços advocatícios')}/gerar`, { pessoaId }, helena)).corpo;
    expect(c.texto).toContain('Defesa na ação de cobrança');
    expect(c.texto).toContain('o valor de R$ 5.000,00 (cinco mil reais), acrescido de 20% (20 por cento) sobre o proveito econômico obtido');
    expect(c.faltando).toContain('escritorio.cidade');
    expect(c.texto).toContain('comarca de [preencher: cidade/uf do escritório]');
    expect(c.arquivo).toBe('Contrato de prestação de serviços advocatícios - Construtora Horizonte Ltda.');

    // Salvar gera o Word nos documentos do cliente e do processo, já pesquisável.
    const s = await amb.req('POST', `/modelos/${id('Procuração ad judicia et extra')}/salvar`, { processoId: DEMO.procHorizonte }, helena);
    expect(s.status).toBe(201);
    const arq = await fetch(`${amb.api}/documentos/${s.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } });
    expect(arq.headers.get('content-type')).toMatch(/wordprocessingml/);
    const bin = Buffer.from(await arq.arrayBuffer());
    expect(bin.subarray(0, 2).toString()).toBe('PK');
    expect(bin.toString('utf8')).toContain('Construtora Horizonte Ltda.');
    expect(bin.toString('utf8')).toContain('<w:jc w:val="center"/>');
    expect((await buscar('outorgante horizonte')).resultados.some((r) => r.id === s.corpo.id)).toBe(true);
    const baixar = await fetch(`${amb.api}/modelos/${id('Declaração de hipossuficiência')}/docx?pessoaId=${pessoaId}`, { headers: { authorization: `Bearer ${helena}` } });
    expect(baixar.status).toBe(200);
    expect(baixar.headers.get('content-disposition')).toMatch(/Declara%C3%A7%C3%A3o/);
  });

  it('busca acha o texto de dentro do PDF e do Word, sem acento, e respeita o sigilo', async () => {
    const pdf = pdfComTexto('Contestacao trabalhista sobre horas extras do reclamante Zebedeu');
    const env = await amb.req('POST', '/documentos', {
      processoId: DEMO.procHorizonte, tipo: 'peca', arquivoNome: 'contestacao.pdf', mime: 'application/pdf', arquivoBase64: pdf.toString('base64'),
    }, helena);
    expect(env.status).toBe(201);
    expect(await esperar(async () => (await buscar('zebedeu')).resultados.length > 0)).toBe(true);
    const r = (await buscar('horas  EXTRAS zebed')).resultados[0]!;
    expect(r).toMatchObject({ id: env.corpo.id, nome_arquivo: 'contestacao.pdf' });
    expect(r.trecho).toMatch(/\[\[Zebedeu\]\]/);
    expect((await buscar('zebedeu inexistentepalavra')).resultados).toHaveLength(0);
    expect((await amb.req('GET', '/documentos/busca?q=a', undefined, helena)).status).toBe(400);

    // Sigilo: some da busca de quem não tem acesso ao processo.
    expect((await buscar('zebedeu', luisa)).resultados.length).toBe(1);
    await amb.req('POST', `/processos/${DEMO.procHorizonte}/sigilo`, { sigiloso: true, acessos: [] }, helena);
    expect((await buscar('zebedeu', luisa)).resultados).toHaveLength(0);
    await amb.req('POST', `/processos/${DEMO.procHorizonte}/sigilo`, { sigiloso: false, acessos: [] }, helena);

    // PDF só com imagem fica marcado como sem texto (precisaria de OCR).
    const vazio = pdfComTexto('');
    const env2 = await amb.req('POST', '/documentos', { processoId: DEMO.procHorizonte, tipo: 'outro', arquivoNome: 'digitalizado.pdf', mime: 'application/pdf', arquivoBase64: vazio.toString('base64') }, helena);
    expect(await esperar(async () => (await buscar('digitalizado')).resultados.some((x) => x.id === env2.corpo.id))).toBe(true);
  });
});

describe('clientes e contatos', () => {
  /** CPF válido a partir de 9 dígitos. */
  const cpf = (base: string) => {
    const dv = (s: string, p: number) => { const r = s.split('').reduce((t, d, i) => t + Number(d) * (p - i), 0) % 11; return r < 2 ? 0 : 11 - r; };
    const d1 = dv(base, 10);
    return `${base}${d1}${dv(base + d1, 11)}`;
  };

  it('contatos reutilizáveis: perito e advogado adverso ligados ao processo, parte contrária pelo cadastro', async () => {
    expect((await amb.req('POST', '/contatos', { nome: 'Sem categoria' }, luisa)).status).toBe(400);
    expect((await amb.req('POST', '/contatos', { nome: 'Dr. Adverso E2E', categorias: ['advogado_adverso'], oab: '12345SP' }, luisa)).status).toBe(400);
    const adv = await amb.req('POST', '/contatos', { nome: 'Dr. Adverso E2E', categorias: ['advogado_adverso'], oab: '12345/sp', telefone: '(11) 98888-7777' }, luisa);
    expect(adv.status).toBe(201);
    expect((await amb.req('POST', `/processos/${DEMO.procHorizonte}/contatos`, { pessoaId: adv.corpo.id, papel: 'advogado_adverso' }, luisa)).status).toBe(201);
    const perito = await amb.req('POST', `/processos/${DEMO.procHorizonte}/contatos`, { nome: 'Perita Contábil E2E', papel: 'perito', observacao: 'Laudo em 30 dias' }, luisa);
    expect(perito.status).toBe(201);
    const contraria = await amb.req('POST', '/contatos', { nome: 'Empresa Ré Reutilizável E2E', categorias: ['parte_contraria'], documento: '11.444.777/0001-61' }, luisa);
    expect((await amb.req('POST', `/processos/${DEMO.procCumprimento}/partes`, { polo: 'passivo', contatoId: contraria.corpo.id }, luisa)).status).toBe(201);

    const ficha = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, luisa)).corpo;
    expect(ficha.envolvidos.map((e: { nome: string; papel: string }) => `${e.papel}:${e.nome}`)).toEqual(
      expect.arrayContaining(['advogado_adverso:Dr. Adverso E2E', 'perito:Perita Contábil E2E']));
    expect(ficha.envolvidos.find((e: { nome: string }) => e.nome === 'Dr. Adverso E2E').oab).toBe('12345/SP');

    const lista = (await amb.req('GET', '/contatos?categoria=perito', undefined, luisa)).corpo as { nome: string; processos: number }[];
    expect(lista.find((x) => x.nome === 'Perita Contábil E2E')?.processos).toBe(1);
    const cf = (await amb.req('GET', `/contatos/${contraria.corpo.id}`, undefined, luisa)).corpo;
    expect(cf.processos[0]).toMatchObject({ papel: 'parte (réu)' });
    expect((await amb.req('GET', '/contatos?busca=reutilizavel', undefined, luisa)).corpo.some((x: { id: string }) => x.id === contraria.corpo.id)).toBe(true);
    expect((await amb.req('DELETE', `/processos/${DEMO.procHorizonte}/contatos/${perito.corpo.id}/perito`, undefined, luisa)).status).toBe(200);
  });

  it('conflito de interesses: cliente que já é parte contrária, por nome sem acento/sufixo ou por CPF', async () => {
    const doc = cpf('529982247');
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(7400), cliente: 'Cliente Conflito E2E', parteContraria: 'José da Conceição Comércio LTDA' }, helena);
    expect(p.status).toBe(201);
    const novo = await amb.req('POST', '/clientes', { nome: 'Jose da Conceicao Comercio', documento: doc }, helena);
    const ficha = (await amb.req('GET', `/clientes/${novo.corpo.id}`, undefined, helena)).corpo;
    expect(ficha.conflito.map((x: { processo_id: string }) => x.processo_id)).toContain(p.corpo.id);
    const proc = (await amb.req('GET', `/processos/${p.corpo.id}`, undefined, helena)).corpo;
    expect(proc.conflito).toEqual([{ parte: 'José da Conceição Comércio LTDA', clientes: [{ id: novo.corpo.id, nome: 'Jose da Conceicao Comercio' }] }]);
    const avulso = (await amb.req('GET', `/conflitos?nome=${encodeURIComponent('JOSÉ DA CONCEIÇÃO COMÉRCIO S/A')}`, undefined, helena)).corpo;
    expect(avulso.clientes.map((x: { id: string }) => x.id)).toContain(novo.corpo.id);
    expect(avulso.contrarias.map((x: { processo_id: string }) => x.processo_id)).toContain(p.corpo.id);
    expect((await amb.req('GET', '/conflitos?nome=Ninguem%20Assim%20Existe', undefined, helena)).corpo).toEqual({ clientes: [], contrarias: [] });
  });

  it('aniversariantes do mês aparecem no Meu dia', async () => {
    const hoje = (await amb.req('GET', '/cockpit', undefined, luisa)).corpo.hoje as string;
    const nasc = `1980-${hoje.slice(5, 7)}-${hoje.slice(8, 10)}`;
    await amb.req('POST', '/clientes', { nome: 'Aniversariante E2E', nascimento: nasc, whatsapp: '(31) 99999-0000' }, luisa);
    const a = (await amb.req('GET', '/cockpit', undefined, luisa)).corpo.aniversariantes as { nome: string; idade: number; dia: string }[];
    expect(a.find((x) => x.nome === 'Aniversariante E2E')).toMatchObject({ idade: Number(hoje.slice(0, 4)) - 1980, dia: `${hoje.slice(8, 10)}/${hoje.slice(5, 7)}` });
  });

  it('importar clientes de CSV (Excel em português) e de .xlsx, com prévia e erros por linha', async () => {
    const d1 = cpf('111444777');
    const csv = `Nome;CPF/CNPJ;E-mail;Celular;Data de Nascimento;Cidade;UF;Coluna Estranha\n`
      + `Maria Importada E2E;${d1};maria@exemplo.com;(31) 98765-4321;15/03/1985;Belo Horizonte;mg;x\n`
      + `"Silva; Pedro Importado E2E";;pedro@exemplo;;;;;\n`
      + `Repetida E2E;${d1};;;;;;\n`
      + `;;;;;;;\n`;
    const enviar = (corpo: Record<string, unknown>) => amb.req('POST', '/clientes/importar', corpo, helena);
    const previa = (await enviar({ arquivoNome: 'clientes.csv', arquivoBase64: Buffer.from(csv, 'latin1').toString('base64') })).corpo;
    expect(previa.colunas.map((c: { rotulo: string | null }) => c.rotulo)).toEqual(['Nome', 'CPF/CNPJ', 'E-mail', 'Telefone', 'Nascimento', 'Cidade', 'UF', null]);
    expect(previa).toMatchObject({ total: 3, validas: 1, importados: 0 });
    expect(previa.linhas[1]).toMatchObject({ linha: 3, nome: 'Silva; Pedro Importado E2E', erro: 'E-mail inválido.' });
    expect(previa.linhas[2].erro).toMatch(/repetido/);
    const ok = (await enviar({ arquivoNome: 'clientes.csv', arquivoBase64: Buffer.from(csv, 'latin1').toString('base64'), confirmar: true })).corpo;
    expect(ok.importados).toBe(1);
    const maria = (await amb.req('GET', '/clientes?busca=Maria%20Importada', undefined, helena)).corpo[0];
    expect(maria).toMatchObject({ documento: d1, uf: 'MG', telefone: '31987654321', cidade: 'Belo Horizonte' });
    expect((await enviar({ arquivoNome: 'clientes.csv', arquivoBase64: Buffer.from(csv, 'latin1').toString('base64') })).corpo.linhas[0].erro).toMatch(/Já cadastrado/);

    // .xlsx gerado pelo próprio SciAdv (mesmo formato do Excel), com data como número.
    const { planilha } = await import('../src/relatorios/xlsx.js');
    const xlsx = planilha({ aba: 'Clientes', titulo: 'ignorado', colunas: [{ nome: 'Nome' }, { nome: 'Nascimento' }, { nome: 'Profissão' }],
      linhas: [['Xavier Planilha E2E', { data: '1990-07-04' }, 'Engenheiro']] });
    // A planilha do SciAdv tem título na linha 1: tirando a linha 1, o cabeçalho é a linha 3; aqui testamos o erro amigável.
    expect((await enviar({ arquivoNome: 'c.xlsx', arquivoBase64: xlsx.toString('base64') })).corpo.message).toMatch(/coluna do nome/);
    const xlsx2 = planilha({ aba: 'Clientes', titulo: 'Nome', colunas: [{ nome: 'Xavier Planilha E2E' }], linhas: [] });
    expect((await enviar({ arquivoNome: 'c.xlsx', arquivoBase64: xlsx2.toString('base64') })).corpo).toMatchObject({ total: 1, validas: 1, linhas: [{ nome: 'Xavier Planilha E2E', erro: null }] });
    expect((await enviar({ arquivoNome: 'c.pdf', arquivoBase64: Buffer.from('x').toString('base64') })).corpo.message).toMatch(/xlsx/);
  });

  it('funil: lead vira proposta e, fechado, vira cliente; perdido pede motivo', async () => {
    const r = await amb.req('POST', '/funil', { titulo: 'Revisional de contrato E2E', nome: 'Lead Captado E2E', telefone: '(31) 3333-4444', origem: 'indicacao', valorEstimado: '8.000,00', area: 'civel' }, luisa);
    expect(r.status).toBe(201);
    let f = (await amb.req('GET', '/funil', undefined, luisa)).corpo;
    expect(f.itens.find((x: { id: string }) => x.id === r.corpo.id)).toMatchObject({ etapa: 'lead', pessoa: 'Lead Captado E2E', eh_cliente: false, valor_estimado: '8000.00' });
    expect((await amb.req('GET', '/clientes?busca=Lead%20Captado', undefined, luisa)).corpo).toHaveLength(0);
    await amb.req('PATCH', `/funil/${r.corpo.id}`, { etapa: 'proposta' }, luisa);
    expect((await amb.req('PATCH', `/funil/${r.corpo.id}`, { etapa: 'perdido' }, luisa)).status).toBe(400);
    await amb.req('PATCH', `/funil/${r.corpo.id}`, { etapa: 'fechado' }, luisa);
    expect((await amb.req('GET', '/clientes?busca=Lead%20Captado', undefined, luisa)).corpo).toHaveLength(1);
    const outro = await amb.req('POST', '/funil', { titulo: 'Consulta E2E', nome: 'Lead Perdido E2E', origem: 'site' }, luisa);
    await amb.req('PATCH', `/funil/${outro.corpo.id}`, { etapa: 'perdido', motivoPerda: 'Achou caro' }, luisa);
    f = (await amb.req('GET', '/funil', undefined, luisa)).corpo;
    expect(f.fechados).toBeGreaterThanOrEqual(1);
    expect(f.perdidos).toBeGreaterThanOrEqual(1);
    expect(f.porOrigem.find((x: { origem: string }) => x.origem === 'indicacao')).toMatchObject({ fechados: 1 });
  });
});

describe('processos e prazos: ritos, horas, casos, classificação e IA', () => {
  it('rito do processo muda a contagem: Juizado sem dobro, penal em dias corridos', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(7500), cliente: 'Cliente Juizado E2E', rito: 'juizado_especial' }, helena);
    expect(p.status).toBe(201);
    const calc = (await amb.req('POST', '/prazos/calcular', { processoId: p.corpo.id, quantidade: 10, unidade: 'dias_uteis', emDobro: true, dataPublicacao: '2026-03-02' }, helena)).corpo;
    expect(calc).toMatchObject({ rito: 'juizado_especial', quantidadeEfetiva: 10 });
    expect(calc.avisos[0]).toMatch(/Juizado Especial não há prazo em dobro/);
    expect((await amb.req('PATCH', `/processos/${p.corpo.id}`, { rito: 'penal' }, helena)).status).toBe(200);
    const penal = (await amb.req('POST', '/prazos/calcular', { processoId: p.corpo.id, quantidade: 5, unidade: 'dias_uteis', dataPublicacao: '2026-03-06' }, helena)).corpo;
    expect(penal).toMatchObject({ rito: 'penal', unidade: 'dias_corridos', inicioContagem: '2026-03-09', vencimento: '2026-03-13' });
    expect((await amb.req('PATCH', `/processos/${p.corpo.id}`, { rito: 'eleitoral' }, helena)).status).toBe(400);
    expect((await amb.req('GET', `/processos/${p.corpo.id}`, undefined, helena)).corpo.rito).toBe('penal');
  });

  it('prazo em horas: vencimento com hora, sem marcos e sem recálculo', async () => {
    const semHora = await amb.req('POST', '/prazos', { processoId: DEMO.procHorizonte, descricao: 'x', quantidade: 48, unidade: 'horas', dataPublicacao: '2026-03-02' }, helena);
    expect(semHora.corpo.message).toMatch(/data e a hora/);
    const r = await amb.req('POST', '/prazos', {
      processoId: DEMO.procHorizonte, descricao: 'Manifestação em 48 horas E2E', quantidade: 48, unidade: 'horas', dataHoraIntimacao: '2026-12-02T15:30',
    }, helena);
    expect(r.status).toBe(201);
    expect(r.corpo.vencimento).toBe('2026-12-04');
    const pz = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo.prazos.find((x: { id: string }) => x.id === r.corpo.id);
    expect(pz).toMatchObject({ hora_vencimento: '15:30:00', unidade: 'horas' });
    expect((await amb.req('POST', `/prazos/${r.corpo.id}/recalcular`, {}, helena)).corpo.message).toMatch(/horas/);
    await amb.req('POST', `/prazos/${r.corpo.id}/cancelar`, {}, helena);
  });

  it('caso sem número CNJ: consultivo e administrativo com número interno, sem captura', async () => {
    expect((await amb.req('POST', '/processos', { tipoCaso: 'consultivo', cliente: 'Cliente Consultivo E2E' }, helena)).corpo.message).toMatch(/Descreva o caso/);
    const a = await amb.req('POST', '/processos', { tipoCaso: 'consultivo', assunto: 'Parecer sobre reorganização societária', cliente: 'Cliente Consultivo E2E', area: 'empresarial' }, helena);
    const b = await amb.req('POST', '/processos', { tipoCaso: 'administrativo', classe: 'Processo administrativo no PROCON', cliente: 'Cliente Consultivo E2E' }, helena);
    expect(a.status).toBe(201);
    const fa = (await amb.req('GET', `/processos/${a.corpo.id}`, undefined, helena)).corpo;
    const fb = (await amb.req('GET', `/processos/${b.corpo.id}`, undefined, helena)).corpo;
    expect(fa.numero_cnj).toMatch(/^Caso \d+\/\d{4}$/);
    expect(Number(fb.numero_cnj.match(/^Caso (\d+)/)[1])).toBe(Number(fa.numero_cnj.match(/^Caso (\d+)/)[1]) + 1);
    expect(fa).toMatchObject({ tipo_caso: 'consultivo', tribunal: null });
    // Prazo e busca funcionam como num processo.
    const prazo = await amb.req('POST', '/prazos', { processoId: a.corpo.id, descricao: 'Entregar parecer E2E', quantidade: 10, unidade: 'dias_corridos', dataPublicacao: '2026-03-02' }, helena);
    expect(prazo.status).toBe(201);
    expect((await amb.req('GET', '/processos', undefined, helena)).corpo.some((x: { numero_cnj: string }) => x.numero_cnj === fa.numero_cnj)).toBe(true);
    expect((await amb.req('POST', '/processos', { cliente: 'x' }, helena)).status).toBe(400);
  });

  it('intimações recebem a classificação automática por regras', async () => {
    const { classificarPorRegras } = await import('../src/intimacoes/classificar.js');
    expect(classificarPorRegras('Vistos. JULGO PROCEDENTE o pedido para condenar...')).toBe('sentenca');
    expect(classificarPorRegras('ACÓRDÃO. Vistos, relatados e discutidos estes autos')).toBe('acordao');
    expect(classificarPorRegras('Designo audiência de conciliação para o dia 10/04')).toBe('audiencia');
    expect(classificarPorRegras('Defiro a tutela de urgência requerida')).toBe('decisao');
    expect(classificarPorRegras('Intime-se o autor para, no prazo de 15 dias, manifestar-se sobre a contestação')).toBe('manifestacao');
    expect(classificarPorRegras('Cite-se o réu')).toBe('citacao');
    expect(classificarPorRegras('Conclusos. Cumpra-se.')).toBe('despacho');
    expect(classificarPorRegras('Texto qualquer sem pistas')).toBe('outro');
    let lista: { classificacao: string | null; classificacao_origem: string | null }[] = [];
    for (let i = 0; i < 20; i++) {
      lista = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo;
      if (lista.length && lista.every((x) => x.classificacao)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(lista.length).toBeGreaterThan(0);
    expect(lista.every((x) => x.classificacao && x.classificacao_origem === 'regras')).toBe(true);
  });

  it('assistente de IA: só o sócio cadastra a chave, teste e resumo pela API da Anthropic (falsa)', async () => {
    expect((await amb.req('GET', '/ia/config', undefined, luisa)).corpo).toMatchObject({ ligada: false, configurada: false });
    expect((await amb.req('POST', `/processos/${DEMO.procHorizonte}/resumo-ia`, {}, luisa)).corpo.message).toMatch(/não está ligado/);
    const chave = 'sk-ant-api03-chave-de-teste-e2e-1234567890ABCD';
    expect((await amb.req('PUT', '/ia/config', { chave, ativo: true }, rafael)).status).toBe(400);
    expect((await amb.req('PUT', '/ia/config', { chave: 'abc', ativo: true }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/ia/config', { chave, ativo: true }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/ia/config', undefined, helena)).corpo).toMatchObject({ ligada: true, configurada: true, chaveFinal: 'ABCD' });
    expect((await amb.req('GET', '/ia/config', undefined, luisa)).corpo).toMatchObject({ ligada: true, configurada: false, chaveFinal: null });

    amb.anthropic.length = 0;
    expect((await amb.req('POST', '/ia/testar', {}, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/ia/testar', {}, helena)).status).toBe(200);
    const pedido = amb.anthropic.at(-1)!;
    expect(pedido.chave).toBe(chave);
    expect(pedido.beta).toContain('server-side-fallback-2026-07-01');
    expect(pedido.corpo).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', output_config: { effort: 'low' } });

    const r = await amb.req('POST', `/processos/${DEMO.procHorizonte}/resumo-ia`, {}, luisa);
    expect(r.status).toBe(200);
    expect(r.corpo.resumo).toMatch(/^Resumo de teste: Processo /);
    expect(String(amb.anthropic.at(-1)!.corpo.messages)).not.toContain('Nota interna');
    expect((await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, luisa)).corpo).toMatchObject({ resumo_ia: r.corpo.resumo, ia_ligada: true });

    amb.anthropicModo = 'recusa';
    expect((await amb.req('POST', `/processos/${DEMO.procHorizonte}/resumo-ia`, {}, luisa)).corpo.message).toMatch(/não respondeu/);
    amb.anthropicModo = 'chave_invalida';
    expect((await amb.req('POST', '/ia/testar', {}, helena)).corpo.message).toMatch(/chave da API da Anthropic foi recusada/);
    amb.anthropicModo = 'ok';
    expect((await amb.req('DELETE', '/ia/config', undefined, rafael)).status).toBe(400);
    expect((await amb.req('DELETE', '/ia/config', undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/ia/config', undefined, luisa)).corpo.ligada).toBe(false);
  });
});

describe('infraestrutura: anexos cifrados, exportação e registro de erros', () => {
  it('anexo fica cifrado no disco e volta original pela API', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const conteudo = Buffer.from('Conteudo secreto do anexo E2E 12345');
    const env = await amb.req('POST', '/documentos', { processoId: DEMO.procHorizonte, tipo: 'outro', arquivoNome: 'segredo.txt', mime: 'text/plain', arquivoBase64: conteudo.toString('base64') }, helena);
    expect(env.status).toBe(201);
    const pasta = join(import.meta.dirname, '.arquivos');
    const achar = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? achar(p) : [p];
    });
    const arq = achar(pasta).filter((p) => p.endsWith('segredo.txt')).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]!;
    const bruto = readFileSync(arq);
    expect(bruto.subarray(0, 8).toString()).toBe('SCIAENC1');
    expect(bruto.includes(conteudo)).toBe(false);
    const volta = await fetch(`${amb.api}/documentos/${env.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } });
    expect(Buffer.from(await volta.arrayBuffer()).equals(conteudo)).toBe(true);
  });

  it('exportação completa (só sócio) e dados de um cliente, em zip legível', async () => {
    const { lerZip } = await import('../src/documentos/texto.js');
    expect((await amb.req('GET', '/exportacao', undefined, rafael)).status).toBe(403);
    const r = await fetch(`${amb.api}/exportacao`, { headers: { authorization: `Bearer ${helena}` } });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-disposition')).toMatch(/sciadv-exportacao-\d{4}-\d{2}-\d{2}\.zip/);
    const zip = lerZip(Buffer.from(await r.arrayBuffer()));
    const nomes = [...zip.keys()];
    expect(nomes).toEqual(expect.arrayContaining(['escritorio.json', 'dados/processos.json', 'dados/prazos.json', 'dados/pessoas.json', 'auditoria.json', 'LEIA-ME.txt']));
    expect(nomes.some((n) => n.startsWith('dados/config_'))).toBe(false);
    const processos = JSON.parse(zip.get('dados/processos.json')!.toString('utf8')) as { id: string }[];
    expect(processos.some((p) => p.id === DEMO.procHorizonte)).toBe(true);
    const segredo = nomes.find((n) => n.startsWith('documentos/') && n.endsWith('segredo.txt'))!;
    expect(zip.get(segredo)!.toString()).toBe('Conteudo secreto do anexo E2E 12345');
    const aud = (await amb.req('GET', '/auditoria?tipo=acesso', undefined, helena)).corpo.registros as { detalhe: { acao: string } }[];
    expect(aud.some((a) => a.detalhe.acao === 'exportacao_completa')).toBe(true);

    const ficha = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo;
    const pessoaId = ficha.partes.find((x: { eh_cliente: boolean; pessoa_id: string | null }) => x.eh_cliente && x.pessoa_id).pessoa_id;
    expect((await amb.req('GET', `/clientes/${pessoaId}/exportacao`, undefined, luisa)).status).toBe(403);
    const rc = await fetch(`${amb.api}/clientes/${pessoaId}/exportacao`, { headers: { authorization: `Bearer ${rafael}` } });
    expect(rc.status).toBe(200);
    const zc = lerZip(Buffer.from(await rc.arrayBuffer()));
    const d = JSON.parse(zc.get('dados.json')!.toString('utf8'));
    expect(d.pessoa.nome).toBe('Construtora Horizonte Ltda.');
    expect(d.processos.length).toBeGreaterThan(0);
    expect([...zc.keys()].some((n) => n.endsWith('segredo.txt'))).toBe(true);
  });

  it('erro da interface vai para o registro da API; tela Sobre tem as versões', async () => {
    expect((await amb.req('POST', '/diagnostico/erro', { mensagem: 'Erro de teste E2E', url: '/processos', digest: 'abc' })).status).toBe(204);
    await new Promise((r) => setTimeout(r, 200));
    expect(amb.registros()).toContain('Erro de teste E2E | tela: /processos | ref: abc');
    const s = (await amb.req('GET', '/diagnostico', undefined, luisa)).corpo;
    expect(s.node).toMatch(/^v\d+/);
    expect(s.documentos).toBeGreaterThanOrEqual(1);
    expect((await amb.req('GET', '/diagnostico')).status).toBe(401);

    // Painel de erros para o suporte (backlog 116): agrupado pela mensagem, só o sócio vê.
    await amb.req('POST', '/diagnostico/erro', { mensagem: 'Erro de teste E2E', url: '/agenda', digest: 'def' });
    await new Promise((r) => setTimeout(r, 300));
    expect((await amb.req('GET', '/diagnostico/erros', undefined, luisa)).status).toBe(403);
    const erros = (await amb.req('GET', '/diagnostico/erros', undefined, helena)).corpo as { mensagem: string; vezes: number; tela: string }[];
    expect(erros.find((e) => e.mensagem === 'Erro de teste E2E')).toMatchObject({ vezes: 2, tela: '/agenda' });
    expect((await amb.req('DELETE', '/diagnostico/erros', undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/diagnostico/erros', undefined, helena)).corpo).toEqual([]);
  });
});

describe('qualidade e uso', () => {
  it('tour de primeiro uso fica marcado por pessoa e pode ser refeito', async () => {
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).corpo.tourConcluido).toBe(false);
    expect((await amb.req('POST', '/notificacoes/tour', {}, rafael)).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).corpo.tourConcluido).toBe(true);
    expect((await amb.req('GET', '/auth/eu', undefined, luisa)).corpo.tourConcluido).toBe(false);
    await amb.req('POST', '/notificacoes/tour', { refazer: true }, rafael);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).corpo.tourConcluido).toBe(false);
  });
});

describe('financeiro: divisão de honorários, cobrança e nota fiscal', () => {
  const horizonte = '5c1ad000-0000-4000-8000-00000000c001'; // Construtora Horizonte (CNPJ)
  const correspondente = '5c1ad000-0000-4000-8000-00000000c003';
  let contrato = '';
  let parcelas: { id: string; valor: string; vencimento: string }[] = [];

  type Repasse = { id: string; lancamento_id: string; valor: string; beneficiario: string; tipo: string; pago_em: string | null };
  const repassesDe = async (lancamento: string, situacao = 'todos') =>
    ((await amb.req('GET', `/financeiro/repasses?situacao=${situacao}`, undefined, helena)).corpo.itens as Repasse[])
      .filter((r) => r.lancamento_id === lancamento);
  const lancamento = async (id: string) =>
    ((await amb.req('GET', `/financeiro/lancamentos?pessoaId=${horizonte}&situacao=`, undefined, helena)).corpo as Record<string, unknown>[])
      .find((l) => l.id === id)!;

  it('divisão de honorários: rateio do contrato, repasses na baixa, pagamento e travas do estorno', async () => {
    const c = await amb.req('POST', '/financeiro/contratos', {
      pessoaId: horizonte, tipo: 'fixo', descricao: 'Honorários com divisão', valor: '1500', parcelas: 3, primeiroVencimento: '2027-02-10',
    }, helena);
    expect(c.status).toBe(201);
    contrato = c.corpo.id;
    parcelas = ((await amb.req('GET', `/financeiro/lancamentos?pessoaId=${horizonte}`, undefined, helena)).corpo as { id: string; descricao: string; valor: string; vencimento: string }[])
      .filter((l) => l.descricao.startsWith('Honorários com divisão')).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
    expect(parcelas).toHaveLength(3);

    expect((await amb.req('GET', `/financeiro/contratos/${contrato}/rateio`, undefined, luisa)).status).toBe(403);
    expect((await amb.req('PUT', `/financeiro/contratos/${contrato}/rateio`, {
      participantes: [{ usuarioId: DEMO.rafael, percentual: 60 }, { pessoaId: correspondente, percentual: 41 }],
    }, helena)).status).toBe(400);
    expect((await amb.req('PUT', `/financeiro/contratos/${contrato}/rateio`, {
      participantes: [{ usuarioId: DEMO.rafael, percentual: 30 }, { usuarioId: DEMO.rafael, percentual: 10 }],
    }, helena)).status).toBe(400);
    const salvo = await amb.req('PUT', `/financeiro/contratos/${contrato}/rateio`, {
      participantes: [{ usuarioId: DEMO.rafael, percentual: 30 }, { pessoaId: correspondente, percentual: '20,5' }],
    }, helena);
    expect(salvo.status).toBe(200);
    expect(salvo.corpo).toMatchObject({ participantes: 2, escritorio: 49.5 });
    const rateio = (await amb.req('GET', `/financeiro/contratos/${contrato}/rateio`, undefined, helena)).corpo;
    expect(rateio.map((r: { tipo: string; percentual: string }) => [r.tipo, r.percentual])).toEqual([['escritorio', '30.00'], ['correspondente', '20.50']]);

    // Recebeu 500 da primeira parcela: 150 para o Rafael e 102,50 para o correspondente.
    const p1 = parcelas[0]!.id;
    const baixa = await amb.req('POST', `/financeiro/lancamentos/${p1}/baixa`, { pagoEm: '2026-11-25', formaPagamento: 'pix' }, helena);
    expect(baixa.corpo).toMatchObject({ repasses: 2 });
    const reps = await repassesDe(p1);
    expect(reps.map((r) => r.valor).sort()).toEqual(['102.50', '150.00']);
    const totais = (await amb.req('GET', '/financeiro/repasses', undefined, helena)).corpo.totais as { beneficiario: string; pendente: number }[];
    expect(totais.find((t) => t.beneficiario.startsWith('Rafael'))?.pendente).toBeGreaterThanOrEqual(150);

    const doRafael = reps.find((r) => r.tipo === 'escritorio')!;
    const pago = await amb.req('POST', `/financeiro/repasses/${doRafael.id}/pagar`, { pagoEm: '2026-11-26', formaPagamento: 'transferencia' }, helena);
    expect(pago.status).toBe(200);
    expect((await amb.req('POST', `/financeiro/repasses/${doRafael.id}/pagar`, { pagoEm: '2026-11-26' }, helena)).status).toBe(400);
    const despesas = (await amb.req('GET', '/financeiro/lancamentos?natureza=despesa&situacao=pago', undefined, helena)).corpo as Record<string, unknown>[];
    expect(despesas.find((l) => l.id === pago.corpo.despesaId)).toMatchObject({ categoria: 'repasse', valor: '150.00', eh_repasse: true });
    // A despesa do repasse só se desfaz pelo repasse; o recebimento não estorna com repasse pago.
    expect((await amb.req('POST', `/financeiro/lancamentos/${pago.corpo.despesaId}/estorno`, {}, helena)).status).toBe(400);
    expect((await amb.req('POST', `/financeiro/lancamentos/${p1}/estorno`, {}, helena)).status).toBe(400);
    expect((await amb.req('POST', `/financeiro/repasses/${doRafael.id}/desfazer`, {}, helena)).status).toBe(200);
    expect((await amb.req('POST', `/financeiro/lancamentos/${p1}/estorno`, {}, helena)).status).toBe(200);
    expect(await repassesDe(p1)).toHaveLength(0);
    // Nova baixa gera os repasses de novo.
    await amb.req('POST', `/financeiro/lancamentos/${p1}/baixa`, { pagoEm: '2026-11-27', valorPago: '400' }, helena);
    expect((await repassesDe(p1)).map((r) => r.valor).sort()).toEqual(['120.00', '82.00']);
  });

  it('PIX copia e cola com a chave do escritório, sem integração', async () => {
    expect((await amb.req('PUT', '/financeiro/cobranca/config', { pixChave: 'x' }, rafael)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/cobranca/config', { pixChave: '12.345.678/0001-95' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/cobranca/config', {
      pixChave: '12.345.678/0001-95', pixNome: 'Escritório Demonstração', pixCidade: 'Uberaba',
    }, helena)).status).toBe(200);
    const pix = (await amb.req('GET', `/financeiro/lancamentos/${parcelas[1]!.id}/pix`, undefined, helena)).corpo;
    const codigo: string = pix.copiaECola;
    expect(codigo.startsWith('000201')).toBe(true);
    expect(codigo).toContain('0014br.gov.bcb.pix0114' + '12345678000195');
    expect(codigo).toContain('5406500.00');
    expect(codigo).toContain('5923ESCRITORIO DEMONSTRACAO');
    expect(codigo.slice(-4)).toBe(crc16(codigo.slice(0, -4)));
    expect((await amb.req('GET', `/financeiro/lancamentos/${parcelas[0]!.id}/pix`, undefined, helena)).status).toBe(400); // já recebida
  });

  it('boleto e PIX pelo Asaas: emite, trava edição, dá baixa sozinho ao pagar e gera os repasses', async () => {
    const p2 = parcelas[1]!.id;
    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/cobranca`, { forma: 'boleto' }, helena)).status).toBe(400); // sem Asaas
    expect((await amb.req('PUT', '/financeiro/cobranca/config', { asaasChave: 'chave-errada' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/cobranca/config', {
      asaasChave: amb.asaasChave, ambiente: 'sandbox', pixChave: '12345678000195', pixNome: 'Escritorio Demo', pixCidade: 'Uberaba',
      nfseServicoCodigo: '17.14', nfseServicoNome: 'Advocacia', nfseIss: '5',
    }, helena)).status).toBe(200);
    const cfg = (await amb.req('GET', '/financeiro/cobranca/config', undefined, helena)).corpo;
    expect(cfg).toMatchObject({ asaas: true, asaasFinal: 'mnop', ambiente: 'sandbox', nfseServicoCodigo: '17.14' });
    expect(JSON.stringify(cfg)).not.toContain(amb.asaasChave);
    expect((await amb.req('POST', '/financeiro/cobranca/testar', {}, helena)).status).toBe(200);

    const semCliente = await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'honorarios', descricao: 'Consulta avulsa', valor: 300, vencimento: '2027-01-10' }, helena);
    const r = await amb.req('POST', `/financeiro/lancamentos/${semCliente.corpo.ids[0]}/cobranca`, { forma: 'boleto' }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('Escolha o cliente');

    const cb = await amb.req('POST', `/financeiro/lancamentos/${p2}/cobranca`, { forma: 'boleto_pix' }, helena);
    expect(cb.status).toBe(201);
    expect(cb.corpo).toMatchObject({ forma: 'boleto_pix', status: 'pendente', valor: '500.00' });
    expect(cb.corpo.linha_digitavel).toMatch(/^\d{47}$/);
    expect(cb.corpo.pix_copia_cola).toContain('PIX-ASAAS');
    const remota = [...amb.asaasCobrancas.values()].at(-1)!;
    expect(remota).toMatchObject({ billingType: 'UNDEFINED', value: 500, dueDate: parcelas[1]!.vencimento, externalReference: p2 });
    expect(amb.asaasClientes.find((c) => c.cpfCnpj === '12345678000195')).toBeTruthy();

    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/cobranca`, { forma: 'pix' }, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/financeiro/lancamentos/${p2}`, { valor: 10 }, helena)).status).toBe(400);
    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/cancelar`, {}, helena)).status).toBe(400);
    expect(await lancamento(p2)).toMatchObject({ cobranca: { status: 'pendente', forma: 'boleto_pix' } });

    // O cliente paga: a consulta ao Asaas dá baixa e gera os repasses.
    Object.assign(remota, { status: 'RECEIVED', clientPaymentDate: '2026-11-29', paymentDate: '2026-11-30', billingType: 'PIX' });
    expect((await amb.req('POST', '/financeiro/cobrancas/atualizar', {}, helena)).corpo).toMatchObject({ pagas: 1 });
    expect(await lancamento(p2)).toMatchObject({ situacao: 'pago', pago_em: '2026-11-29', valor_pago: '500.00', forma_pagamento: 'pix', cobranca: { status: 'paga' } });
    expect((await repassesDe(p2)).map((x) => x.valor).sort()).toEqual(['102.50', '150.00']);

    // Cancelar a cobrança libera o lançamento.
    const p3 = parcelas[2]!.id;
    const cb3 = await amb.req('POST', `/financeiro/lancamentos/${p3}/cobranca`, { forma: 'boleto' }, helena);
    expect((await amb.req('POST', `/financeiro/cobrancas/${cb3.corpo.id}/cancelar`, {}, helena)).status).toBe(200);
    expect([...amb.asaasCobrancas.values()].at(-1)).toMatchObject({ status: 'DELETED' });
    expect((await amb.req('POST', `/financeiro/cobrancas/${cb3.corpo.id}/cancelar`, {}, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/financeiro/lancamentos/${p3}`, { vencimento: '2027-05-10' }, helena)).status).toBe(200);
  });

  it('nota fiscal de serviço: emissão pelo Asaas, número que chega depois, cancelamento e registro manual', async () => {
    const p2 = parcelas[1]!.id;
    const n = await amb.req('POST', `/financeiro/lancamentos/${p2}/nota`, {}, helena);
    expect(n.status).toBe(201);
    expect(n.corpo).toMatchObject({ status: 'processando', numero: null });
    const remota = [...amb.asaasNotas.values()].at(-1)!;
    expect(remota).toMatchObject({ value: 500, municipalServiceCode: '17.14', serviceDescription: 'Advocacia: Honorários com divisão (2/3)', taxes: { iss: 5 } });
    expect(remota.payment).toMatch(/^pay_/);
    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/nota`, {}, helena)).status).toBe(400);

    Object.assign(remota, { status: 'AUTHORIZED', number: '2026000123', pdfUrl: 'https://asaas.teste/nf.pdf', effectiveDate: '2026-11-30' });
    expect((await amb.req('POST', '/financeiro/cobrancas/atualizar', {}, helena)).corpo).toMatchObject({ notas: 1 });
    const notas = (await amb.req('GET', '/financeiro/notas', undefined, helena)).corpo as Record<string, unknown>[];
    const emitida = notas.find((x) => x.id === n.corpo.id)!;
    expect(emitida).toMatchObject({ status: 'emitida', numero: '2026000123', link_pdf: 'https://asaas.teste/nf.pdf', emitida_em: '2026-11-30', cliente: 'Construtora Horizonte Ltda.' });
    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/estorno`, {}, helena)).status).toBe(200);
    expect((await amb.req('POST', `/financeiro/lancamentos/${p2}/cancelar`, {}, helena)).status).toBe(400); // nota emitida
    expect((await amb.req('GET', '/financeiro/notas', undefined, luisa)).status).toBe(403);

    const cancel = await amb.req('POST', `/financeiro/notas/${n.corpo.id}/cancelar`, {}, helena);
    expect(cancel.corpo).toMatchObject({ status: 'processando' });
    remota.status = 'CANCELED';
    await amb.req('POST', '/financeiro/cobrancas/atualizar', {}, helena);
    expect(((await amb.req('GET', '/financeiro/notas', undefined, helena)).corpo as Record<string, unknown>[]).find((x) => x.id === n.corpo.id))
      .toMatchObject({ status: 'cancelada' });

    const manual = await amb.req('POST', `/financeiro/lancamentos/${parcelas[0]!.id}/nota/manual`, { numero: '987', emitidaEm: '2026-11-27', link: 'ftp://x' }, helena);
    expect(manual.status).toBe(400);
    const ok = await amb.req('POST', `/financeiro/lancamentos/${parcelas[0]!.id}/nota/manual`, { numero: '987', emitidaEm: '2026-11-27' }, helena);
    expect(ok.corpo).toMatchObject({ status: 'emitida', numero: '987' });
    expect(await lancamento(parcelas[0]!.id)).toMatchObject({ nota: { numero: '987', status: 'emitida' } });
  });
});

describe('integrações: diários fora do DJEN e agenda do Google/Outlook', () => {
  type Intim = { id: string; orgao: string; tipo_comunicacao: string; status: string; criterio_match: string; numero_cnj: string | null; resumo: string };
  const intimacoes = async () => (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as Intim[];

  it('diário com endereço por data: lê a edição, cria a intimação pela OAB e não repete', async () => {
    expect((await amb.req('POST', '/diarios', { nome: 'Diário Oficial de Teste', urlModelo: `${amb.siteFalso}/doe/{AAAA}-{MM}-{DD}.pdf` }, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/diarios', { nome: 'Sem data', urlModelo: `${amb.siteFalso}/doe/hoje.pdf` }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/diarios', { nome: 'Tribunal errado', tribunalSigla: 'XYZ' }, helena)).status).toBe(400);
    const d = await amb.req('POST', '/diarios', {
      nome: 'Diário Oficial de Teste', tribunalSigla: 'tjmg', urlModelo: `${amb.siteFalso}/doe/{AAAA}-{MM}-{DD}.pdf`,
    }, helena);
    expect(d.status).toBe(201);
    expect((await amb.req('POST', '/diarios', { nome: 'Diário Oficial de Teste' }, helena)).status).toBe(400);

    const numero = cnj(4545);
    const formatado = `${numero.slice(0, 7)}-${numero.slice(7, 9)}.${numero.slice(9, 13)}.${numero.slice(13, 14)}.${numero.slice(14, 16)}.${numero.slice(16)}`;
    amb.arquivos.set('/doe/2026-11-27.pdf', { tipo: 'application/pdf', corpo: pdfDiario([
      ['DIARIO OFICIAL DE TESTE - EDICAO 1234', `Processo ${formatado} - Fica intimada a parte autora para contrarrazoes.`, 'Adv.: Helena Andrade (OAB/MG 123.456)'],
      [`Processo ${cnj(4546)} - Publicacao de outro escritorio, OAB/SP 999.999`],
    ]) });

    const lida = await amb.req('POST', `/diarios/${d.corpo.id}/ler`, { data: '2026-11-27' }, helena);
    expect(lida.corpo).toMatchObject({ status: 'lida', paginas: 2, encontradas: 1, novas: 1 });
    const nova = (await intimacoes()).find((i) => i.orgao === 'Diário Oficial de Teste')!;
    expect(nova).toMatchObject({ tipo_comunicacao: 'Publicação em diário', status: 'pendente', criterio_match: 'oab_uf', numero_cnj: formatado });
    expect(nova.resumo).toContain('contrarrazoes');
    expect(nova.resumo).not.toContain('outro escritorio');

    // Ler de novo não duplica; data sem edição fica registrada; data futura é recusada.
    expect((await amb.req('POST', `/diarios/${d.corpo.id}/ler`, { data: '2026-11-27' }, helena)).corpo).toMatchObject({ novas: 0, encontradas: 1 });
    expect((await amb.req('POST', `/diarios/${d.corpo.id}/ler`, { data: '2026-11-26' }, helena)).corpo).toMatchObject({ status: 'sem_edicao' });
    expect((await amb.req('POST', `/diarios/${d.corpo.id}/ler`, { data: '2099-01-01' }, helena)).status).toBe(400);
    const lista = (await amb.req('GET', '/diarios', undefined, luisa)).corpo as { id: string; edicoes: { data: string; status: string; encontradas: number }[] }[];
    expect(lista.find((x) => x.id === d.corpo.id)!.edicoes.slice(0, 2)).toMatchObject([
      { data: '2026-11-27', status: 'lida', encontradas: 1 }, { data: '2026-11-26', status: 'sem_edicao' },
    ]);
  });

  it('diário sem endereço: a pessoa envia o PDF; arquivo que não é PDF vira erro', async () => {
    const d = await amb.req('POST', '/diarios', { nome: 'Diário do Município de Teste' }, helena);
    expect((await amb.req('POST', `/diarios/${d.corpo.id}/ler`, { data: '2026-11-27' }, helena)).corpo).toMatchObject({ status: 'erro' });
    const pdf = pdfDiario([[`Processo ${cnj(4547)}`, 'Edital: intimado o advogado 123456/MG para regularizar a representacao.']]);
    const r = await amb.req('POST', `/diarios/${d.corpo.id}/enviar`, { data: '2026-11-25', arquivoBase64: pdf.toString('base64') }, helena);
    expect(r.corpo).toMatchObject({ status: 'lida', novas: 1 });
    expect((await intimacoes()).some((i) => i.orgao === 'Diário do Município de Teste' && i.resumo.includes('regularizar'))).toBe(true);
    const ruim = await amb.req('POST', `/diarios/${d.corpo.id}/enviar`, { data: '2026-11-24', arquivoBase64: Buffer.from('<html>oi</html>').toString('base64') }, helena);
    expect(ruim.corpo).toMatchObject({ status: 'erro', mensagem: 'O arquivo não é um PDF.' });
    expect((await amb.req('PATCH', `/diarios/${d.corpo.id}`, { ativo: false }, helena)).status).toBe(200);
    expect((await amb.req('DELETE', `/diarios/${d.corpo.id}`, undefined, rafael)).status).toBe(200);
  });

  it('agenda do Google: lê o iCal, mostra o compromisso só para a dona e ocupa a disponibilidade', async () => {
    const amanha = new Date(Date.now() - 3 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
    const dia = amanha.replace(/-/g, '');
    const calendario = (titulo: string) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
      'BEGIN:VEVENT', 'UID:abc@google.com', `DTSTART;TZID=America/Sao_Paulo:${dia}T140000`, `DTEND;TZID=America/Sao_Paulo:${dia}T150000`,
      `SUMMARY:${titulo}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    amb.arquivos.set('/cal/helena/basic.ics', { tipo: 'text/calendar', corpo: calendario('Dentista') });
    amb.arquivos.set('/cal/pagina.html', { tipo: 'text/html', corpo: '<html>Faça login</html>' });

    expect((await amb.req('POST', '/agendas-externas', { provedor: 'google', url: `${amb.siteFalso}/cal/pagina.html` }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/agendas-externas', { provedor: 'google', url: `${amb.siteFalso}/cal/nao-existe.ics` }, helena)).status).toBe(400);
    const url = `${amb.siteFalso}/cal/helena/basic.ics`;
    const a = await amb.req('POST', '/agendas-externas', { provedor: 'google', url }, helena);
    expect(a.status).toBe(201);
    expect(a.corpo.eventos).toBe(1);
    expect((await amb.req('POST', '/agendas-externas', { provedor: 'google', url }, helena)).status).toBe(400);
    const minhas = (await amb.req('GET', '/agendas-externas', undefined, helena)).corpo;
    expect(minhas).toHaveLength(1);
    expect(JSON.stringify(minhas)).not.toContain('/cal/helena');
    expect((await amb.req('GET', '/agendas-externas', undefined, rafael)).corpo).toHaveLength(0);

    const agenda = (await amb.req('GET', `/agenda?de=${amanha}&ate=${amanha}`, undefined, helena)).corpo;
    expect(agenda.externos).toMatchObject([{ titulo: 'Dentista', hora_inicio: '14:00', hora_fim: '15:00', provedor: 'google', data: amanha }]);
    expect((await amb.req('GET', `/agenda?de=${amanha}&ate=${amanha}`, undefined, rafael)).corpo.externos).toHaveLength(0);

    const disp = (await amb.req('GET', `/agenda/disponibilidade?de=${amanha}&participantes=${DEMO.helena}&inicio=13:00&fim=16:00&duracao=60`, undefined, rafael)).corpo;
    expect(disp.dias[0].ocupados).toContainEqual({ inicio: '14:00', fim: '15:00', titulo: 'Compromisso na agenda externa', quem: 'Helena Andrade' });
    expect(disp.dias[0].livres).toEqual([{ inicio: '13:00', fim: '14:00' }, { inicio: '15:00', fim: '16:00' }]);

    // Mudou na agenda do Google: "Atualizar agora" traz a mudança; a outra pessoa não mexe na agenda dela.
    amb.arquivos.set('/cal/helena/basic.ics', { tipo: 'text/calendar', corpo: calendario('Consulta médica') });
    expect((await amb.req('POST', `/agendas-externas/${a.corpo.id}/sincronizar`, {}, rafael)).status).toBe(404);
    expect((await amb.req('POST', `/agendas-externas/${a.corpo.id}/sincronizar`, {}, helena)).corpo).toMatchObject({ eventos: 1 });
    expect((await amb.req('GET', `/agenda?de=${amanha}&ate=${amanha}`, undefined, helena)).corpo.externos[0].titulo).toBe('Consulta médica');

    amb.arquivos.delete('/cal/helena/basic.ics');
    const falha = await amb.req('POST', `/agendas-externas/${a.corpo.id}/sincronizar`, {}, helena);
    expect(falha.status).toBe(400);
    expect((await amb.req('GET', '/agendas-externas', undefined, helena)).corpo[0].erro).toMatch(/deixou de valer/);

    expect((await amb.req('DELETE', `/agendas-externas/${a.corpo.id}`, undefined, rafael)).status).toBe(404);
    expect((await amb.req('DELETE', `/agendas-externas/${a.corpo.id}`, undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', `/agenda?de=${amanha}&ate=${amanha}`, undefined, helena)).corpo.externos).toHaveLength(0);
  });
});

describe('acesso e plataforma: acesso de fora, login com Google/Microsoft e modo offline', () => {
  const FORA = { 'x-sciadv-externo': '1' };
  const entrarFora = (email: string, senha: string, codigo?: string) => amb.req('POST', '/auth/entrar', { email, senha, codigo }, undefined, FORA);
  const politica = async (acessoExterno: string) => {
    const p = (await amb.req('GET', '/seguranca/politica', undefined, helena)).corpo;
    return amb.req('PUT', '/seguranca/politica', {
      senhaMinima: p.senha_minima, senhaVariada: p.senha_variada, senhaValidadeDias: p.senha_validade_dias, exigir2fa: p.exigir_2fa,
      inatividadeMinutos: p.inatividade_minutos, acessoExterno,
    }, helena);
  };
  const comDoisFatores = { email: 'fora.2fa.e2e@demo.sciadv.test', segredo: '', id: '' };

  it('acesso de fora do escritório: desligado por padrão, só com 2FA ou liberado; vale no login e em cada pedido', async () => {
    expect((await amb.req('GET', '/seguranca/politica', undefined, helena)).corpo.acesso_externo).toBe('bloqueado');
    expect((await amb.req('POST', '/auth/entrar', { email: 'rafael@demo.sciadv.test', senha: 'sciadv123' })).corpo.token).toBeTruthy();
    const fora = await entrarFora('rafael@demo.sciadv.test', 'sciadv123');
    expect(fora.status).toBe(403);
    expect(fora.corpo.message).toMatch(/desligado/);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael, FORA)).status).toBe(401);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).status).toBe(200);

    // Pessoa com verificação em duas etapas, para a regra "só com 2FA".
    const novo = await amb.req('POST', '/usuarios', { nome: 'Pessoa de fora', email: comDoisFatores.email, papel: 'associado', senha: 'senha-e2e-123' }, helena);
    comDoisFatores.id = novo.corpo.id;
    const token = await amb.entrar(comDoisFatores.email, 'senha-e2e-123');
    comDoisFatores.segredo = (await amb.req('POST', '/seguranca/2fa/preparar', {}, token)).corpo.segredo;
    await amb.req('POST', '/seguranca/2fa/confirmar', { codigo: codigoNoPasso(comDoisFatores.segredo, passoAtual()) }, token);

    expect((await amb.req('PUT', '/seguranca/politica', { acessoExterno: 'qualquer' }, helena)).status).toBe(400);
    expect((await politica('com_2fa')).status).toBe(200);
    expect((await entrarFora('rafael@demo.sciadv.test', 'sciadv123')).corpo.message).toMatch(/verificação em duas etapas/);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael, FORA)).status).toBe(401);
    expect((await entrarFora(comDoisFatores.email, 'senha-e2e-123')).corpo).toMatchObject({ precisaCodigo: true, codigo: true, passkey: null });
    expect((await amb.req('GET', '/auth/eu', undefined, token, FORA)).status).toBe(200);

    expect((await politica('liberado')).status).toBe(200);
    expect((await entrarFora('rafael@demo.sciadv.test', 'sciadv123')).corpo.token).toBeTruthy();
    expect((await amb.req('GET', '/auth/eu', undefined, rafael, FORA)).status).toBe(200);
    expect((await politica('bloqueado')).status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael, FORA)).status).toBe(401);
  });

  it('login com Google: configura, confere PKCE, assinatura, nonce e e-mail; só entra quem é do escritório', async () => {
    expect((await amb.req('GET', '/auth/externo/provedores')).corpo).toEqual([]);
    expect((await amb.req('PUT', '/seguranca/login-externo', { googleClientId: 'x.apps.googleusercontent.com', googleSegredo: 's' }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/seguranca/login-externo', { googleClientId: 'errado', googleSegredo: 's' }, helena)).status).toBe(400);
    const clientId = 'sciadv-teste.apps.googleusercontent.com';
    expect((await amb.req('PUT', '/seguranca/login-externo', { googleClientId: clientId, googleSegredo: 'segredo-de-teste' }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/seguranca/login-externo', undefined, helena)).corpo).toMatchObject({ google: true, microsoft: false, googleClientId: clientId });
    expect((await amb.req('GET', '/auth/externo/provedores')).corpo).toEqual([{ escritorio_id: DEMO.escritorio, escritorio: expect.any(String), provedor: 'google' }]);

    const redirectUri = 'http://localhost:3000/entrar/externo/retorno';
    const iniciar = async () => {
      const r = await amb.req('POST', '/auth/externo/inicio', { escritorioId: DEMO.escritorio, provedor: 'google', redirectUri });
      expect(r.corpo.url.startsWith(`${amb.oidc}/google/auth?`)).toBe(true);
      const q = new URL(r.corpo.url).searchParams;
      expect(q.get('code_challenge_method')).toBe('S256');
      expect(q.get('redirect_uri')).toBe(redirectUri);
      return { state: q.get('state')!, nonce: q.get('nonce')!, desafio: q.get('code_challenge')! };
    };
    expect((await amb.req('POST', '/auth/externo/inicio', { escritorioId: DEMO.escritorio, provedor: 'google', redirectUri: 'https://mau.exemplo/x' })).status).toBe(400);

    let p = await iniciar();
    amb.oidcCodigos.set('c1', { desafio: p.desafio, clientId, declaracoes: { email: 'RAFAEL@demo.sciadv.test', email_verified: true, nonce: p.nonce } });
    const ok = await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c1' });
    expect(ok.corpo.token).toBeTruthy();
    expect((await amb.req('GET', '/auth/eu', undefined, ok.corpo.token)).corpo.email).toBe('rafael@demo.sciadv.test');
    expect((await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c1' })).status).toBe(400); // state já usado

    p = await iniciar();
    amb.oidcCodigos.set('c2', { desafio: p.desafio, clientId, declaracoes: { email: 'estranho@gmail.com', email_verified: true, nonce: p.nonce } });
    const estranho = await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c2' });
    expect(estranho.status).toBe(401);
    expect(estranho.corpo.message).toMatch(/não é de nenhuma pessoa ativa/);

    p = await iniciar();
    amb.oidcCodigos.set('c3', { desafio: p.desafio, clientId, declaracoes: { email: 'rafael@demo.sciadv.test', email_verified: false, nonce: p.nonce } });
    expect((await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c3' })).corpo.message).toMatch(/e-mail verificado/);

    p = await iniciar();
    amb.oidcCodigos.set('c4', { desafio: p.desafio, clientId, declaracoes: { email: 'rafael@demo.sciadv.test', email_verified: true, nonce: 'outro' } });
    expect((await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c4' })).corpo.message).toMatch(/não corresponde/);

    p = await iniciar();
    amb.oidcCodigos.set('c5', { desafio: 'desafio-errado', clientId, declaracoes: { email: 'rafael@demo.sciadv.test', email_verified: true, nonce: p.nonce } });
    expect((await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c5' })).status).toBe(400);

    // Quem tem 2FA digita o código depois do Google.
    p = await iniciar();
    amb.oidcCodigos.set('c6', { desafio: p.desafio, clientId, declaracoes: { email: comDoisFatores.email, email_verified: true, nonce: p.nonce } });
    const dois = await amb.req('POST', '/auth/externo/retorno', { state: p.state, code: 'c6' });
    expect(dois.corpo).toMatchObject({ precisaCodigo: true });
    expect((await amb.req('POST', '/auth/externo/codigo', { passe: dois.corpo.passe, codigo: '000000' })).status).toBe(401);
    const fim = await amb.req('POST', '/auth/externo/codigo', { passe: dois.corpo.passe, codigo: codigoNoPasso(comDoisFatores.segredo, passoAtual() + 1) });
    expect(fim.corpo.token).toBeTruthy();
    expect((await amb.req('POST', '/auth/externo/codigo', { passe: 'falso.passe', codigo: '123456' })).status).toBe(401);
  });

  it('login com Microsoft: emissor por tenant e nome de login da conta', async () => {
    const clientId = '11111111-2222-3333-4444-555555555555';
    expect((await amb.req('PUT', '/seguranca/login-externo', {
      googleClientId: 'sciadv-teste.apps.googleusercontent.com', microsoftClientId: clientId, microsoftSegredo: 'segredo-de-teste', microsoftTenant: 'organizations',
    }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/seguranca/login-externo', undefined, helena)).corpo).toMatchObject({ google: true, microsoft: true });
    const r = await amb.req('POST', '/auth/externo/inicio', { escritorioId: DEMO.escritorio, provedor: 'microsoft', redirectUri: 'https://escritorio.exemplo/entrar/externo/retorno' });
    expect(r.corpo.url.startsWith(`${amb.oidc}/ms/organizations/v2.0/auth?`)).toBe(true);
    const q = new URL(r.corpo.url).searchParams;
    amb.oidcCodigos.set('m1', { desafio: q.get('code_challenge')!, clientId, declaracoes: { tid: 'tenant-do-escritorio', preferred_username: 'luisa@demo.sciadv.test', email: 'outro@x.com', nonce: q.get('nonce') } });
    const ok = await amb.req('POST', '/auth/externo/retorno', { state: q.get('state'), code: 'm1' });
    expect((await amb.req('GET', '/auth/eu', undefined, ok.corpo.token)).corpo.email).toBe('luisa@demo.sciadv.test');
    // Desliga o Google: some da tela de entrada.
    await amb.req('PUT', '/seguranca/login-externo', { microsoftClientId: clientId, microsoftTenant: 'organizations' }, helena);
    expect((await amb.req('GET', '/auth/externo/provedores')).corpo.map((x: { provedor: string }) => x.provedor)).toEqual(['microsoft']);
    await amb.req('PUT', '/seguranca/login-externo', {}, helena);
    expect((await amb.req('GET', '/auth/externo/provedores')).corpo).toEqual([]);
  });

  it('modo offline: pacote com o essencial e tarefas anotadas sem servidor chegam uma vez só', async () => {
    const pacote = (await amb.req('GET', '/offline/pacote', undefined, helena)).corpo;
    expect(pacote).toMatchObject({ usuario: 'Helena Andrade', escritorio: expect.any(String), hoje: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    for (const k of ['prazos', 'eventos', 'tarefas', 'clientes']) expect(Array.isArray(pacote[k])).toBe(true);
    expect(pacote.clientes.some((c: { nome: string }) => c.nome === 'Marcos Pereira')).toBe(true);

    const id = '7a1d3c5e-0000-4000-8000-0000000000f1';
    const item = { id, tipo: 'tarefa', titulo: 'Ligar para o cliente sobre a audiência', descricao: 'Anotado no fórum', data: '2026-12-20', criadoEm: '2026-12-02T14:00:00Z' };
    expect((await amb.req('POST', '/offline/sincronizar', { itens: [item] }, helena)).corpo).toEqual({ recebidos: 1, novos: 1 });
    expect((await amb.req('POST', '/offline/sincronizar', { itens: [item] }, helena)).corpo).toEqual({ recebidos: 1, novos: 0 });
    expect((await amb.req('POST', '/offline/sincronizar', { itens: [{ ...item, id: 'nao-e-uuid' }] }, helena)).status).toBe(400);
    const depois = (await amb.req('GET', '/offline/pacote', undefined, helena)).corpo.tarefas as { titulo: string; data: string }[];
    expect(depois).toContainEqual(expect.objectContaining({ titulo: 'Ligar para o cliente sobre a audiência', data: '2026-12-20' }));
  });
});

describe('documentos: inteiro teor em PDF e assinatura eletrônica', () => {
  let numeroMarcos = '';
  const novoDocumento = async (nome: string, dados: Buffer, mime: string) => (await amb.req('POST', '/documentos', {
    processoId: DEMO.procMarcos, tipo: 'contrato', descricao: nome, arquivoNome: nome, mime, arquivoBase64: dados.toString('base64'),
  }, helena)).corpo.id as string;
  const arquivo = async (id: string) => {
    const r = await fetch(`${amb.api}/documentos/${id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } });
    return { status: r.status, dados: Buffer.from(await r.arrayBuffer()) };
  };

  it('inteiro teor: baixa o PDF do link, guarda nos documentos do processo; link com login fica indisponível; PDF enviado à mão', async () => {
    numeroMarcos = ((await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, helena)).corpo.numero_cnj as string).replace(/\D/g, '');
    amb.arquivos.set('/teor/decisao.pdf', { tipo: 'application/pdf', corpo: pdfDiario([['DECISAO INTERLOCUTORIA', 'Defiro a tutela de urgencia requerida pelo autor.', 'Intime-se.']]) });
    amb.arquivos.set('/teor/login.html', { tipo: 'text/html', corpo: '<html><body><form>Acesso restrito: faça login com certificado digital.</form></body></html>' });
    amb.djenItens = [
      { id: 991001, numero_processo: numeroMarcos, data_disponibilizacao: '2026-11-30', texto: 'Decisão. Inteiro teor disponível no link.', link: `${amb.siteFalso}/teor/decisao.pdf` },
      { id: 991002, numero_processo: numeroMarcos, data_disponibilizacao: '2026-11-30', texto: 'Despacho proferido. Ver documento no link.', link: `${amb.siteFalso}/teor/login.html` },
      { id: 991003, numero_processo: numeroMarcos, data_disponibilizacao: '2026-11-30', texto: 'Ato ordinatório sem link para o documento.' },
    ];
    const oab = await amb.req('POST', '/oabs', { numero: '88881', uf: 'MG', nomeAdvogado: 'OAB Inteiro Teor' }, helena);
    expect((await amb.req('POST', `/oabs/${oab.corpo.id}/capturar`, {}, helena)).corpo).toMatchObject({ novas: 3 });
    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string; resumo: string }[];
    const id = (trecho: string) => caixa.find((i) => i.resumo.includes(trecho))!.id;

    const pdf = await amb.req('POST', `/intimacoes/${id('Inteiro teor disponível')}/inteiro-teor`, {}, luisa);
    expect(pdf.corpo).toMatchObject({ status: 'obtido', documentoId: expect.any(String) });
    const detalhe = (await amb.req('GET', `/intimacoes/${id('Inteiro teor disponível')}`, undefined, helena)).corpo;
    expect(detalhe).toMatchObject({ inteiro_teor_status: 'obtido', inteiro_teor_documento_id: pdf.corpo.documentoId, link_teor: `${amb.siteFalso}/teor/decisao.pdf` });
    expect(detalhe.inteiro_teor).toContain('Defiro a tutela');
    const baixado = await arquivo(pdf.corpo.documentoId);
    expect(baixado.status).toBe(200);
    expect(baixado.dados.subarray(0, 5).toString()).toBe('%PDF-');

    const login = await amb.req('POST', `/intimacoes/${id('Despacho proferido')}/inteiro-teor`, {}, helena);
    expect(login.corpo).toMatchObject({ status: 'indisponivel' });
    expect(login.corpo.mensagem).toMatch(/login/);
    expect((await amb.req('POST', `/intimacoes/${id('Ato ordinatório')}/inteiro-teor`, {}, helena)).corpo).toMatchObject({ status: 'indisponivel' });

    const enviado = await amb.req('POST', `/intimacoes/${id('Despacho proferido')}/inteiro-teor/enviar`, {
      arquivoBase64: pdfDiario([['DESPACHO', 'Vista ao autor por 5 dias.']]).toString('base64'),
    }, helena);
    expect(enviado.corpo).toMatchObject({ status: 'obtido' });
    expect((await amb.req('GET', `/intimacoes/${id('Despacho proferido')}`, undefined, helena)).corpo.inteiro_teor).toContain('Vista ao autor');
    expect((await amb.req('POST', `/intimacoes/${id('Despacho proferido')}/inteiro-teor/enviar`, { arquivoBase64: Buffer.from('<html>').toString('base64') }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/intimacoes/00000000-0000-4000-8000-000000000000/inteiro-teor', {}, helena)).status).toBe(404);
  });

  it('assinatura pela ZapSign: configura, envia o PDF, acompanha e traz o contrato assinado', async () => {
    const contrato = await novoDocumento('Contrato de honorários.pdf', pdfDiario([['CONTRATO DE HONORARIOS', 'Partes: Marcos Pereira e Andrade & Lima.']]), 'application/pdf');
    const assinantes = [{ nome: 'Marcos Pereira', email: 'marcos@exemplo.com' }, { nome: 'Helena Andrade', telefone: '(34) 99999-0000' }];
    expect((await amb.req('POST', `/documentos/${contrato}/assinatura`, { signatarios: assinantes }, helena)).corpo.message).toMatch(/Configure a ZapSign/);
    expect((await amb.req('GET', '/assinaturas/config', undefined, luisa)).corpo).toMatchObject({ ligada: false, zapsign: false });
    expect((await amb.req('PUT', '/assinaturas/config', { token: amb.zapsignToken }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/assinaturas/config', { token: 'curto' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/assinaturas/config', { token: amb.zapsignToken, ambiente: 'sandbox' }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/assinaturas/config', undefined, luisa)).corpo).toMatchObject({ ligada: true, zapsign: false });
    expect((await amb.req('GET', '/assinaturas/config', undefined, helena)).corpo).toMatchObject({ zapsign: true, final: '6789', ambiente: 'sandbox' });
    expect((await amb.req('POST', '/assinaturas/testar', {}, helena)).status).toBe(200);

    expect((await amb.req('POST', `/documentos/${contrato}/assinatura`, { signatarios: [{ nome: 'Sem Contato' }] }, helena)).status).toBe(400);
    const envio = await amb.req('POST', `/documentos/${contrato}/assinatura`, { signatarios: assinantes }, luisa);
    expect(envio.status).toBe(201);
    expect(envio.corpo).toMatchObject({ provedor: 'zapsign', status: 'pendente', documento: 'Contrato de honorários.pdf' });
    expect(envio.corpo.signatarios[0]).toMatchObject({ nome: 'Marcos Pereira', email: 'marcos@exemplo.com', status: 'aguardando', link: expect.stringContaining('zapsign') });
    const remoto = [...amb.zapsignDocs.values()].at(-1)!;
    expect(remoto.external_id).toBe(contrato);
    expect(remoto.signers[1]).toMatchObject({ name: 'Helena Andrade', phone_number: '34999990000' });
    expect((await amb.req('POST', `/documentos/${contrato}/assinatura`, { signatarios: assinantes }, helena)).status).toBe(400);

    // Assinaram: a consulta traz o PDF assinado para os documentos do processo.
    amb.arquivos.set('/zap/assinado.pdf', { tipo: 'application/pdf', corpo: pdfDiario([['CONTRATO DE HONORARIOS - ASSINADO']]) });
    Object.assign(remoto, { status: 'signed', signed_file: `${amb.siteFalso}/zap/assinado.pdf` });
    for (const s of remoto.signers) Object.assign(s, { status: 'signed', signed_at: '2026-12-03T12:00:00Z' });
    const pronta = (await amb.req('POST', `/assinaturas/${envio.corpo.id}/atualizar`, {}, helena)).corpo;
    expect(pronta).toMatchObject({ status: 'assinado', documento_assinado_id: expect.any(String) });
    expect(pronta.signatarios.every((s: { status: string }) => s.status === 'assinou')).toBe(true);
    expect((await arquivo(pronta.documento_assinado_id)).dados.toString('latin1')).toContain('ASSINADO');
    expect((await amb.req('POST', `/assinaturas/${envio.corpo.id}/cancelar`, {}, helena)).status).toBe(400);

    // Word não vai para assinatura; cancelar um envio pendente; registrar assinatura feita fora.
    const word = await novoDocumento('Contrato.docx', Buffer.from('PK\x03\x04 docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect((await amb.req('POST', `/documentos/${word}/assinatura`, { signatarios: assinantes }, helena)).corpo.message).toMatch(/precisa estar em PDF/);
    const outro = await novoDocumento('Aditivo.pdf', pdfDiario([['ADITIVO']]), 'application/pdf');
    const env2 = await amb.req('POST', `/documentos/${outro}/assinatura`, { signatarios: assinantes }, helena);
    expect((await amb.req('POST', `/assinaturas/${env2.corpo.id}/cancelar`, {}, helena)).corpo).toMatchObject({ status: 'cancelado' });
    expect([...amb.zapsignDocs.values()].at(-1)!.status).toBe('deleted');
    const manual = await amb.req('POST', `/documentos/${word}/assinatura/manual`, { assinadoEm: '2026-12-01', arquivoBase64: pdfDiario([['ASSINADO NO PAPEL']]).toString('base64') }, helena);
    expect(manual.corpo).toMatchObject({ provedor: 'manual', status: 'assinado' });
    const assinadas = (await amb.req('GET', '/assinaturas?status=assinado', undefined, helena)).corpo as { documento_id: string }[];
    expect(assinadas.map((a) => a.documento_id)).toEqual(expect.arrayContaining([contrato, word]));
    expect((await amb.req('GET', `/documentos/${contrato}/assinaturas`, undefined, helena)).corpo).toHaveLength(1);
  });
});

describe('OCR, portal do cliente e celular', () => {
  const marcos = '5c1ad000-0000-4000-8000-00000000c002';
  const fixture = (nome: string) => readFileSync(join(import.meta.dirname, 'fixtures', nome));
  const novoDoc = async (dados: Buffer, nome: string, mime: string, onde: Record<string, string> = { processoId: DEMO.procMarcos }) =>
    (await amb.req('POST', '/documentos', { ...onde, tipo: 'documento_cliente', descricao: nome, arquivoNome: nome, mime, arquivoBase64: dados.toString('base64') }, helena)).corpo.id as string;
  const esperar = async <T>(fn: () => Promise<T | null | undefined | false>, ms = 60_000): Promise<T> => {
    const fim = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > fim) throw new Error('tempo esgotado');
      await new Promise((r) => setTimeout(r, 500));
    }
  };

  it('OCR: imagem e PDF escaneado entram na busca pelo texto reconhecido', async () => {
    const img = await novoDoc(fixture('ocr-teste.png'), 'contrato-foto.png', 'image/png');
    const pdf = await novoDoc(pdfComImagem(fixture('ocr-teste.jpg'), 1400, 420), 'contrato-escaneado.pdf', 'application/pdf');
    const achados = await esperar(async () => {
      const r = (await amb.req('GET', '/documentos/busca?q=clausula exito', undefined, helena)).corpo.resultados as { id: string; texto_status: string }[];
      return [img, pdf].every((id) => r.some((x) => x.id === id && x.texto_status === 'ocr')) ? r : null;
    }, 90_000);
    expect(achados.length).toBeGreaterThanOrEqual(2);
  }, 120_000);

  it('portal do cliente: link com validade, só os processos e documentos marcados, revogação', async () => {
    expect((await amb.req('POST', `/clientes/${DEMO.luisa}/portal`, {}, helena)).status).toBe(404);
    const contraria = (await amb.req('POST', '/contatos', { nome: 'Parte Contrária do Portal', categorias: ['parte_contraria'] }, helena)).corpo.id;
    if (contraria) expect((await amb.req('POST', `/clientes/${contraria}/portal`, {}, helena)).status).toBe(400);
    const g = await amb.req('POST', `/clientes/${marcos}/portal`, { validadeDias: 30 }, luisa);
    expect(g.status).toBe(201);
    expect(g.corpo.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const token = g.corpo.token as string;

    const v = (await amb.req('GET', `/portal/${token}`)).corpo;
    expect(v.cliente).toBe('Marcos Pereira');
    const numero = (await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, helena)).corpo.numero_cnj;
    expect(v.processos.map((p: { numero_cnj: string }) => p.numero_cnj)).toContain(numero);
    expect(JSON.stringify(v)).not.toMatch(/prazo|honor|lancamento|valor_causa/i);

    const doc = await novoDoc(pdfDiario([['SENTENCA PARA O CLIENTE']]), 'sentenca.pdf', 'application/pdf');
    const interno = await novoDoc(pdfDiario([['ESTRATEGIA INTERNA']]), 'estrategia.pdf', 'application/pdf');
    const outroCliente = await novoDoc(pdfDiario([['DE OUTRO CLIENTE']]), 'outro.pdf', 'application/pdf', { processoId: DEMO.procHorizonte });
    expect((await amb.req('PATCH', `/documentos/${doc}/compartilhar`, { compartilhar: true }, helena)).status).toBe(200);
    expect((await amb.req('PATCH', `/documentos/${outroCliente}/compartilhar`, { compartilhar: true }, helena)).status).toBe(200);
    const docs = (await amb.req('GET', `/portal/${token}`)).corpo.documentos as { id: string }[];
    expect(docs.map((d) => d.id)).toEqual([doc]);
    const baixado = await fetch(`${amb.api}/portal/${token}/documentos/${doc}`);
    expect(baixado.status).toBe(200);
    expect(Buffer.from(await baixado.arrayBuffer()).toString('latin1')).toContain('SENTENCA');
    expect((await fetch(`${amb.api}/portal/${token}/documentos/${interno}`)).status).toBe(404);
    expect((await fetch(`${amb.api}/portal/${token}/documentos/${outroCliente}`)).status).toBe(404);

    const links = (await amb.req('GET', `/clientes/${marcos}/portal`, undefined, helena)).corpo;
    expect(links[0]).toMatchObject({ valido: true, acessos: 2 });
    expect(JSON.stringify(links)).not.toContain(token);
    expect((await amb.req('POST', `/portal-acessos/${g.corpo.id}/revogar`, {}, helena)).status).toBe(200);
    expect((await amb.req('GET', `/portal/${token}`)).status).toBe(404);
    expect((await amb.req('GET', '/portal/curto')).status).toBe(404);
  });

  it('celular: inscreve o aparelho, testa, avisa os alertas e apaga a inscrição que morreu', async () => {
    const chave = (await amb.req('GET', '/push/chave', undefined, helena)).corpo.chave as string;
    expect(Buffer.from(chave, 'base64url')).toHaveLength(65);
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const keys = { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };
    expect((await amb.req('POST', '/push/inscrever', { inscricao: { endpoint: 'nada', keys } }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/push/testar', {}, helena)).status).toBe(400);
    const r = await amb.req('POST', '/push/inscrever', { inscricao: { endpoint: `${amb.siteFalso}/push/celular-helena`, keys }, aparelho: 'Android' }, helena);
    expect(r.status).toBe(201);
    expect((await amb.req('GET', '/push/aparelhos', undefined, helena)).corpo).toHaveLength(1);
    expect((await amb.req('GET', '/push/aparelhos', undefined, rafael)).corpo).toHaveLength(0);

    const antes = amb.pushRecebidos.length;
    expect((await amb.req('POST', '/push/testar', {}, helena)).corpo).toEqual({ enviados: 1, removidos: 0 });
    const recebido = amb.pushRecebidos[antes]!;
    expect(recebido.caminho).toBe('/push/celular-helena');
    expect(String(recebido.cabecalhos.authorization)).toMatch(/^vapid t=/);
    expect(recebido.cabecalhos['content-encoding']).toBe('aes128gcm');

    // Intimação nova para a OAB da Helena vira alerta, e o alerta vai para o celular.
    amb.djenItens = [{ id: 993001, numero_processo: cnj(9301), data_disponibilizacao: '2026-12-02', texto: 'Intimação para o celular.' }];
    const oab = await amb.req('POST', '/oabs', { numero: '77331', uf: 'MG', nomeAdvogado: 'Helena celular', usuarioId: DEMO.helena }, helena);
    await amb.req('POST', `/oabs/${oab.corpo.id}/capturar`, {}, helena);
    await esperar(async () => amb.pushRecebidos.length > antes + 1, 20_000);

    await amb.req('POST', '/push/inscrever', { inscricao: { endpoint: `${amb.siteFalso}/push/morto`, keys } }, helena);
    expect((await amb.req('POST', '/push/testar', {}, helena)).corpo).toMatchObject({ removidos: 1 });
    expect((await amb.req('GET', '/push/aparelhos', undefined, helena)).corpo).toHaveLength(1);
    await amb.req('DELETE', '/push/inscrever', { endpoint: `${amb.siteFalso}/push/celular-helena` }, helena);
    expect((await amb.req('GET', '/push/aparelhos', undefined, helena)).corpo).toHaveLength(0);
  });
});

describe('servidor e dados (infraestrutura)', () => {
  const fs = () => import('node:fs');
  const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000) => {
    const fim = Date.now() + ms;
    let v = await fn();
    while (!ok(v) && Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 300));
      v = await fn();
    }
    return v;
  };

  it('saúde do servidor: rotinas registradas, filas, disco e banco; só a gestão vê', async () => {
    const s = await esperarAte(async () => (await amb.req('GET', '/servidor/saude', undefined, helena)).corpo,
      (c) => c.rotinas?.some((r: { nome: string; ok: boolean }) => r.nome === 'prazos' && r.ok));
    expect(s.disco.total).toBeGreaterThan(0);
    expect(s.banco.tamanho).toBeGreaterThan(0);
    expect(s.banco.tipo).toBe(process.env.SCIADV_TESTE_POSTGRES_URL ? 'postgres' : 'embutido');
    expect(Object.keys(s.filas)).toEqual(expect.arrayContaining(['texto', 'ocr', 'push', 'cobrancas']));
    expect(s.rotinas.map((r: { nome: string }) => r.nome)).toEqual(expect.arrayContaining(['prazos', 'captura_djen', 'verificacoes']));
    expect(s.rotinas.find((r: { nome: string }) => r.nome === 'prazos').rotulo).toBe('Alertas de prazo e escalonamento');
    expect(s.compactados.aposAnos).toBe(5);
    expect((await amb.req('GET', '/servidor/saude', undefined, rafael)).status).toBe(200);
    expect((await amb.req('GET', '/servidor/saude', undefined, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: 'x' }, rafael)).status).toBe(403);
  });

  it('limites de tentativas ficam no banco (valem depois de reiniciar a API)', async () => {
    for (let i = 0; i < 5; i++) expect((await amb.req('POST', '/auth/entrar', { email: 'ninguem@infra.test', senha: 'x' })).status).toBe(401);
    const r = await amb.req('POST', '/auth/entrar', { email: 'NINGUEM@infra.test', senha: 'x' });
    expect(r.status).toBe(429);
    expect(r.corpo.message).toMatch(/Tente de novo em 5 minuto/);
    // O portal recusa link inválido e conta a tentativa no mesmo lugar.
    expect((await amb.req('GET', '/portal/curto')).status).toBe(404);
  });

  it('avisos: backup com falha e teste de restauração com falha viram alerta para a sócia; frequência do backup', async () => {
    const { writeFileSync, rmSync, readFileSync } = await fs();
    const { join } = await import('node:path');
    writeFileSync(join(amb.pastaBackups, 'situacao.json'), JSON.stringify({ em: new Date().toISOString(), erro: 'Sem espaço no disco' }));
    writeFileSync(join(amb.pastaBackups, 'teste-restauracao.json'), JSON.stringify({ em: new Date().toISOString(), arquivo: 'sciadv-x.tar.gz', ok: false, erro: 'arquivo danificado' }));
    const v = await amb.req('POST', '/servidor/verificar', {}, helena);
    expect(v.status).toBe(200);
    expect(v.corpo.avisos).toEqual(expect.arrayContaining(['backup_falhou', 'teste_restauracao']));
    const tipos = (await alertasDe(helena)).map((a) => a.tipo);
    expect(tipos).toEqual(expect.arrayContaining(['backup_falhou', 'teste_restauracao']));
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'backup_falhou')).toBe(false);
    // Repetir não duplica o aviso.
    await amb.req('POST', '/servidor/verificar', {}, helena);
    expect((await alertasDe(helena)).filter((a) => a.tipo === 'backup_falhou').length).toBe(1);
    rmSync(join(amb.pastaBackups, 'situacao.json'));

    const saude = (await amb.req('GET', '/servidor/saude', undefined, helena)).corpo;
    expect(saude.backup.teste).toMatchObject({ ok: false, erro: 'arquivo danificado' });
    expect((await amb.req('POST', '/servidor/teste-restauracao', {}, rafael)).status).toBe(202);
    expect(readFileSync(join(amb.pastaBackups, 'pedido-teste-restauracao'), 'utf8')).toMatch(/^\d{4}-/);
    rmSync(join(amb.pastaBackups, 'teste-restauracao.json'));

    expect((await amb.req('PUT', '/backups/agenda', { horas: 6 }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/backups/agenda', { horas: 5 }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/backups/agenda', { horas: 6 }, helena)).corpo).toEqual({ horas: 6 });
    expect((await amb.req('GET', '/backups', undefined, helena)).corpo.intervaloHoras).toBe(6);
  });

  it('cópia externa numa pasta: cifrada com a senha, banco, documentos e chave; senha errada não abre; traz de volta', async () => {
    const { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } = await fs();
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { abrirIndice, decifrarCopia } = await import('../src/backups/formato-copia.js');
    const destino = mkdtempSync(join(tmpdir(), 'sciadv-copia-'));
    const nome = 'sciadv-2026-12-01-030405.tar.gz';
    const conteudo = Buffer.concat([Buffer.from('CONTEUDO-DO-BANCO '), randomBytes(5000)]);
    writeFileSync(join(amb.pastaBackups, nome), conteudo);

    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: destino, senha: 'curta' }, helena)).corpo.message).toMatch(/12 caracteres/);
    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: join(destino, 'nao-existe'), senha: 'senha-da-copia-123' }, helena)).corpo.message).toMatch(/não existe/);
    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: destino, senha: 'senha-da-copia-123' }, helena)).status).toBe(200);
    const c = await esperarAte(async () => (await amb.req('GET', '/servidor/copia-externa', undefined, rafael)).corpo,
      (x) => x.situacao?.ok && x.situacao?.ultimoBanco === nome && !x.situacao?.pendentes);
    expect(c).toMatchObject({ configurada: true, ativo: true, destino: { tipo: 'pasta', pasta: destino } });
    expect(c.situacao.documentosEnviados).toBeGreaterThan(0);
    expect(c.situacao.verificacao).toMatchObject({ ok: true, arquivo: nome });
    expect(JSON.stringify(c)).not.toMatch(/senha-da-copia/);

    // No destino: tudo cifrado; com a senha, volta igual.
    const banco = readFileSync(join(destino, 'banco', `${nome}.cop`));
    expect(banco.includes(Buffer.from('CONTEUDO-DO-BANCO'))).toBe(false);
    const indice = JSON.parse(readFileSync(join(destino, 'sciadv-copia.json'), 'utf8'));
    expect(await abrirIndice(indice, 'senha-errada-qualquer')).toBeNull();
    const chave = (await abrirIndice(indice, 'senha-da-copia-123'))!;
    expect(decifrarCopia(chave, banco).equals(conteudo)).toBe(true);
    expect(decifrarCopia(chave, readFileSync(join(destino, 'chave-anexos.cop'))).length).toBe(32);
    expect(readdirSync(join(destino, 'arquivos'), { recursive: true }).some((n) => String(n).endsWith('.cop'))).toBe(true);

    // Outro computador com a senha errada não consegue usar o mesmo destino.
    expect((await amb.req('PUT', '/servidor/copia-externa', { tipo: 'pasta', pasta: destino, senha: 'outra-senha-errada' }, helena)).corpo.message).toMatch(/senha não confere/);

    // Trazer de volta: o backup vem como "-externo" e a restauração fica agendada.
    rmSync(join(amb.pastaBackups, nome));
    const lista = (await amb.req('POST', '/servidor/copia-externa/listar', { usarSalvo: true }, helena)).corpo;
    expect(lista.copias.map((x: { nome: string }) => x.nome)).toContain(nome);
    expect((await amb.req('POST', '/servidor/copia-externa/trazer', { usarSalvo: true, nome, confirmacao: 'não' }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/servidor/copia-externa/trazer', { usarSalvo: true, nome, confirmacao: 'RESTAURAR' }, rafael)).status).toBe(403);
    expect((await amb.req('POST', '/servidor/copia-externa/trazer', { usarSalvo: true, nome, confirmacao: 'RESTAURAR' }, helena)).status).toBe(202);
    const t = await esperarAte(async () => (await amb.req('GET', '/servidor/copia-externa', undefined, helena)).corpo.trazer, (x) => x?.concluidoEm);
    expect(t).toMatchObject({ ok: true, arquivo: 'sciadv-2026-12-01-030405-externo.tar.gz', chaveImportada: false });
    expect(readFileSync(join(amb.pastaBackups, 'sciadv-2026-12-01-030405-externo.tar.gz')).equals(conteudo)).toBe(true);
    expect(JSON.parse(readFileSync(join(amb.pastaBackups, 'restaurar.json'), 'utf8'))).toMatchObject({ arquivo: 'sciadv-2026-12-01-030405-externo.tar.gz', externo: true });
    const b = (await amb.req('GET', '/backups', undefined, helena)).corpo.backups;
    expect(b.find((x: { nome: string }) => x.nome.endsWith('-externo.tar.gz'))).toMatchObject({ externo: true });
    expect((await amb.req('POST', '/backups/restaurar/cancelar', {}, helena)).status).toBe(200);
    expect(existsSync(join(amb.pastaBackups, 'chave-anexos.importar'))).toBe(false);

    expect((await amb.req('DELETE', '/servidor/copia-externa', undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/servidor/copia-externa', undefined, helena)).corpo.ativo).toBe(false);
  }, 90_000);

  it('cópia externa num S3: assinatura conferida, só as N mais recentes ficam, segredo errado é recusado', async () => {
    const { writeFileSync } = await fs();
    const { join } = await import('node:path');
    const s3 = { tipo: 's3', endpoint: `http://127.0.0.1:${amb.portaS3}`, regiao: 'sa-east-1', bucket: 'sciadv-copias', prefixo: 'escritorio', chaveAcesso: amb.s3Chave };
    expect((await amb.req('PUT', '/servidor/copia-externa', { ...s3, segredo: 'segredo-errado-123', senha: 'senha-da-copia-456' }, helena)).corpo.message).toMatch(/segredo da chave de acesso incorreto/);
    expect((await amb.req('PUT', '/servidor/copia-externa', { ...s3, bucket: 'nao-existe', segredo: amb.s3Segredo, senha: 'senha-da-copia-456' }, helena)).corpo.message).toMatch(/bucket não existe/);
    expect((await amb.req('PUT', '/servidor/copia-externa', { ...s3, endpoint: 'http://exemplo.com', segredo: amb.s3Segredo, senha: 'senha-da-copia-456' }, helena)).corpo.message).toMatch(/https/);
    expect((await amb.req('PUT', '/servidor/copia-externa', { ...s3, segredo: amb.s3Segredo, senha: 'senha-da-copia-456', manter: 3 }, helena)).status).toBe(200);
    for (let i = 1; i <= 4; i++) {
      writeFileSync(join(amb.pastaBackups, `sciadv-2026-12-1${i}-010000.tar.gz`), `banco ${i}`);
      const r = await amb.req('POST', '/servidor/copia-externa/agora', {}, helena);
      expect(r.corpo).toMatchObject({ ok: true, ultimoBanco: `sciadv-2026-12-1${i}-010000.tar.gz` });
    }
    const bancos = [...amb.s3Objetos.keys()].filter((k) => k.startsWith('sciadv-copias/escritorio/banco/')).sort();
    expect(bancos).toEqual([2, 3, 4].map((i) => `sciadv-copias/escritorio/banco/sciadv-2026-12-1${i}-010000.tar.gz.cop`));
    expect(amb.s3Objetos.has('sciadv-copias/escritorio/sciadv-copia.json')).toBe(true);
    // Sem o segredo no formulário, mantém o guardado (e a senha também).
    expect((await amb.req('PUT', '/servidor/copia-externa', { ...s3, manter: 5 }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/servidor/copia-externa', undefined, helena)).corpo).toMatchObject({ manter: 5, destino: { tipo: 's3', temSegredo: true } });
    expect((await amb.req('DELETE', '/servidor/copia-externa', undefined, helena)).status).toBe(200);
  });

  it('anexos no S3: envia, libera a pasta local, abre pelo S3 e, desligado, traz de volta', async () => {
    const { readdirSync, utimesSync, existsSync, statSync } = await fs();
    const { join } = await import('node:path');
    const pasta = join(import.meta.dirname, '.arquivos');
    const listar = () => new Set(readdirSync(pasta, { recursive: true }).map(String).filter((n) => !n.startsWith('.') && statSync(join(pasta, n)).isFile()));
    const antes = listar();
    const conteudo = Buffer.from('%PDF-1.4 anexo que vai para o S3');
    const doc = await amb.req('POST', '/documentos', { processoId: DEMO.procMarcos, tipo: 'outro', arquivoNome: 's3.pdf', mime: 'application/pdf', arquivoBase64: conteudo.toString('base64') }, luisa);
    expect(doc.status).toBe(201);
    const novo = [...listar()].find((n) => !antes.has(n))!;
    expect(novo).toBeTruthy();

    const s3 = { endpoint: `http://127.0.0.1:${amb.portaS3}`, regiao: 'auto', bucket: 'sciadv-anexos', chaveAcesso: amb.s3Chave, segredo: amb.s3Segredo };
    expect((await amb.req('PUT', '/servidor/anexos-nuvem', { ...s3, manterLocalDias: 1 }, rafael)).status).toBe(403);
    expect((await amb.req('PUT', '/servidor/anexos-nuvem', { ...s3, manterLocalDias: 0 }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/servidor/anexos-nuvem', { ...s3, manterLocalDias: 1 }, helena)).status).toBe(200);
    const r = await esperarAte(async () => (await amb.req('POST', '/servidor/anexos-nuvem/agora', {}, helena)).corpo, (x) => x?.ok && x.pendentes === 0);
    expect(r.naNuvem).toBeGreaterThan(0);
    const chaveS3 = `sciadv-anexos/anexos/${novo.split(/[\\/]/).join('/')}`;
    expect(amb.s3Objetos.get(chaveS3)?.subarray(0, 8).toString()).toBe('SCIAENC1');

    // Arquivo "antigo": sai da pasta local e continua abrindo, agora pelo S3.
    const velho = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    utimesSync(join(pasta, novo), velho, velho);
    await amb.req('POST', '/servidor/anexos-nuvem/agora', {}, helena);
    expect(existsSync(join(pasta, novo))).toBe(false);
    const baixado = await fetch(`${amb.api}/documentos/${doc.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${luisa}` } });
    expect(baixado.status).toBe(200);
    expect(Buffer.from(await baixado.arrayBuffer()).equals(conteudo)).toBe(true);
    expect((await amb.req('DELETE', '/servidor/anexos-nuvem', undefined, helena)).corpo.message).toMatch(/só estão no S3/);

    // Desligado: traz de volta para a pasta tudo o que só estava no S3.
    expect((await amb.req('POST', '/servidor/anexos-nuvem/desligar', {}, helena)).status).toBe(200);
    const volta = await esperarAte(async () => (await amb.req('POST', '/servidor/anexos-nuvem/agora', {}, helena)).corpo, (x) => x?.ok && x.soNaNuvem === 0);
    expect(volta.soNaNuvem).toBe(0);
    expect(existsSync(join(pasta, novo))).toBe(true);
    expect((await amb.req('DELETE', '/servidor/anexos-nuvem', undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/servidor/anexos-nuvem', undefined, helena)).corpo.configurada).toBe(false);
  }, 90_000);

  it('dados antigos: compacta os andamentos de processo encerrado há anos; a ficha mostra; reativar desfaz', async () => {
    const numero = cnj(9701);
    amb.datajudProcessos.set(numero, [{
      grau: 'G1', classe: { codigo: 7, nome: 'Procedimento Comum Cível' }, assuntos: [], orgaoJulgador: { codigo: 1, nome: '1ª Vara' },
      movimentos: [
        { codigo: 26, nome: 'Distribuição', dataHora: '2015-03-02T10:00:00.000Z' },
        { codigo: 11010, nome: 'Mero expediente', dataHora: '2016-03-10T14:00:00.000Z' },
        { codigo: 246, nome: 'Arquivamento definitivo', dataHora: '2018-06-01T15:30:00.000Z' },
      ],
    }]);
    const p = await amb.req('POST', '/processos', { numeroCnj: numero, cliente: 'Cliente Antigo' }, helena);
    expect(p.status).toBe(201);
    const ficha = async () => (await amb.req('GET', `/processos/${p.corpo.id}`, undefined, helena)).corpo;
    await esperarAte(ficha, (f) => f.andamentos?.length === 3);
    expect((await amb.req('POST', `/processos/${p.corpo.id}/encerrar`, { resultado: 'procedente', encerradoEm: '2018-06-01' }, helena)).status).toBe(200);

    expect((await amb.req('POST', '/servidor/compactacao/agora', {}, rafael)).status).toBe(403);
    const r = await amb.req('POST', '/servidor/compactacao/agora', {}, helena);
    expect(r.corpo.processos).toBeGreaterThanOrEqual(1);
    const f = await ficha();
    expect(f.andamentos_compactados).toBe(3);
    expect(f.andamentos.map((a: { descricao: string }) => a.descricao)).toEqual(['Arquivamento definitivo', 'Mero expediente', 'Distribuição']);
    expect((await amb.req('GET', '/servidor/saude', undefined, helena)).corpo.compactados.andamentos).toBeGreaterThanOrEqual(3);

    expect((await amb.req('POST', `/processos/${p.corpo.id}/reativar`, {}, helena)).status).toBe(200);
    const depois = await ficha();
    expect(depois.andamentos_compactados).toBeNull();
    expect(depois.andamentos).toHaveLength(3);

    expect((await amb.req('PUT', '/servidor/compactacao', { anos: 'nunca' }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/servidor/compactacao', { anos: 'nunca' }, helena)).corpo).toEqual({ anos: null });
    expect((await amb.req('PUT', '/servidor/compactacao', { anos: 5 }, helena)).corpo).toEqual({ anos: 5 });
  });
});

describe('segurança e LGPD', () => {
  const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 15_000) => {
    const fim = Date.now() + ms;
    let v = await fn();
    while (!ok(v) && Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 300));
      v = await fn();
    }
    return v;
  };
  const FIREFOX = { 'x-sciadv-ua': 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0' };

  it('sessões por aparelho: lista, aviso de aparelho novo e encerrar uma sessão sozinha', async () => {
    const outra = await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123' }, undefined, FIREFOX);
    expect(outra.status).toBe(200);
    const tokenFirefox = outra.corpo.token as string;
    const lista = (await amb.req('GET', '/auth/sessoes', undefined, helena)).corpo;
    const firefox = lista.sessoes.find((s: { navegador: string; sistema: string }) => s.navegador === 'Firefox' && s.sistema === 'Linux');
    expect(firefox).toBeTruthy();
    expect(lista.atual).toBeTruthy();
    expect(lista.sessoes.some((s: { id: string }) => s.id === lista.atual)).toBe(true);
    const aviso = await esperarAte(() => alertasDe(helena), (a) => a.some((x) => x.tipo === 'login_suspeito'));
    expect(aviso.find((x) => x.tipo === 'login_suspeito')).toMatchObject({ titulo: 'Novo acesso à sua conta' });

    expect((await amb.req('GET', '/auth/eu', undefined, tokenFirefox)).status).toBe(200);
    expect((await amb.req('POST', `/auth/sessoes/${firefox.id}/encerrar`, {}, luisa)).status).toBe(400);
    expect((await amb.req('POST', `/auth/sessoes/${lista.atual}/encerrar`, {}, helena)).corpo.message).toMatch(/está usando agora/);
    expect((await amb.req('POST', `/auth/sessoes/${firefox.id}/encerrar`, {}, helena)).status).toBe(200);
    const depois = await amb.req('GET', '/auth/eu', undefined, tokenFirefox);
    expect(depois.status).toBe(401);
    expect(depois.corpo.message).toMatch(/encerrada/);
    expect((await amb.req('GET', '/auth/eu', undefined, helena)).status).toBe(200);
    // A sócia vê as sessões de outra pessoa; a associada não vê as da sócia.
    expect((await amb.req('GET', `/usuarios/${DEMO.luisa}/sessoes`, undefined, helena)).corpo.sessoes.length).toBeGreaterThan(0);
    expect((await amb.req('GET', `/usuarios/${DEMO.helena}/sessoes`, undefined, luisa)).status).toBe(400);
  });

  it('somente leitura e acesso até uma data: consulta sim, mudança não', async () => {
    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { somenteLeitura: true }, rafael)).status).toBe(403);
    expect((await amb.req('PATCH', `/usuarios/${DEMO.helena}`, { somenteLeitura: true }, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { somenteLeitura: true }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/processos', undefined, rafael)).status).toBe(200);
    const r = await amb.req('POST', '/processos', { numeroCnj: cnj(9801), cliente: 'Não Pode' }, rafael);
    expect(r.status).toBe(403);
    expect(r.corpo.message).toMatch(/somente leitura/);
    expect((await amb.req('POST', '/alertas/lidos', {}, rafael)).status).toBeLessThan(300);
    expect((await amb.req('GET', '/auth/eu', undefined, rafael)).corpo).toMatchObject({ somenteLeitura: true });
    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { acessoAte: '2020-01-01' }, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { acessoAte: '2099-12-31' }, helena)).status).toBe(200);
    const equipe = (await amb.req('GET', '/equipe', undefined, helena)).corpo.find((p: { id: string }) => p.id === DEMO.rafael);
    expect(equipe).toMatchObject({ somente_leitura: true, acesso_ate: '2099-12-31' });
    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { somenteLeitura: false, acessoAte: '' }, helena)).status).toBe(200);
    expect((await amb.req('POST', '/processos', { numeroCnj: cnj(9801), cliente: 'Agora Pode' }, rafael)).status).toBe(201);
  });

  it("documentos: quem abriu fica registrado; PDF baixado por quem não é sócio sai com marca d'água", async () => {
    const pdf = pdfDiario([['Peça de teste para a marca d\'água.']]);
    const d = await amb.req('POST', '/documentos', { processoId: DEMO.procMarcos, tipo: 'peca', arquivoNome: 'peca.pdf', mime: 'application/pdf', arquivoBase64: pdf.toString('base64') }, luisa);
    expect(d.status).toBe(201);
    const baixar = (token: string) => fetch(`${amb.api}/documentos/${d.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${token}` } });
    const daLuisa = await baixar(luisa);
    expect(daLuisa.headers.get('x-sciadv-marca-dagua')).toBe('1');
    const marcado = Buffer.from(await daLuisa.arrayBuffer());
    expect(marcado.subarray(0, 5).toString()).toBe('%PDF-');
    expect(marcado.equals(pdf)).toBe(false);
    const daHelena = await baixar(helena);
    expect(daHelena.headers.get('x-sciadv-marca-dagua')).toBeNull();
    expect(Buffer.from(await daHelena.arrayBuffer()).equals(pdf)).toBe(true);

    const acessos = (await amb.req('GET', `/documentos/${d.corpo.id}/acessos`, undefined, helena)).corpo;
    expect(acessos.map((a: { nome: string }) => a.nome)).toEqual(expect.arrayContaining(['Luísa Martins', 'Helena Andrade']));
    expect((await amb.req('GET', `/documentos/${d.corpo.id}/acessos`, undefined, luisa)).status).toBe(403);

    expect((await amb.req('PUT', '/lgpd/guarda', { anos: 10, marcaDagua: false }, helena)).status).toBe(200);
    expect(Buffer.from(await (await baixar(luisa)).arrayBuffer()).equals(pdf)).toBe(true);
    expect((await amb.req('PUT', '/lgpd/guarda', { anos: 10, marcaDagua: true }, helena)).status).toBe(200);
  });

  it('chave de segurança (FIDO2): cadastra, entra com ela, desafio de uso único; endereço por IP não serve', async () => {
    const { createHash: hash, generateKeyPairSync, sign: assinar } = await import('node:crypto');
    const b64 = (b: Buffer) => b.toString('base64url');
    // CBOR mínimo (inteiros, bytes, texto e mapas) para montar a credencial como um autenticador de verdade.
    const cab = (maior: number, n: number) => (n < 24 ? Buffer.from([(maior << 5) | n]) : n < 256 ? Buffer.from([(maior << 5) | 24, n]) : Buffer.from([(maior << 5) | 25, n >> 8, n & 255]));
    const cbor = (v: unknown): Buffer => {
      if (typeof v === 'number') return v >= 0 ? cab(0, v) : cab(1, -1 - v);
      if (Buffer.isBuffer(v)) return Buffer.concat([cab(2, v.length), v]);
      if (typeof v === 'string') return Buffer.concat([cab(3, Buffer.byteLength(v)), Buffer.from(v)]);
      const m = v as Map<unknown, unknown>;
      return Buffer.concat([cab(5, m.size), ...[...m].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
    };
    const origem = 'http://localhost:3000';
    const rpHash = hash('sha256').update('localhost').digest();
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
    const credId = randomBytes(16);
    const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));

    expect((await amb.req('POST', '/auth/passkeys/opcoes', { origem: 'http://192.168.0.10:47800' }, helena)).corpo.message).toMatch(/endereço IP/);
    const op = (await amb.req('POST', '/auth/passkeys/opcoes', { origem }, helena)).corpo;
    expect(op.rp.id).toBe('localhost');
    const authData = Buffer.concat([rpHash, Buffer.from([0x41]), Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, 16]), credId, cose]);
    const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: op.challenge, origin: origem, crossOrigin: false }));
    const att = cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
    const cad = await amb.req('POST', '/auth/passkeys', {
      nome: 'Chave de teste',
      resposta: { id: b64(credId), rawId: b64(credId), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(clientData), attestationObject: b64(att), transports: ['usb'] } },
    }, helena);
    expect(cad.status).toBe(201);
    expect((await amb.req('GET', '/auth/passkeys', undefined, helena)).corpo.map((k: { nome: string }) => k.nome)).toEqual(['Chave de teste']);
    expect((await amb.req('GET', '/auth/eu', undefined, helena)).corpo.passkeys).toBe(1);

    // Login: depois da senha, pede a chave.
    const passo1 = (await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem })).corpo;
    expect(passo1).toMatchObject({ precisaCodigo: true, codigo: false });
    expect(passo1.passkey.allowCredentials[0].id).toBe(b64(credId));
    const assertar = (desafio: string, contador: number) => {
      const ad = Buffer.concat([rpHash, Buffer.from([0x01]), Buffer.from([0, 0, 0, contador])]);
      const cd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: desafio, origin: origem, crossOrigin: false }));
      const sig = assinar('sha256', Buffer.concat([ad, hash('sha256').update(cd).digest()]), privateKey);
      return { id: b64(credId), rawId: b64(credId), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(cd), authenticatorData: b64(ad), signature: b64(sig) } };
    };
    const assercao = assertar(passo1.passkey.challenge, 1);
    const entrou = await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem, assercao });
    expect(entrou.status).toBe(200);
    expect(entrou.corpo.token).toBeTruthy();
    // A mesma assinatura não serve de novo (o desafio é de uso único).
    expect((await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem, assercao })).status).toBe(401);
    // Assinatura com outra chave é recusada.
    const p2 = (await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem })).corpo;
    const falsa = assertar(p2.passkey.challenge, 2);
    falsa.response.signature = b64(assinar('sha256', Buffer.from('outra coisa'), generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey));
    expect((await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem, assercao: falsa })).status).toBe(401);
    // Pelo IP da rede, sem o aplicativo autenticador, não há como confirmar.
    expect((await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123', origem: 'http://192.168.0.10:47800' })).corpo.message).toMatch(/chave de segurança/);

    const id = (await amb.req('GET', '/auth/passkeys', undefined, helena)).corpo[0].id;
    expect((await amb.req('DELETE', `/auth/passkeys/${id}`, undefined, luisa)).status).toBe(400);
    expect((await amb.req('DELETE', `/auth/passkeys/${id}`, undefined, helena)).status).toBe(200);
    expect((await amb.req('POST', '/auth/entrar', { email: 'helena@demo.sciadv.test', senha: 'sciadv123' })).corpo.token).toBeTruthy();
  });

  it('titular: relatório do que guardamos, pedido com prazo de 15 dias e eliminação quando nada obriga a guardar', async () => {
    const c = await amb.req('POST', '/clientes', { nome: 'Titular de Teste', email: 'titular@exemplo.com', telefone: '(31) 99999-0000' }, luisa);
    expect(c.status).toBe(201);
    const pessoa = c.corpo.id as string;
    const doc = await amb.req('POST', '/documentos', { pessoaId: pessoa, tipo: 'documento_pessoal', arquivoNome: 'rg.pdf', mime: 'application/pdf', arquivoBase64: Buffer.from('%PDF-1.4 rg').toString('base64') }, luisa);
    expect(doc.status).toBe(201);
    expect((await amb.req('GET', `/clientes/${pessoa}/titular`, undefined, luisa)).status).toBe(403);
    const rel = (await amb.req('GET', `/clientes/${pessoa}/titular`, undefined, helena)).corpo;
    expect(rel.campos.map((x: { campo: string }) => x.campo)).toEqual(expect.arrayContaining(['nome', 'email', 'telefone']));
    expect(rel).toMatchObject({ podeEliminar: true, guarda: [], quantidades: { documentos: 1 } });

    const pedido = await amb.req('POST', '/lgpd/solicitacoes', { tipo: 'eliminacao', pessoaId: pessoa, recebidaEm: '2026-12-01', canal: 'e-mail' }, rafael);
    expect(pedido.corpo).toMatchObject({ titular: 'Titular de Teste', status: 'aberta', recebida_em: '2026-12-01', prazo: '2026-12-16' });
    expect((await amb.req('GET', '/lgpd/solicitacoes', undefined, luisa)).status).toBe(403);

    expect((await amb.req('POST', `/clientes/${pessoa}/titular/eliminar`, { confirmacao: 'ELIMINAR' }, rafael)).status).toBe(403);
    expect((await amb.req('POST', `/clientes/${pessoa}/titular/eliminar`, {}, helena)).status).toBe(400);
    const el = await amb.req('POST', `/clientes/${pessoa}/titular/eliminar`, { confirmacao: 'ELIMINAR', solicitacaoId: pedido.corpo.id }, helena);
    expect(el.corpo).toMatchObject({ ok: true, documentos: 1, pendencias: [] });
    const depois = (await amb.req('GET', `/clientes/${pessoa}/titular`, undefined, helena)).corpo;
    expect(depois.pessoa).toMatchObject({ eliminada: true });
    expect(depois.campos.map((x: { campo: string }) => x.campo)).toEqual(['nome', 'tipo']);
    expect((await fetch(`${amb.api}/documentos/${doc.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } })).status).toBe(404);
    expect((await amb.req('GET', '/lgpd/solicitacoes', undefined, helena)).corpo.find((s: { id: string }) => s.id === pedido.corpo.id).status).toBe('atendida');

    // Cliente com processo em andamento: precisa guardar, e o relatório diz por quê.
    const marcos = (await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, helena)).corpo.partes.find((p: { eh_cliente: boolean; pessoa_id: string | null }) => p.eh_cliente && p.pessoa_id);
    const comProcesso = (await amb.req('GET', `/clientes/${marcos.pessoa_id}/titular`, undefined, helena)).corpo;
    expect(comProcesso.podeEliminar).toBe(false);
    expect(comProcesso.guarda[0].motivo).toMatch(/em andamento/);
    expect((await amb.req('POST', `/clientes/${marcos.pessoa_id}/titular/eliminar`, { confirmacao: 'ELIMINAR' }, helena)).corpo.message).toMatch(/precisam ser guardados/);
  });

  it('pedidos: resposta registrada e aviso à gestão quando o prazo está perto', async () => {
    const quatorze = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
    const p = await amb.req('POST', '/lgpd/solicitacoes', { tipo: 'acesso', titular: 'Pessoa Sem Cadastro', recebidaEm: quatorze }, helena);
    expect(p.status).toBe(201);
    const aviso = await esperarAte(() => alertasDe(rafael), (a) => a.some((x) => x.tipo === 'lgpd_prazo'));
    expect(aviso.some((x) => x.tipo === 'lgpd_prazo')).toBe(true);
    expect((await amb.req('PATCH', `/lgpd/solicitacoes/${p.corpo.id}`, { status: 'atendida' }, helena)).status).toBe(400);
    expect((await amb.req('PATCH', `/lgpd/solicitacoes/${p.corpo.id}`, { status: 'atendida', resposta: 'Relatório enviado por e-mail.' }, helena)).corpo).toMatchObject({ status: 'atendida' });
  });

  it('guarda: processo encerrado há mais de 10 anos tem os documentos eliminados com confirmação; o ativo não', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(9802), cliente: 'Cliente Antiquíssimo' }, helena);
    expect(p.status).toBe(201);
    const doc = await amb.req('POST', '/documentos', { processoId: p.corpo.id, tipo: 'peca', arquivoNome: 'inicial.pdf', mime: 'application/pdf', arquivoBase64: Buffer.from('%PDF-1.4 inicial').toString('base64') }, helena);
    expect((await amb.req('POST', `/processos/${p.corpo.id}/encerrar`, { resultado: 'procedente', encerradoEm: '2014-03-10' }, helena)).status).toBe(200);
    const g = (await amb.req('GET', '/lgpd/guarda', undefined, helena)).corpo;
    expect(g.anos).toBe(10);
    expect(g.processos.find((x: { id: string }) => x.id === p.corpo.id)).toMatchObject({ guarda_ate: '2024-03-10', documentos: 1 });
    expect((await amb.req('POST', '/lgpd/guarda/eliminar', { processos: [p.corpo.id], confirmacao: 'ELIMINAR' }, rafael)).status).toBe(403);
    expect((await amb.req('POST', '/lgpd/guarda/eliminar', { processos: [DEMO.procMarcos], confirmacao: 'ELIMINAR' }, helena)).corpo.message).toMatch(/prazo de guarda/);
    const r = await amb.req('POST', '/lgpd/guarda/eliminar', { processos: [p.corpo.id], confirmacao: 'ELIMINAR' }, helena);
    expect(r.corpo).toMatchObject({ processos: 1, documentos: 1 });
    expect((await fetch(`${amb.api}/documentos/${doc.corpo.id}/arquivo`, { headers: { authorization: `Bearer ${helena}` } })).status).toBe(404);
    expect((await amb.req('GET', '/lgpd/guarda', undefined, helena)).corpo.processos.some((x: { id: string }) => x.id === p.corpo.id)).toBe(false);
  });

  it('RIPD: montado com o que o escritório usa; só a gestão vê', async () => {
    const r = (await amb.req('GET', '/lgpd/ripd', undefined, helena)).corpo;
    expect(r.escritorio.nome).toBeTruthy();
    expect(r.volumes.processos).toBeGreaterThan(0);
    expect(r.servicos).toMatchObject({ asaas: true, zapsign: true });
    expect((await amb.req('GET', '/lgpd/ripd', undefined, luisa)).status).toBe(403);
  });
});

describe('intimações e prazos (segunda rodada)', () => {
  const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 15_000) => {
    const fim = Date.now() + ms;
    let v = await fn();
    while (!ok(v) && Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 300));
      v = await fn();
    }
    return v;
  };
  const hoje = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  let processo = '';

  it('conferência dupla por tipo de prazo, histórico do prazo e painel com troca de responsável', async () => {
    const p = await amb.req('POST', '/processos', { numeroCnj: cnj(9901), cliente: 'Cliente Conferência' }, helena);
    processo = p.corpo.id;
    expect((await amb.req('PUT', '/prazos/conferencia-dupla', { tipos: ['contestacao'] }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/prazos/conferencia-dupla', { tipos: ['contestacao'] }, helena)).corpo).toEqual({ tipos: ['contestacao'] });
    const tipos = (await amb.req('GET', '/prazos/conferencia-dupla', undefined, luisa)).corpo as { codigo: string; dupla: boolean }[];
    expect(tipos.find((t) => t.codigo === 'contestacao')?.dupla).toBe(true);
    const contestacao = ((await amb.req('GET', '/tipos-prazo', undefined, helena)).corpo as { id: string; codigo: string }[]).find((t) => t.codigo === 'contestacao')!;
    const pr = await amb.req('POST', '/prazos', { processoId: processo, tipoPrazoId: contestacao.id, descricao: 'Contestação com dupla conferência', quantidade: 15, unidade: 'dias_uteis', dataDisponibilizacao: '2027-03-01', responsavelId: DEMO.luisa }, helena);
    expect(pr.status).toBe(201);
    const id = pr.corpo.id as string;
    expect((await amb.req('POST', `/prazos/${id}/conferir`, {}, rafael)).corpo).toMatchObject({ conferencias: 1, faltam: 1 });
    expect((await amb.req('GET', '/prazos?filtro=sem_conferencia', undefined, helena)).corpo.some((x: { id: string }) => x.id === id)).toBe(true);
    expect((await amb.req('POST', `/prazos/${id}/conferir`, {}, rafael)).corpo.message).toMatch(/outra pessoa/);
    expect((await amb.req('POST', `/prazos/${id}/conferir`, {}, luisa)).corpo).toMatchObject({ conferencias: 2, faltam: 0 });
    expect((await amb.req('POST', `/prazos/${id}/conferir`, {}, luisa)).corpo.message).toMatch(/já foi conferido/);
    const lista = (await amb.req('GET', '/prazos?filtro=abertos', undefined, helena)).corpo.find((x: { id: string }) => x.id === id);
    expect(lista).toMatchObject({ conferencias_exigidas: 2, conferido_por: 'Rafael Costa', conferido2_por: 'Luísa Martins' });

    // Painel: a gestão passa o prazo para outra pessoa; o histórico mostra quem mudou.
    const painel = (await amb.req('GET', '/prazos/painel?dias=60', undefined, helena)).corpo;
    expect(painel.pessoas.some((x: { id: string }) => x.id === DEMO.rafael)).toBe(true);
    expect((await amb.req('PATCH', `/prazos/${id}/responsavel`, { responsavelId: DEMO.rafael }, luisa)).status).toBe(403);
    expect((await amb.req('PATCH', `/prazos/${id}/responsavel`, { responsavelId: DEMO.rafael }, helena)).status).toBe(200);
    expect((await alertasDe(rafael)).some((a) => a.titulo === 'Prazo para você: Contestação com dupla conferência')).toBe(true);
    const hist = (await amb.req('GET', `/prazos/${id}/historico`, undefined, luisa)).corpo as { quem: string; mudancas: { campo: string; antes: string; depois: string }[] }[];
    const troca = hist.find((h) => h.mudancas.some((m) => m.campo === 'responsavel_id' && m.antes === 'Luísa Martins'));
    expect(troca).toMatchObject({ quem: 'Helena Andrade' });
    expect(troca!.mudancas.find((m) => m.campo === 'responsavel_id')!.depois).toBe('Rafael Costa');
    expect(hist.at(-1)!.mudancas.some((m) => m.campo === 'data_vencimento')).toBe(true);

    // Portaria de indisponibilidade no dia do vencimento: o prazo é prorrogado sozinho e o histórico registra.
    const venc = lista.data_vencimento as string;
    const ev = await amb.req('POST', '/calendario/eventos', { descricao: 'Portaria 77/2027: PJe fora do ar', efeito: 'indisponibilidade_sistema', dataInicio: venc, abrangencia: 'todos', fonte: 'Portaria de teste' }, helena);
    const rec = ev.corpo.recalculados.find((x: { id: string }) => x.id === id);
    expect(rec).toMatchObject({ antes: venc, mudou: true });
    const aviso = (await alertasDe(rafael)).find((a) => a.tipo === 'prazo_recalculado' && a.titulo.includes('dupla conferência'));
    expect(aviso).toBeTruthy();
    const hist2 = (await amb.req('GET', `/prazos/${id}/historico`, undefined, helena)).corpo as { mudancas: { campo: string; depois: string }[]; justificativa: string | null }[];
    expect(hist2[0]!.mudancas.find((m) => m.campo === 'data_vencimento')?.depois).toBe(rec.depois);
    expect((await amb.req('PUT', '/prazos/conferencia-dupla', { tipos: [] }, helena)).status).toBe(200);
  });

  it('catálogo de feriados: só entra depois de conferido; vale na comarca e recalcula', async () => {
    const cat = (await amb.req('GET', '/calendario/catalogo?uf=MG&municipio=Belo%20Horizonte&ano=2027', undefined, helena)).corpo;
    expect(cat.municipios).toContain('Belo Horizonte');
    const assuncao = cat.itens.find((i: { descricao: string }) => i.descricao === 'Assunção de Nossa Senhora');
    expect(assuncao.datas[0]).toMatchObject({ ano: 2027, data: '2027-08-15', importado: false });
    const carnaval = cat.itens.find((i: { regra: string }) => i.regra === 'carnaval_terca');
    expect(carnaval.datas.map((d: { data: string }) => d.data)).toEqual(['2027-02-09', '2028-02-29']);
    expect((await amb.req('POST', '/calendario/catalogo/importar', { ids: [assuncao.id], anos: [2027] }, helena)).corpo.message).toMatch(/conferiu/);
    expect((await amb.req('POST', '/calendario/catalogo/importar', { ids: [assuncao.id], anos: [2027], conferido: true }, luisa)).status).toBe(403);
    const imp = await amb.req('POST', '/calendario/catalogo/importar', { ids: [assuncao.id, carnaval.id], anos: [2027], conferido: true }, helena);
    expect(imp.corpo.importados).toBe(2);
    expect((await amb.req('POST', '/calendario/catalogo/importar', { ids: [assuncao.id], anos: [2027], conferido: true }, helena)).corpo.importados).toBe(0);
    const depois = (await amb.req('GET', '/calendario/catalogo?uf=MG&municipio=Belo%20Horizonte&ano=2027', undefined, helena)).corpo;
    expect(depois.itens.find((i: { id: number }) => i.id === assuncao.id).datas[0].importado).toBe(true);
    // Vale para processo da comarca de Belo Horizonte (qualquer tribunal) e não para outra comarca.
    const bh = await amb.req('POST', '/processos', { numeroCnj: cnj(9902), cliente: 'Cliente BH', comarca: 'Belo Horizonte' }, helena);
    const base = { quantidade: 1, unidade: 'dias_uteis', dataDisponibilizacao: '2027-08-12' };
    expect((await amb.req('POST', '/prazos/calcular', { ...base, processoId: bh.corpo.id }, helena)).corpo.diasExcluidos.some((d: { data: string }) => d.data === '2027-08-15')).toBe(false); // domingo
    const sim = await amb.req('POST', '/prazos/calcular', { quantidade: 3, unidade: 'dias_uteis', dataDisponibilizacao: '2027-02-03', processoId: bh.corpo.id }, helena);
    expect(sim.corpo.diasExcluidos.some((d: { data: string }) => d.data === '2027-02-09')).toBe(true);
  });

  it('sugestão da IA: prazo e tarefa já preenchidos na intimação', async () => {
    await amb.req('PUT', '/ia/config', { chave: 'sk-ant-api03-chave-de-teste-e2e-1234567890ABCD', ativo: true }, helena);
    const lista = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string }[];
    expect(lista.length).toBeGreaterThan(0);
    const id = lista[0]!.id;
    const sug = await amb.req('POST', `/intimacoes/${id}/sugestao-ia`, {}, helena);
    expect(sug.corpo).toMatchObject({ tipoCodigo: 'contestacao', dias: 15, tarefa: { titulo: 'Elaborar contestação' } });
    const pedido = amb.anthropic.at(-1)!;
    expect(String(pedido.corpo.system)).toMatch(/contestacao: Contestação/);
    const intim = (await amb.req('GET', `/intimacoes/${id}`, undefined, helena)).corpo;
    expect(intim.sugestao.ia).toMatchObject({ tipoCodigo: 'contestacao', quantidade: 15, tipoNome: expect.any(String) });
    expect(intim.sugestao.ia.tipoPrazoId).toBeTruthy();
    // Resposta fora do formato: erro claro, sem quebrar a tela.
    const antes = amb.anthropicSugestao;
    amb.anthropicSugestao = 'Não sei.';
    expect((await amb.req('POST', `/intimacoes/${id}/sugestao-ia`, {}, helena)).corpo.message).toMatch(/formato esperado/);
    amb.anthropicSugestao = antes;
  });

  it('intimações por e-mail: só dos remetentes aceitos, ligadas ao processo pelo número', async () => {
    const numero = (await amb.req('GET', `/processos/${processo}`, undefined, helena)).corpo.numero_cnj as string;
    const email = (de: string, assunto: string, corpo: string, id: string) => [
      `From: Secretaria <${de}>`, 'To: intimacoes@escritorio.test', `Subject: ${assunto}`, 'Date: Thu, 03 Dec 2026 10:00:00 -0300',
      `Message-ID: <${id}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', corpo, ''].join('\r\n');
    amb.imapMensagens = [
      { uid: 3, bruto: email('secretaria@tjmg.jus.br', 'Intimação eletrônica', `Fica Vossa Senhoria intimado(a) no processo ${numero} para manifestação em 5 dias.`, 'a1@tjmg') },
      { uid: 5, bruto: email('promocao@loja.com', 'Oferta', `Compre já! ${numero}`, 'a2@loja') },
    ];
    const cfg = { host: '127.0.0.1', porta: amb.portaImap, tls: false, usuario: 'intimacoes@escritorio.test', remetentes: '@tjmg.jus.br' };
    expect((await amb.req('PUT', '/caixa-intimacoes', { ...cfg, senha: amb.imapSenha, remetentes: '' }, helena)).corpo.message).toMatch(/remetentes/);
    expect((await amb.req('PUT', '/caixa-intimacoes', { ...cfg, senha: amb.imapSenha }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/caixa-intimacoes', { ...cfg, senha: 'errada' }, helena)).status).toBe(200);
    expect((await amb.req('POST', '/caixa-intimacoes/ler', {}, helena)).corpo.message).toMatch(/Não foi possível ler a caixa/);
    expect((await amb.req('PUT', '/caixa-intimacoes', { ...cfg, senha: amb.imapSenha }, helena)).status).toBe(200);
    expect((await amb.req('POST', '/caixa-intimacoes/ler', {}, helena)).corpo).toEqual({ importadas: 1 });
    expect(amb.imapComandos.some((c) => c.startsWith('EXAMINE'))).toBe(true); // só leitura
    const lista = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { processo_id: string; tipo_comunicacao: string; id: string }[];
    const nova = lista.find((i) => i.tipo_comunicacao === 'Intimação por e-mail');
    expect(nova?.processo_id).toBe(processo);
    // Lida de novo: nada repetido.
    expect((await amb.req('POST', '/caixa-intimacoes/ler', {}, helena)).corpo).toEqual({ importadas: 0 });
    expect((await amb.req('GET', '/caixa-intimacoes', undefined, helena)).corpo).toMatchObject({ importadas: 1, ultimo_erro: null, remetentes: ['@tjmg.jus.br'] });
    expect(JSON.stringify((await amb.req('GET', '/caixa-intimacoes', undefined, helena)).corpo)).not.toMatch(/senha/);
  });

  it('plantão: fora do expediente o alerta crítico vai também para o plantonista, e por WhatsApp', async () => {
    expect((await amb.req('PUT', '/auth/whatsapp', { whatsapp: '123' }, rafael)).status).toBe(400);
    expect((await amb.req('PUT', '/auth/whatsapp', { whatsapp: '(31) 98888-7777' }, rafael)).corpo).toEqual({ whatsapp: '5531988887777' });
    expect((await amb.req('PUT', '/whatsapp/config', { telefoneId: '1234567890', modelo: 'aviso_prazo', token: 'token-errado' }, helena)).status).toBe(200);
    expect((await amb.req('POST', '/whatsapp/testar', {}, helena)).corpo.message).toMatch(/Cadastre o seu WhatsApp/);
    expect((await amb.req('PUT', '/whatsapp/config', { telefoneId: '1234567890', modelo: 'aviso_prazo', token: 'token-whatsapp-teste' }, helena)).status).toBe(200);
    expect(JSON.stringify((await amb.req('GET', '/whatsapp/config', undefined, helena)).corpo)).not.toMatch(/token-whatsapp/);

    // Expediente que já acabou: agora é "fora do horário".
    expect((await amb.req('PUT', '/plantoes/expediente', { inicio: '00:00', fim: '00:01' }, helena)).status).toBe(200);
    const pl = await amb.req('POST', '/plantoes', { usuarioId: DEMO.rafael, inicio: new Date(Date.now() - 3600_000).toISOString(), fim: new Date(Date.now() + 3600_000).toISOString() }, helena);
    expect(pl.status).toBe(201);
    expect((await amb.req('GET', '/plantoes', undefined, luisa)).corpo.plantoes.some((p: { agora: boolean; nome: string }) => p.agora && p.nome === 'Rafael Costa')).toBe(true);
    // Prazo fatal hoje para a Luísa: alerta crítico; o Rafael (plantão) recebe a cópia e o WhatsApp.
    const dezDiasAtras = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    const pr = await amb.req('POST', '/prazos', { processoId: processo, descricao: 'Prazo de plantão', quantidade: 5, unidade: 'dias_uteis', dataDisponibilizacao: dezDiasAtras, dataVencimentoAjustada: hoje(), justificativaAjuste: 'Teste do plantão', responsavelId: DEMO.luisa }, helena);
    expect(pr.status).toBe(201);
    const copia = await esperarAte(() => alertasDe(rafael), (a) => a.some((x) => x.titulo.startsWith('Plantão: ') && x.titulo.includes('Prazo de plantão')));
    expect(copia.find((x) => x.titulo.startsWith('Plantão: ') && x.titulo.includes('Prazo de plantão'))?.nivel).toBe('critico');
    const zap = await esperarAte(async () => amb.whatsappMensagens, (m) => m.some((x) => JSON.stringify(x.corpo).includes('Prazo de plantão')));
    const msg = zap.find((x) => JSON.stringify(x.corpo).includes('Plantão: '))!;
    expect(msg.telefoneId).toBe('1234567890');
    expect(msg.corpo).toMatchObject({ messaging_product: 'whatsapp', to: '5531988887777', type: 'template', template: { name: 'aviso_prazo', language: { code: 'pt_BR' } } });

    await amb.req('DELETE', `/plantoes/${pl.corpo.id}`, undefined, helena);
    await amb.req('PUT', '/plantoes/expediente', { inicio: '08:00', fim: '19:00' }, helena);
    await amb.req('DELETE', '/whatsapp/config', undefined, helena);
  });
});

describe('processos e tribunais (segunda rodada)', () => {
  const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 15_000) => {
    const fim = Date.now() + ms;
    let v = await fn();
    while (!ok(v) && Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 300));
      v = await fn();
    }
    return v;
  };
  const tjsp = cnj(9951, '2026', '8', '26', '0100');
  const fmt = (n: string) => `${n.slice(0, 7)}-${n.slice(7, 9)}.${n.slice(9, 13)}.${n.slice(13, 14)}.${n.slice(14, 16)}.${n.slice(16)}`;
  let processoSp = '';

  it('cadastro pelo número: a consulta pública traz vara, juiz, partes e os andamentos mais recentes', async () => {
    amb.esajPaginas.set(fmt(tjsp), `<html><span id="classeProcesso">Procedimento Comum Cível</span><span id="varaProcesso">3ª Vara Cível</span>
      <span id="juizProcesso">Juiz de Teste</span><div id="valorAcaoProcesso">R$ 50.000,00</div>
      <table id="tableTodasPartes"><tr><td><span class="tipoDeParticipacao">Reqte</span></td><td class="nomeParteEAdvogado">Cliente Paulista</td></tr>
      <tr><td><span class="tipoDeParticipacao">Reqdo</span></td><td class="nomeParteEAdvogado">Empresa Ré Ltda<br><span>Advogado:</span> Dr. Fulano</td></tr></table>
      <tbody id="tabelaTodasMovimentacoes"><tr><td class="dataMovimentacao">01/12/2026</td><td class="descricaoMovimentacao">Recebidos os autos</td></tr></tbody></html>`);
    const prev = (await amb.req('GET', `/processos/consulta-numero?numero=${tjsp}`, undefined, luisa)).corpo;
    expect(prev).toMatchObject({ tribunal: 'TJSP', jaCadastrado: null, orgao: '3ª Vara Cível', juiz: 'Juiz de Teste', valor: 50000 });
    expect(prev.partes.map((p: { nome: string; polo: string }) => `${p.polo}:${p.nome}`)).toEqual(['ativo:Cliente Paulista', 'passivo:Empresa Ré Ltda']);
    expect(prev.fontes).toContain('consulta pública do TJSP');

    const p = await amb.req('POST', '/processos', { numeroCnj: tjsp, cliente: 'Cliente Paulista' }, luisa);
    processoSp = p.corpo.id;
    const ficha = await esperarAte(async () => (await amb.req('GET', `/processos/${processoSp}`, undefined, luisa)).corpo, (f) => Boolean(f.consulta_publica_em));
    expect(ficha).toMatchObject({ juiz: 'Juiz de Teste', orgao_julgador: '3ª Vara Cível' });
    expect(ficha.partes.find((x: { eh_cliente: boolean }) => !x.eh_cliente)).toMatchObject({ nome: 'Empresa Ré Ltda', polo: 'passivo' });
    expect(ficha.partes.filter((x: { nome: string }) => x.nome === 'Cliente Paulista')).toHaveLength(1);
    expect(ficha.andamentos.some((a: { descricao: string }) => a.descricao === 'Recebidos os autos')).toBe(true);
    expect((await amb.req('GET', `/processos/consulta-numero?numero=${tjsp}`, undefined, luisa)).corpo.jaCadastrado).toBe(processoSp);
  });

  it('acompanhamento de processo de terceiros: sem cliente, fora da carteira e dos relatórios', async () => {
    const n = cnj(9952);
    expect((await amb.req('POST', '/processos', { numeroCnj: n }, luisa)).status).toBe(400);
    const p = await amb.req('POST', '/processos', { numeroCnj: n, acompanhamento: true, motivo: 'Caso paradigma do mesmo juízo' }, luisa);
    expect(p.status).toBe(201);
    const carteira = (await amb.req('GET', '/processos?status=todos', undefined, luisa)).corpo as { id: string }[];
    expect(carteira.some((x) => x.id === p.corpo.id)).toBe(false);
    const acomp = (await amb.req('GET', '/processos?vinculo=acompanhamento&status=todos', undefined, luisa)).corpo as { id: string; motivo_acompanhamento: string }[];
    expect(acomp.find((x) => x.id === p.corpo.id)?.motivo_acompanhamento).toBe('Caso paradigma do mesmo juízo');
    const rel = (await amb.req('GET', '/relatorios/processos?status=todos', undefined, helena)).corpo;
    expect(rel.linhas.some((l: { id: string }) => l.id === p.corpo.id)).toBe(false);
  });

  it('provisão e chance de êxito com histórico; relatório da carteira com resumo e planilha em duas abas', async () => {
    expect((await amb.req('PATCH', `/processos/${processoSp}`, { chanceExito: 120 }, helena)).status).toBe(400);
    await amb.req('PATCH', `/processos/${processoSp}`, { risco: 'possivel', valorProvisionado: '10.000,00', chanceExito: 60 }, helena);
    await amb.req('PATCH', `/processos/${processoSp}`, { risco: 'provavel', valorProvisionado: '25.000,00', chanceExito: 30 }, helena);
    const hist = (await amb.req('GET', `/processos/${processoSp}/provisoes`, undefined, helena)).corpo as { risco: string; valor: string; chance_exito: number; registrado_por: string }[];
    expect(hist.slice(0, 2).map((h) => `${h.risco}:${Number(h.valor)}:${h.chance_exito}`)).toEqual(['provavel:25000:30', 'possivel:10000:60']);
    expect(hist[0]!.registrado_por).toBe('Helena Andrade');

    const hoje = new Date().toISOString().slice(0, 10);
    const rel = (await amb.req('GET', `/relatorios/processos?status=todos&de=2026-01-01&ate=${hoje}`, undefined, helena)).corpo;
    expect(rel.resumo.total).toBe(rel.linhas.length);
    expect(rel.resumo.porRisco.find((x: { risco: string }) => x.risco === 'provavel').provisao).toBeGreaterThanOrEqual(25000);
    expect(rel.resumo.maioresProvisoes.some((x: { numero_cnj: string }) => x.numero_cnj === fmt(tjsp))).toBe(true);
    expect(rel.resumo.periodo.novos).toBeGreaterThan(0);
    const x = await fetch(`${amb.api}/relatorios/processos.xlsx?status=todos`, { headers: { authorization: `Bearer ${helena}` } });
    const { lerZip } = await import('../src/documentos/texto.js');
    const partes = lerZip(Buffer.from(await x.arrayBuffer()));
    expect([...partes.keys()]).toEqual(expect.arrayContaining(['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']));
    expect(partes.get('xl/workbook.xml')!.toString()).toMatch(/name="Resumo".*name="Processos"/);
  });

  it('linha do tempo e árvore de relacionados com o próximo prazo de cada um', async () => {
    const lt = (await amb.req('GET', `/processos/${DEMO.procMarcos}/linha-do-tempo`, undefined, helena)).corpo as { tipo: string; quando: string }[];
    expect([...new Set(lt.map((x) => x.tipo))]).toEqual(expect.arrayContaining(['prazo', 'intimacao']));
    expect(lt.every((x, i) => i === 0 || x.quando <= lt[i - 1]!.quando)).toBe(true);
    const so = (await amb.req('GET', `/processos/${DEMO.procMarcos}/linha-do-tempo?tipos=prazo`, undefined, helena)).corpo as { tipo: string }[];
    expect(so.length).toBeGreaterThan(0);
    expect(so.every((x) => x.tipo === 'prazo')).toBe(true);

    const recurso = await amb.req('POST', '/processos', { numeroCnj: cnj(9953), cliente: 'Cliente Paulista' }, helena);
    const incidente = await amb.req('POST', '/processos', { numeroCnj: cnj(9954), cliente: 'Cliente Paulista' }, helena);
    await amb.req('POST', `/processos/${processoSp}/relacionados`, { tipo: 'recurso', numeroCnj: cnj(9953) }, helena);
    await amb.req('POST', `/processos/${recurso.corpo.id}/relacionados`, { tipo: 'incidente', numeroCnj: cnj(9954) }, helena);
    await amb.req('POST', '/prazos', { processoId: recurso.corpo.id, descricao: 'Contrarrazões', quantidade: 15, unidade: 'dias_uteis', dataDisponibilizacao: '2027-02-01' }, helena);
    const arv = (await amb.req('GET', `/processos/${incidente.corpo.id}/arvore`, undefined, helena)).corpo as { id: string; nivel: number; tipo: string | null; atual: boolean; proximo_prazo: { descricao: string } | null }[];
    expect(arv.map((x) => [x.id, x.nivel, x.tipo])).toEqual([[processoSp, 0, null], [recurso.corpo.id, 1, 'recurso'], [incidente.corpo.id, 2, 'incidente']]);
    expect(arv[1]!.proximo_prazo?.descricao).toBe('Contrarrazões');
    expect(arv[2]!.atual).toBe(true);
  });

  it('jurisprudência: atalhos de pesquisa com os termos do processo e julgados guardados', async () => {
    const j = (await amb.req('GET', `/processos/${processoSp}/jurisprudencia`, undefined, luisa)).corpo;
    expect(j.termos).toMatch(/Procedimento Comum Cível/);
    expect(j.pesquisar.map((x: { base: string }) => x.base)).toEqual(['STJ', 'STF', 'TST']);
    expect(j.pesquisar[0].url).toMatch(/^https:\/\/scon\.stj\.jus\.br\/SCON\/pesquisar\.jsp\?livre=/);
    expect((await amb.req('POST', `/processos/${processoSp}/jurisprudencia`, { tribunal: 'STJ', ementa: 'curta' }, luisa)).status).toBe(400);
    const g = await amb.req('POST', `/processos/${processoSp}/jurisprudencia`, { tribunal: 'STJ', numero: 'REsp 1.234.567', julgadoEm: '2025-05-10', ementa: 'Responsabilidade civil. Dano moral configurado. Precedente favorável.', link: 'https://scon.stj.jus.br/x' }, luisa);
    expect(g.status).toBe(201);
    expect((await amb.req('GET', `/processos/${processoSp}/jurisprudencia`, undefined, luisa)).corpo.julgados[0]).toMatchObject({ numero: 'REsp 1.234.567', criado_por: 'Luísa Martins' });
    expect((await amb.req('DELETE', `/processos/${processoSp}/jurisprudencia/${g.corpo.id}`, undefined, luisa)).status).toBe(200);
  });

  it('cálculo judicial com índices do Banco Central, guardado no processo', async () => {
    const corpo = { parcelas: [{ descricao: 'Indenização', valor: '10.000,00', data: '2025-01-15' }], dataCalculo: '2026-01-15', correcao: 'ipca', juros: 'simples', honorariosPercentual: '10' };
    const s = (await amb.req('POST', '/calculos/simular', corpo, luisa)).corpo;
    expect(s.resultado.linhas[0].fatorCorrecao).toBeCloseTo(1.005 ** 12, 6);
    expect(s.resultado.linhas[0].jurosPercentual).toBeCloseTo(12.1667, 3);
    expect(s.resultado.honorarios).toBeCloseTo(s.resultado.subtotal * 0.1, 2);
    expect(amb.bcbConsultas.some((u) => u.includes('bcdata.sgs.433'))).toBe(true);
    // Segunda vez: os índices já estão no banco, sem nova consulta.
    const antes = amb.bcbConsultas.length;
    await amb.req('POST', '/calculos/simular', corpo, luisa);
    expect(amb.bcbConsultas.length).toBe(antes);
    expect((await amb.req('POST', '/calculos/simular', { ...corpo, dataCalculo: '2024-01-01' }, luisa)).corpo.message).toMatch(/depois da data do cálculo/);
    const g = await amb.req('POST', '/calculos', { ...corpo, titulo: 'Atualização da condenação', processoId: processoSp }, luisa);
    expect(g.status).toBe(201);
    const lista = (await amb.req('GET', `/calculos?processoId=${processoSp}`, undefined, luisa)).corpo as { titulo: string; total: string }[];
    expect(lista[0]).toMatchObject({ titulo: 'Atualização da condenação' });
    expect(Number(lista[0]!.total)).toBeCloseTo(s.resultado.total, 2);
  });

  it('protocolo assistido: PDFs no limite do sistema, imagens viram PDF, outros formatos ficam de fora', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const f = await doc.embedFont(StandardFonts.Helvetica);
    // ~1,5 MB de conteúdo: passa do limite de 1 MB e precisa ser dividido.
    for (let i = 0; i < 45; i++) doc.addPage().drawText(randomBytes(25_000).toString('base64'), { x: 5, y: 800, size: 4, font: f, maxWidth: 590, lineHeight: 4 });
    const grande = Buffer.from(await doc.save({ useObjectStreams: false }));
    expect(grande.length).toBeGreaterThan(1024 * 1024);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const subir = async (nome: string, mime: string, dados: Buffer) =>
      (await amb.req('POST', '/documentos', { processoId: processoSp, tipo: 'outro', arquivoNome: nome, mime, arquivoBase64: dados.toString('base64') }, luisa)).corpo.id as string;
    const ids = [await subir('Petição inicial.pdf', 'application/pdf', grande), await subir('foto.png', 'image/png', png), await subir('planilha.xlsx', 'application/vnd.ms-excel', Buffer.from('x'))];
    expect((await amb.req('PUT', '/processos/protocolo/perfis', { pje: 1, esaj: 30, eproc: 11, projudi: 10 }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/processos/protocolo/perfis', { pje: 1, esaj: 30, eproc: 11, projudi: 10 }, helena)).corpo.pje.limiteMb).toBe(1);
    const r = await fetch(`${amb.api}/processos/${processoSp}/protocolo`, {
      method: 'POST', headers: { authorization: `Bearer ${luisa}`, 'content-type': 'application/json' }, body: JSON.stringify({ documentos: ids, sistema: 'pje' }),
    });
    expect(r.status).toBe(201);
    const { lerZip } = await import('../src/documentos/texto.js');
    const zip = lerZip(Buffer.from(await r.arrayBuffer()));
    const nomes = [...zip.keys()].sort();
    expect(nomes.filter((n) => n.includes('Peticao-inicial-parte')).length).toBeGreaterThan(1);
    expect(nomes.filter((n) => n.endsWith('.pdf')).every((n) => zip.get(n)!.length <= 1024 * 1024)).toBe(true);
    expect(nomes.some((n) => /foto\.pdf$/.test(n))).toBe(true);
    expect(zip.get('LEIA-ME.txt')!.toString()).toMatch(/planilha\.xlsx: NÃO incluído/);
    await amb.req('PUT', '/processos/protocolo/perfis', { pje: 10, esaj: 30, eproc: 11, projudi: 10 }, helena);
  });
});

describe('documentos e IA (segunda rodada)', () => {
  const b64 = (t: string) => Buffer.from(t, 'utf8').toString('base64');
  const enviar = async (nome: string, conteudo: Buffer | string, mime = 'text/plain') => (await amb.req('POST', '/documentos', {
    processoId: DEMO.procHorizonte, tipo: 'contrato', arquivoNome: nome, mime, arquivoBase64: Buffer.isBuffer(conteudo) ? conteudo.toString('base64') : b64(conteudo),
  }, luisa)).corpo.id as string;
  let contrato = '';

  it('pastas e etiquetas: organiza e filtra', async () => {
    contrato = await enviar('contrato-servicos.txt', 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS\nCláusula 1. Objeto: prestação de serviços jurídicos.\nCláusula 2. Multa de 10% por atraso.\nCláusula 3. Foro de Belo Horizonte.');
    expect((await amb.req('PATCH', `/documento/${contrato}`, { pasta: 'Contratos 2026', etiquetas: 'Urgente, cliente , urgente' }, luisa)).status).toBe(200);
    expect((await amb.req('PATCH', `/documento/${contrato}`, { etiquetas: ['x'.repeat(41)] }, luisa)).status).toBe(400);
    const org = (await amb.req('GET', '/acervo/organizacao', undefined, luisa)).corpo;
    expect(org.pastas).toContainEqual({ pasta: 'Contratos 2026', documentos: 1 });
    expect(org.etiquetas.map((e: { etiqueta: string }) => e.etiqueta)).toEqual(expect.arrayContaining(['urgente', 'cliente']));
    const lista = (await amb.req('GET', '/acervo/lista?etiqueta=URGENTE', undefined, luisa)).corpo as { id: string; etiquetas: string[] }[];
    expect(lista.find((d) => d.id === contrato)?.etiquetas).toEqual(['urgente', 'cliente']);
    expect((await amb.req('GET', '/acervo/lista', undefined, luisa)).status).toBe(400);
  });

  it('versões: a anterior fica guardada, baixa e compara', async () => {
    const v2 = 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS\nCláusula 1. Objeto: prestação de serviços jurídicos.\nCláusula 2. Multa de 20% por atraso.\nCláusula 3. Foro de Belo Horizonte.\nCláusula 4. Confidencialidade.';
    const r = await amb.req('POST', `/documento/${contrato}/versoes`, { arquivoNome: 'contrato-servicos-v2.txt', mime: 'text/plain', arquivoBase64: b64(v2), nota: 'Multa revista' }, luisa);
    expect(r.corpo).toEqual({ id: contrato, versao: 2 });
    const ficha = (await amb.req('GET', `/documento/${contrato}`, undefined, luisa)).corpo;
    expect(ficha).toMatchObject({ versao: 2, nome_arquivo: 'contrato-servicos-v2.txt', pasta: 'Contratos 2026' });
    expect(ficha.versoes).toEqual([expect.objectContaining({ versao: 1, nome_arquivo: 'contrato-servicos.txt', nota: 'Multa revista', substituida_por: 'Luísa Martins' })]);
    const antigo = await fetch(`${amb.api}/documento/${contrato}/versoes/1/arquivo`, { headers: { authorization: `Bearer ${luisa}` } });
    expect(antigo.status).toBe(200);
    expect(await antigo.text()).toContain('Multa de 10%');
    const cmp = (await amb.req('GET', `/documento/${contrato}/comparar`, undefined, luisa)).corpo;
    expect(cmp).toMatchObject({ de: 1, para: 2, incluidos: 2, removidos: 1 });
    expect(cmp.trechos.filter((t: { tipo: string }) => t.tipo !== 'igual' && t.tipo !== 'omitido').map((t: { tipo: string; texto: string }) => `${t.tipo}:${t.texto}`))
      .toEqual(['removido:Cláusula 2. Multa de 10% por atraso.', 'incluido:Cláusula 2. Multa de 20% por atraso.', 'incluido:Cláusula 4. Confidencialidade.']);
    expect((await amb.req('GET', `/documento/${contrato}/comparar?de=2&para=2`, undefined, luisa)).status).toBe(400);
  });

  it('Word para PDF e assinatura com certificado A1 (a senha não fica guardada)', async () => {
    const docx = gerarDocx('# PROCURAÇÃO\n\n**OUTORGANTE:** Maria da Silva.\n\nPoderes da cláusula ad judicia.', 'Procuração');
    const word = await enviar('procuracao.docx', docx, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    expect((await amb.req('POST', `/documento/${contrato}/pdf`, {}, luisa)).status).toBe(400);
    const conv = await amb.req('POST', `/documento/${word}/pdf`, {}, luisa);
    expect(conv.status).toBe(201);
    expect(typeof conv.corpo.fiel).toBe('boolean');
    const pdf = (await amb.req('GET', `/documento/${conv.corpo.id}`, undefined, luisa)).corpo;
    expect(pdf).toMatchObject({ nome_arquivo: 'procuracao.pdf', mime_type: 'application/pdf', tipo: 'contrato' });

    const chaves = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    cert.publicKey = chaves.publicKey;
    cert.serialNumber = '02';
    cert.validity.notBefore = new Date(Date.now() - 86_400_000);
    cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
    const nome = [{ name: 'commonName', value: 'LUISA PRADO:12345678909' }, { name: 'organizationName', value: 'ICP-Brasil' }];
    cert.setSubject(nome);
    cert.setIssuer(nome);
    cert.sign(chaves.privateKey, forge.md.sha256.create());
    const pfx = Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(chaves.privateKey, [cert], 'senha-a1', { algorithm: '3des' })).getBytes(), 'binary').toString('base64');
    expect((await amb.req('POST', `/documento/${conv.corpo.id}/assinar-icp`, { certificadoBase64: pfx, senha: 'errada' }, luisa)).corpo.message).toBe('Senha do certificado incorreta.');
    expect((await amb.req('POST', `/documento/${word}/assinar-icp`, { certificadoBase64: pfx, senha: 'senha-a1' }, luisa)).corpo.message).toMatch(/Só PDF/);
    const ass = await amb.req('POST', `/documento/${conv.corpo.id}/assinar-icp`, { certificadoBase64: pfx, senha: 'senha-a1', motivo: 'Procuração' }, luisa);
    expect(ass.status).toBe(201);
    expect(ass.corpo.certificado).toMatchObject({ titular: 'LUISA PRADO', documento: '12345678909', icpBrasil: true });
    const assinado = (await amb.req('GET', `/documento/${ass.corpo.id}`, undefined, luisa)).corpo;
    expect(assinado).toMatchObject({ nome_arquivo: 'procuracao (assinado).pdf', assinatura_icp: { titular: 'LUISA PRADO', motivo: 'Procuração' } });
    expect(JSON.stringify(assinado)).not.toContain('senha-a1');
    expect((await amb.req('POST', `/documento/${ass.corpo.id}/assinar-icp`, { certificadoBase64: pfx, senha: 'senha-a1' }, luisa)).corpo.message).toMatch(/já tem uma assinatura/);
  }, 60_000);

  it('digitalização pelo celular: fotos viram um PDF no processo', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    expect((await amb.req('POST', '/acervo/digitalizar', { processoId: DEMO.procHorizonte, imagens: [] }, luisa)).status).toBe(400);
    expect((await amb.req('POST', '/acervo/digitalizar', { processoId: DEMO.procHorizonte, imagens: [b64('não é imagem')] }, luisa)).corpo.message).toMatch(/JPG ou PNG/);
    const r = await amb.req('POST', '/acervo/digitalizar', { processoId: DEMO.procHorizonte, nome: 'RG do cliente', imagens: [png, png] }, luisa);
    expect(r.corpo).toMatchObject({ paginas: 2 });
    expect((await amb.req('GET', `/documento/${r.corpo.id}`, undefined, luisa)).corpo).toMatchObject({ nome_arquivo: 'RG do cliente.pdf', mime_type: 'application/pdf', numero_cnj: expect.any(String) });
  });

  it('modelos: prévia com campos condicionais e erro de bloco aberto', async () => {
    const r = (await amb.req('POST', '/modelos/previa', {
      processoId: DEMO.procHorizonte,
      conteudo: '{{cliente.nome}}{{#se cliente.pessoa_juridica}} (empresa){{#senao}} (pessoa física){{/se}}{{#se processo}}, processo {{processo.numero}}{{/se}}.',
    }, luisa)).corpo;
    expect(r.texto).toMatch(/\((empresa|pessoa física)\), processo \d{7}-/);
    expect(r.erros).toEqual([]);
    expect((await amb.req('POST', '/modelos/previa', { conteudo: '{{#se processo}}sem fim' }, luisa)).corpo.erros).toHaveLength(1);
    expect((await amb.req('GET', '/modelos/condicoes', undefined, luisa)).corpo).toContainEqual(['cliente.pessoa_juridica', 'O cliente é pessoa jurídica']);
  });

  it('IA nos documentos: desligada até o sócio ligar; resume, revisa, responde e rascunha, sempre auditado', async () => {
    const chave = 'sk-ant-api03-chave-de-teste-e2e-1234567890ABCD';
    expect((await amb.req('PUT', '/ia/config', { chave, ativo: true }, helena)).status).toBe(200);
    expect((await amb.req('POST', `/documento/${contrato}/resumo-ia`, {}, luisa)).corpo.message).toMatch(/desligado/);
    expect((await amb.req('PUT', '/ia/config', { ativo: true, enviarDocumentos: true }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/ia/config', undefined, helena)).corpo).toMatchObject({ enviarDocumentos: true });
    expect((await amb.req('GET', `/documento/${contrato}`, undefined, luisa)).corpo.iaDocumentos).toBe(true);

    const resumo = await amb.req('POST', `/documento/${contrato}/resumo-ia`, {}, luisa);
    expect(resumo.corpo.resumo).toMatch(/^Resumo de teste/);
    // Outras rotinas também falam com a IA: pega o pedido do resumo pelo papel dado ao assistente.
    const pedidoResumo = [...amb.anthropic].reverse().find((a) => String(a.corpo.system ?? '').includes('documentos longos'))!;
    expect(String((pedidoResumo.corpo as { messages: { content: string }[] }).messages[0]!.content)).toContain('Multa de 20%');

    expect((await amb.req('PUT', '/acervo/pontos-revisao', { pontos: 'x' }, luisa)).status).toBe(403);
    const pontos = (await amb.req('GET', '/acervo/pontos-revisao', undefined, luisa)).corpo as string[];
    expect(pontos).toHaveLength(10);
    const rev = (await amb.req('POST', `/documento/${contrato}/revisao-ia`, {}, luisa)).corpo;
    expect(rev.pontos).toHaveLength(10);
    expect(rev.pontos.find((p: { ponto: string }) => p.ponto === 'Objeto claro e delimitado').situacao).toBe('ok');
    expect(rev.pontos.find((p: { ponto: string }) => p.ponto.startsWith('Multa')).situacao).toBe('atencao');
    expect(rev.pontos.filter((p: { comentario: string }) => /não analisou/.test(p.comentario))).toHaveLength(8);
    expect((await amb.req('GET', `/documento/${contrato}`, undefined, luisa)).corpo.revisao_ia.resumo).toBe('Multa alta.');

    const pergunta = (await amb.req('POST', '/acervo/perguntar', { pergunta: 'Quais contratos têm multa acima de 10%?' }, luisa)).corpo;
    expect(pergunta.documentos.length).toBeGreaterThanOrEqual(1);
    expect(pergunta.citados).toEqual([1]);

    const intimacao = ((await amb.req('GET', '/intimacoes?caixa=triadas', undefined, helena)).corpo as { id: string; processo_id: string | null }[]).find((i) => i.processo_id)
      ?? ((await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { id: string; processo_id: string | null }[]).find((i) => i.processo_id)!;
    const modelo = ((await amb.req('GET', '/modelos', undefined, luisa)).corpo as { id: string; nome: string }[])[0]!;
    const rasc = await amb.req('POST', `/intimacoes/${intimacao.id}/rascunho-ia`, { modeloId: modelo.id, instrucoes: 'Pedir a improcedência.' }, luisa);
    expect(rasc.status).toBe(201);
    const pedido = [...amb.anthropic].reverse().find((a) => String(a.corpo.system ?? '').includes('RASCUNHOS'))!.corpo as { system: string; messages: { content: string }[] };
    expect(pedido.system).toContain('RASCUNHOS');
    expect(pedido.messages[0]!.content).toContain(`<modelo_do_escritorio nome="${modelo.nome}"`);
    expect(pedido.messages[0]!.content).toContain('Pedir a improcedência.');
    const doc = (await amb.req('GET', `/documento/${rasc.corpo.id}`, undefined, luisa)).corpo;
    expect(doc).toMatchObject({ rascunho_ia: true, tipo: 'peca', nome_arquivo: 'Rascunho IA - CONTESTAÇÃO.docx' });
    await amb.req('POST', `/documento/${rasc.corpo.id}/revisado`, {}, luisa);
    expect((await amb.req('GET', `/documento/${rasc.corpo.id}`, undefined, luisa)).corpo).toMatchObject({ rascunho_ia: false, revisado_por: 'Luísa Martins' });

    const trilha = (await amb.req('GET', '/auditoria?tipo=acesso', undefined, helena)).corpo.registros as { detalhe: { acao: string; finalidade?: string } }[];
    expect(trilha.filter((r) => r.detalhe.acao === 'documento_ia').map((r) => r.detalhe.finalidade)).toEqual(expect.arrayContaining(['resumo', 'revisao_contrato', 'pergunta_acervo', 'rascunho_peca']));
    expect((await amb.req('DELETE', '/ia/config', undefined, helena)).status).toBe(200);
  });
});

describe('financeiro (segunda rodada)', () => {
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10); // fuso de Brasília
  const somar = (iso: string, d: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
  const ofxData = (iso: string) => iso.replace(/-/g, '');
  let cliente = '';
  let processo = '';
  let receita = '';
  let tarifa = '';

  it('preparo: cliente com e-mail e WhatsApp e um processo dele', async () => {
    // CPF válido gerado na hora, para não colidir com os de outros blocos.
    const base = Array.from({ length: 9 }, (_, i) => (i * 7 + Date.now()) % 10);
    const dv = (ns: number[]) => { const r = (ns.reduce((s, n, i) => s + n * (ns.length + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r; };
    const cpf = [...base, dv(base), dv([...base, dv(base)])].join('');
    const rc = await amb.req('POST', '/clientes', { nome: 'Joaquim Financeiro Silva', documento: cpf, email: 'joaquim@cliente.test', whatsapp: '(34) 98888-1111' }, helena);
    expect(rc.corpo).toMatchObject({ id: expect.any(String) });
    cliente = rc.corpo.id;
    processo = (await amb.req('POST', '/processos', { numeroCnj: cnj(9971), clienteId: cliente, responsavelId: DEMO.helena, area: 'trabalhista' }, helena)).corpo.id;
    expect(processo).toBeTruthy();
    receita = (await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'honorarios', descricao: 'Honorários iniciais E2E', valor: '1.234,56', vencimento: hoje, pessoaId: cliente, processoId: processo }, helena)).corpo.ids[0];
  });

  it('conciliação: OFX importado, sugestão pelo valor e nome, baixa pelo banco, tarifa lançada, repetido não duplica', async () => {
    const pago = (await amb.req('POST', '/financeiro/lancamentos', { natureza: 'despesa', categoria: 'sistemas', descricao: 'Sistema E2E', valor: 50, vencimento: hoje, jaPago: true, formaPagamento: 'pix' }, helena)).corpo.ids[0];
    const ofx = `OFXHEADER:100\nDATA:OFXSGML\nCHARSET:1252\n\n<OFX><BANKACCTFROM><BANKID>0341<BRANCHID>1<ACCTID>E2E-1</BANKACCTFROM><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>${ofxData(hoje)}<TRNAMT>1234.56<FITID>E1<MEMO>PIX RECEBIDO JOAQUIM SILVA
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${ofxData(hoje)}<TRNAMT>-12.34<FITID>E2<NAME>TARIFA PACOTE
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${ofxData(hoje)}<TRNAMT>-50.00<FITID>E3<NAME>SISTEMA
</BANKTRANLIST></OFX>`;
    const b64 = Buffer.from(ofx, 'latin1').toString('base64');
    expect((await amb.req('POST', '/financeiro/extrato', { arquivoBase64: b64 }, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/financeiro/extrato', { arquivoBase64: Buffer.from('nada').toString('base64') }, helena)).status).toBe(400);
    const imp = (await amb.req('POST', '/financeiro/extrato', { arquivoBase64: b64 }, helena)).corpo;
    expect(imp).toMatchObject({ conta: '0341/1/E2E-1', itens: 3, novos: 3, repetidos: 0, automaticos: 1 });
    const lista = (await amb.req('GET', '/financeiro/extrato', undefined, helena)).corpo.itens as { id: string; valor: number; sugestoes: { id: string; motivo: string }[] }[];
    const credito = lista.find((i) => i.valor === 1234.56)!;
    expect(credito.sugestoes[0]).toMatchObject({ id: receita, motivo: expect.stringContaining('nome do cliente') });
    const conc = await amb.req('POST', `/financeiro/extrato/${credito.id}/conciliar`, { lancamentoId: receita }, helena);
    expect(conc.corpo).toMatchObject({ baixado: true });
    const l = (await amb.req('GET', `/financeiro/lancamentos?pessoaId=${cliente}`, undefined, helena)).corpo as { id: string; situacao: string; pago_em: string; forma_pagamento: string }[];
    expect(l.find((x) => x.id === receita)).toMatchObject({ situacao: 'pago', pago_em: hoje, forma_pagamento: 'transferencia' });
    const debito = lista.find((i) => i.valor === -12.34)!;
    tarifa = (await amb.req('POST', `/financeiro/extrato/${debito.id}/lancar`, { categoria: 'tarifas', descricao: 'Tarifa bancária' }, helena)).corpo.lancamentoId;
    expect((await amb.req('GET', '/financeiro/extrato', undefined, helena)).corpo.itens.filter((i: { descricao: string }) => /E2E|JOAQUIM|TARIFA|SISTEMA/.test(i.descricao))).toEqual([]);
    const conciliados = (await amb.req('GET', '/financeiro/extrato?situacao=conciliado', undefined, helena)).corpo.itens as { lancamento_id: string }[];
    expect(conciliados.map((i) => i.lancamento_id)).toEqual(expect.arrayContaining([receita, tarifa, pago]));
    expect((await amb.req('POST', '/financeiro/extrato', { arquivoBase64: b64 }, helena)).corpo).toMatchObject({ novos: 0, repetidos: 3 });
  });

  it('DRE do ano e fluxo projetado de 12 meses', async () => {
    const dre = (await amb.req('GET', `/financeiro/dre?ano=${hoje.slice(0, 4)}`, undefined, helena)).corpo;
    const mes = Number(hoje.slice(5, 7)) - 1;
    expect(dre.receitas.find((r: { categoria: string }) => r.categoria === 'honorarios').porMes[mes]).toBeGreaterThanOrEqual(1234.56);
    expect(dre.despesas.find((r: { categoria: string }) => r.categoria === 'tarifas').porMes[mes]).toBe(12.34);
    expect(dre.resultado).toHaveLength(12);
    const fluxo = (await amb.req('GET', '/financeiro/fluxo-projetado?saldo=1000', undefined, helena)).corpo;
    expect(fluxo).toMatchObject({ saldoInicial: 1000 });
    expect(fluxo.meses[0]).toBe(hoje.slice(0, 7));
    expect(fluxo.saldo).toHaveLength(12);
  });

  it('honorários de êxito previstos: ponderados pela chance, lançados e acompanhados até o recebimento', async () => {
    const p = await amb.req('POST', `/processos/${processo}/honorarios-previstos`, { tipo: 'exito', base: '100.000,00', percentual: '20', previstoPara: somar(hoje, 200) }, helena);
    expect(p.corpo.valor).toBe(20000);
    const s = (await amb.req('POST', `/processos/${processo}/honorarios-previstos`, { tipo: 'sucumbencia', valor: '5.000' }, helena)).corpo.id;
    await amb.req('PATCH', `/processos/${processo}`, { chanceExito: 70 }, helena);
    let lista = (await amb.req('GET', `/financeiro/honorarios-previstos?processoId=${processo}`, undefined, helena)).corpo as { id: string; ponderado: string; situacao: string; cliente: string }[];
    expect(lista.find((x) => x.id === p.corpo.id)).toMatchObject({ ponderado: '14000.00', situacao: 'previsto', cliente: 'Joaquim Financeiro Silva' });
    const lanc = (await amb.req('POST', `/financeiro/honorarios-previstos/${p.corpo.id}/lancar`, { vencimento: somar(hoje, 30) }, helena)).corpo.lancamentoId;
    expect((await amb.req('POST', `/financeiro/honorarios-previstos/${p.corpo.id}/lancar`, { vencimento: hoje }, helena)).status).toBe(400);
    await amb.req('POST', `/financeiro/lancamentos/${lanc}/baixa`, { pagoEm: hoje, formaPagamento: 'pix' }, helena);
    expect((await amb.req('POST', `/financeiro/honorarios-previstos/${s}/perdido`, {}, helena)).status).toBe(200);
    lista = (await amb.req('GET', `/financeiro/honorarios-previstos?processoId=${processo}`, undefined, helena)).corpo;
    expect(lista.map((x) => x.situacao).sort()).toEqual(['perdido', 'recebido']);
  });

  it('régua de cobrança: e-mail e WhatsApp 3 dias antes, uma vez só', async () => {
    await amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <cobranca@demo.sciadv.test>', ativo: true }, helena);
    await amb.req('PUT', '/whatsapp/config', { telefoneId: '1234567890', modelo: 'aviso_prazo', token: 'token-whatsapp-teste' }, helena);
    await amb.req('POST', '/financeiro/lancamentos', { natureza: 'receita', categoria: 'honorarios', descricao: 'Parcela régua E2E', valor: 800, vencimento: somar(hoje, 3), pessoaId: cliente }, helena);
    expect((await amb.req('PUT', '/financeiro/regua', { ativa: true, dias: '-3, 0, 3', email: false, whatsapp: false }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/regua', { ativa: true, dias: '0, -3, 3', email: true, whatsapp: true }, helena)).corpo).toMatchObject({ dias: [-3, 0, 3] });
    const antesEmail = amb.emails.length;
    const antesWhats = amb.whatsappMensagens.length;
    expect((await amb.req('POST', '/financeiro/regua/executar', {}, helena)).corpo.enviados).toBeGreaterThanOrEqual(2);
    const email = amb.emails.slice(antesEmail).find((e) => e.para.some((x) => x.includes('joaquim@cliente.test')))!;
    expect(email.dados).toContain('Parcela r');
    const whats = amb.whatsappMensagens.slice(antesWhats).find((w) => (w.corpo as { to: string }).to === '5534988881111')!;
    expect(JSON.stringify(whats.corpo)).toContain('vence em 3 dias');
    const depois = amb.emails.length;
    await amb.req('POST', '/financeiro/regua/executar', {}, helena);
    expect(amb.emails.slice(depois).filter((e) => e.para.some((x) => x.includes('joaquim@cliente.test')))).toHaveLength(0);
    expect((await amb.req('GET', '/financeiro/regua', undefined, helena)).corpo.enviados.some((e: { dia: number; canal: string }) => e.dia === -3 && e.canal === 'whatsapp')).toBe(true);
    await amb.req('PUT', '/financeiro/regua', { ativa: false, dias: '-3,0,3', email: true }, helena);
  });

  it('faturamento por horas: cobra o mês do cliente pelo valor de cada pessoa; cancelar libera as horas', async () => {
    const mes = hoje.slice(0, 7);
    await amb.req('POST', '/timesheet', { data: hoje, tempo: '1:30', processoId: processo, descricao: 'Reunião com o cliente E2E' }, helena);
    await amb.req('POST', '/timesheet', { data: hoje, tempo: '1', processoId: processo, descricao: 'Pesquisa E2E' }, luisa);
    await amb.req('POST', '/timesheet', { data: hoje, tempo: '2', processoId: processo, descricao: 'Interno', faturavel: false }, luisa);
    expect((await amb.req('PUT', '/financeiro/valores-hora', { valores: [{ usuarioId: DEMO.helena, valor: '300' }] }, helena)).status).toBe(200);
    const venc = somar(hoje, 10);
    const semValor = await amb.req('POST', '/financeiro/horas/faturar', { mes, pessoaId: cliente, vencimento: venc }, helena);
    expect(semValor.corpo.message).toMatch(/Falta o valor da hora de Luísa Martins/);
    await amb.req('PUT', '/financeiro/valores-hora', { valores: [{ usuarioId: DEMO.luisa, valor: '200,00' }] }, helena);
    const horas = (await amb.req('GET', `/financeiro/horas?mes=${mes}`, undefined, helena)).corpo.clientes.find((c: { pessoaId: string }) => c.pessoaId === cliente);
    expect(horas).toMatchObject({ minutos: 150, valor: 650, semValor: 0 });
    const f = (await amb.req('POST', '/financeiro/horas/faturar', { mes, pessoaId: cliente, vencimento: venc }, helena)).corpo;
    expect(f).toMatchObject({ valor: 650, minutos: 150 });
    const fatura = (await amb.req('GET', `/financeiro/faturas/${f.lancamentoId}`, undefined, helena)).corpo;
    expect(fatura.itens.map((i: { usuario: string; valor: string }) => `${i.usuario}:${Number(i.valor)}`).sort()).toEqual(['Helena Andrade:450', 'Luísa Martins:200']);
    expect((await amb.req('GET', `/financeiro/horas?mes=${mes}`, undefined, helena)).corpo.clientes.some((c: { pessoaId: string }) => c.pessoaId === cliente)).toBe(false);
    await amb.req('POST', `/financeiro/lancamentos/${f.lancamentoId}/cancelar`, {}, helena);
    expect((await amb.req('GET', `/financeiro/horas?mes=${mes}`, undefined, helena)).corpo.clientes.find((c: { pessoaId: string }) => c.pessoaId === cliente)).toMatchObject({ minutos: 150 });
  });

  it('centros de custo com rateio e metas acompanhadas', async () => {
    const trab = (await amb.req('POST', '/financeiro/centros', { nome: 'Trabalhista E2E' }, helena)).corpo.id;
    const soc = (await amb.req('POST', '/financeiro/centros', { nome: 'Sócia Helena E2E', usuarioId: DEMO.helena }, helena)).corpo.id;
    expect((await amb.req('POST', '/financeiro/centros', { nome: 'Trabalhista E2E' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', `/financeiro/lancamentos/${tarifa}/centros`, { partes: [{ centroId: trab, percentual: 50 }, { centroId: soc, percentual: 40 }] }, helena)).corpo.message).toMatch(/soma 90%/);
    expect((await amb.req('PUT', `/financeiro/lancamentos/${tarifa}/centros`, { partes: [{ centroId: trab, percentual: '50' }, { centroId: soc, percentual: '50' }] }, helena)).status).toBe(200);
    await amb.req('PUT', `/financeiro/lancamentos/${receita}/centros`, { partes: [{ centroId: trab, percentual: 100 }] }, helena);
    const r = (await amb.req('GET', `/financeiro/centros/resultado?de=${hoje}&ate=${hoje}`, undefined, helena)).corpo.centros as { centro: string; receitas: number; despesas: number }[];
    expect(r.find((x) => x.centro === 'Trabalhista E2E')).toMatchObject({ receitas: 1234.56, despesas: 6.17 });
    expect(r.find((x) => x.centro === 'Sócia Helena E2E')).toMatchObject({ receitas: 0, despesas: 6.17 });

    const ano = Number(hoje.slice(0, 4));
    await amb.req('PUT', '/financeiro/metas', { ano, alvo: 'escritorio', valor: '500.000' }, helena);
    await amb.req('PUT', '/financeiro/metas', { ano, alvo: 'socio', usuarioId: DEMO.helena, valor: '100.000' }, helena);
    await amb.req('PUT', '/financeiro/metas', { ano, alvo: 'area', area: 'trabalhista', valor: '50.000' }, helena);
    await amb.req('PUT', '/financeiro/metas', { ano, alvo: 'area', area: 'trabalhista', valor: '60.000' }, helena);
    expect((await amb.req('PUT', '/financeiro/metas', { ano, alvo: 'area', area: 'astrologia', valor: '1' }, helena)).status).toBe(400);
    const metas = (await amb.req('GET', `/financeiro/metas?ano=${ano}`, undefined, helena)).corpo;
    expect(metas.metas).toHaveLength(3);
    const area = metas.metas.find((m: { alvo: string }) => m.alvo === 'area');
    expect(Number(area.valor)).toBe(60000);
    expect(Number(area.realizado)).toBeGreaterThanOrEqual(1234.56 + 20000);
    expect(metas.fracaoAno).toBeGreaterThan(0.8);
  });

  it('exportação para o contador com o plano de contas do escritório', async () => {
    expect((await amb.req('PUT', '/financeiro/plano-contas', { caixa: 'conta inválida!' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/financeiro/plano-contas', { caixa: '1.01', tarifas: '5.09' }, helena)).corpo.plano).toMatchObject({ caixa: '1.01', honorarios: '3.1.1.01' });
    const r = await fetch(`${amb.api}/financeiro/contabil.csv?de=${hoje}&ate=${hoje}`, { headers: { authorization: `Bearer ${helena}` } });
    expect(r.headers.get('content-disposition')).toContain(`lancamentos-contabeis-${hoje}`);
    const csv = await r.text();
    expect(csv).toContain(';1.01;3.1.1.01;1234,56;Honorários iniciais E2E;');
    expect(csv).toContain(';5.09;1.01;12,34;Tarifa bancária;');
    expect((await fetch(`${amb.api}/financeiro/contabil.csv?de=${hoje}&ate=${hoje}`, { headers: { authorization: `Bearer ${luisa}` } })).status).toBe(403);
  });

  it('mensalidade recorrente por PIX no Asaas: as cobranças do mês viram lançamentos e dão baixa sozinhas', async () => {
    await amb.req('PUT', '/financeiro/cobranca/config', { asaasChave: amb.asaasChave, ambiente: 'sandbox', pixChave: '12345678000195', pixNome: 'Escritorio Demo', pixCidade: 'Uberaba' }, helena);
    const fixo = (await amb.req('POST', '/financeiro/contratos', { pessoaId: cliente, tipo: 'fixo', descricao: 'Contrato fixo E2E', valor: '900' }, helena)).corpo.id;
    expect((await amb.req('POST', `/financeiro/contratos/${fixo}/assinatura`, { forma: 'pix', primeiroVencimento: somar(hoje, 10) }, helena)).corpo.message).toMatch(/Só contrato mensal/);
    const k = (await amb.req('POST', '/financeiro/contratos', { pessoaId: cliente, tipo: 'mensal', descricao: 'Mensalidade E2E', valor: '500' }, helena)).corpo.id;
    const a = await amb.req('POST', `/financeiro/contratos/${k}/assinatura`, { forma: 'pix', primeiroVencimento: somar(hoje, 10) }, helena);
    expect(a.corpo).toMatchObject({ cobrancas: 1 });
    expect(amb.asaasAssinaturas.get(a.corpo.assinatura)).toMatchObject({ billingType: 'PIX', value: 500, cycle: 'MONTHLY' });
    expect((await amb.req('POST', `/financeiro/contratos/${k}/assinatura`, { forma: 'pix', primeiroVencimento: somar(hoje, 10) }, helena)).status).toBe(400);
    const mensais = async () => ((await amb.req('GET', `/financeiro/lancamentos?pessoaId=${cliente}`, undefined, helena)).corpo as { id: string; descricao: string; situacao: string; cobranca: { status: string } | null }[])
      .filter((l) => l.descricao.startsWith('Mensalidade E2E'));
    expect((await mensais())).toEqual([expect.objectContaining({ situacao: 'aberto', cobranca: expect.objectContaining({ status: 'pendente' }) })]);
    // O Asaas gera a do mês seguinte; a primeira é paga.
    const primeira = [...amb.asaasCobrancas.values()].find((c) => c.subscription === a.corpo.assinatura)!;
    amb.asaasCobrancas.set('pay_e2e_mes2', { id: 'pay_e2e_mes2', subscription: a.corpo.assinatura, billingType: 'PIX', value: 500, dueDate: somar(hoje, 40), status: 'PENDING' });
    // A rotina automática pode importar antes da chamada manual: o que importa é a do mês 2 aparecer.
    expect((await amb.req('POST', '/financeiro/assinaturas/atualizar', {}, helena)).status).toBe(200);
    expect(await mensais()).toHaveLength(2);
    Object.assign(primeira, { status: 'RECEIVED', paymentDate: hoje, billingType: 'PIX' });
    await amb.req('POST', '/financeiro/cobrancas/atualizar', {}, helena);
    expect((await mensais()).map((l) => l.situacao).sort()).toEqual(['aberto', 'pago']);
    expect((await amb.req('DELETE', `/financeiro/contratos/${k}/assinatura`, undefined, helena)).status).toBe(200);
    expect(amb.asaasAssinaturas.get(a.corpo.assinatura)!.status).toBe('INACTIVE');
  });

  it('adiantamento do cliente: depósito, quita reembolso com o saldo, não fica negativo e desfaz', async () => {
    await amb.req('POST', '/financeiro/lancamentos', { natureza: 'despesa', categoria: 'custas', descricao: 'Custas iniciais E2E', valor: 300, vencimento: hoje, pessoaId: cliente, processoId: processo, reembolsavel: true, jaPago: true, formaPagamento: 'pix' }, helena);
    expect((await amb.req('POST', '/financeiro/adiantamentos', { pessoaId: cliente, tipo: 'devolucao', valor: 10, data: hoje }, helena)).corpo.message).toMatch(/maior que o saldo/);
    const dep = (await amb.req('POST', '/financeiro/adiantamentos', { pessoaId: cliente, tipo: 'deposito', valor: '500', data: hoje, forma: 'pix' }, helena)).corpo;
    expect(dep.saldo).toBe(500);
    let conta = (await amb.req('GET', `/financeiro/adiantamentos/${cliente}`, undefined, helena)).corpo;
    const reembolso = conta.reembolsos.find((r: { descricao: string }) => r.descricao.includes('Custas iniciais E2E'));
    expect(reembolso).toBeTruthy();
    const uso = (await amb.req('POST', '/financeiro/adiantamentos/usar', { lancamentoId: reembolso.id }, helena)).corpo;
    expect(uso.saldo).toBe(200);
    const l = (await amb.req('GET', `/financeiro/lancamentos?pessoaId=${cliente}`, undefined, helena)).corpo.find((x: { id: string }) => x.id === reembolso.id);
    expect(l).toMatchObject({ situacao: 'pago', forma_pagamento: 'adiantamento' });
    expect((await amb.req('POST', `/financeiro/adiantamentos/${dep.id}/cancelar`, {}, helena)).corpo.message).toMatch(/já foi usada/);
    await amb.req('POST', `/financeiro/adiantamentos/${uso.id}/cancelar`, {}, helena);
    conta = (await amb.req('GET', `/financeiro/adiantamentos/${cliente}`, undefined, helena)).corpo;
    expect(conta.saldo).toBe(500);
    expect(conta.reembolsos.some((r: { id: string }) => r.id === reembolso.id)).toBe(true);
    expect((await amb.req('GET', '/financeiro/adiantamentos', undefined, helena)).corpo.find((s: { pessoa_id: string }) => s.pessoa_id === cliente).saldo).toBe('500.00');
  });
});

describe('clientes e atendimento (segunda rodada)', () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1').toString('base64');
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const cpfNovo = () => {
    const base = Array.from({ length: 9 }, (_, i) => (i * 3 + Math.floor(Date.now() / 7)) % 10);
    const dv = (ns: number[]) => { const r = (ns.reduce((s, n, i) => s + n * (ns.length + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r; };
    return [...base, dv(base), dv([...base, dv(base)])].join('');
  };
  let cliente = '';
  let portalToken = '';

  it('pré-cadastro pelo link: o cliente preenche e anexa; o escritório aprova e vira cliente com os documentos', async () => {
    const g = (await amb.req('POST', '/pre-cadastros', { nome: 'Paula Pré-Cadastro' }, luisa)).corpo;
    expect(g.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect((await amb.req('GET', '/publico/pre-cadastro/token-que-nao-existe-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
    expect((await amb.req('GET', `/publico/pre-cadastro/${g.token}`)).corpo).toMatchObject({ nome: 'Paula Pré-Cadastro', enviado: false });
    const dados = { nome: 'Paula Pré-Cadastro Souza', documento: cpfNovo(), email: 'paula@cliente.test', whatsapp: '(31) 97777-2222', profissao: 'Engenheira', cidade: 'Belo Horizonte', uf: 'MG' };
    expect((await amb.req('POST', `/publico/pre-cadastro/${g.token}`, dados)).corpo.message).toMatch(/autoriza/);
    expect((await amb.req('POST', `/publico/pre-cadastro/${g.token}`, { ...dados, documento: '123.456.789-00', aceite: true })).status).toBe(400);
    expect((await amb.req('POST', `/publico/pre-cadastro/${g.token}`, { ...dados, aceite: true, arquivos: [{ arquivoNome: 'virus.exe', mime: 'application/x-msdownload', arquivoBase64: 'AAAA' }] })).status).toBe(400);
    const env = await amb.req('POST', `/publico/pre-cadastro/${g.token}`, { ...dados, aceite: true, arquivos: [{ arquivoNome: 'rg.pdf', mime: 'application/pdf', arquivoBase64: pdf }] });
    expect(env.status).toBe(201);
    expect((await amb.req('POST', `/publico/pre-cadastro/${g.token}`, { ...dados, aceite: true })).status).toBe(400);
    const lista = (await amb.req('GET', '/pre-cadastros?status=enviado', undefined, luisa)).corpo as { id: string; nome_enviado: string; arquivos: number }[];
    expect(lista.find((p) => p.id === g.id)).toMatchObject({ nome_enviado: 'Paula Pré-Cadastro Souza', arquivos: 1 });
    expect((await amb.req('GET', `/pre-cadastros/${g.id}`, undefined, luisa)).corpo.dados).toMatchObject({ profissao: 'Engenheira' });
    const ap = (await amb.req('POST', `/pre-cadastros/${g.id}/aprovar`, {}, luisa)).corpo;
    cliente = ap.pessoaId;
    expect(ap.documentos).toBe(1);
    const ficha = (await amb.req('GET', `/clientes/${cliente}`, undefined, luisa)).corpo;
    expect(ficha).toMatchObject({ nome: 'Paula Pré-Cadastro Souza', profissao: 'Engenheira', email: 'paula@cliente.test' });
    expect(ficha.documentos.map((d: { nome_arquivo: string }) => d.nome_arquivo)).toContain('rg.pdf');
    expect((await amb.req('POST', `/pre-cadastros/${g.id}/aprovar`, {}, luisa)).status).toBe(400);
  });

  it('portal: o cliente manda mensagem e documento; o escritório lê e responde', async () => {
    portalToken = (await amb.req('POST', `/clientes/${cliente}/portal`, { validadeDias: 30 }, luisa)).corpo.token;
    expect((await amb.req('POST', `/portal/${portalToken}/mensagens`, { texto: 'Bom dia, enviei o comprovante de residência.' })).status).toBe(201);
    expect((await amb.req('POST', `/portal/${portalToken}/documentos`, { arquivoNome: 'comprovante.pdf', mime: 'application/pdf', arquivoBase64: pdf, descricao: 'Comprovante de residência' })).status).toBe(201);
    expect((await amb.req('POST', `/portal/${portalToken}/mensagens`, { texto: 'x', processoId: DEMO.procMarcos })).status).toBe(404);
    const naoLidas = (await amb.req('GET', '/mensagens/nao-lidas', undefined, luisa)).corpo as { pessoa_id: string; quantidade: number }[];
    expect(naoLidas.find((m) => m.pessoa_id === cliente)).toMatchObject({ quantidade: 1 });
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'documento_cliente')).toBe(true);
    const r = await amb.req('POST', `/clientes/${cliente}/mensagens`, { texto: 'Recebemos, obrigado!', canais: 'portal,email' }, luisa);
    expect(r.corpo.canais.find((c: { canal: string }) => c.canal === 'portal')).toMatchObject({ ok: true });
    const conversa = (await amb.req('GET', `/portal/${portalToken}/conversa`)).corpo;
    expect(conversa.mensagens.map((m: { direcao: string; texto: string }) => `${m.direcao}:${m.texto}`)).toEqual(
      expect.arrayContaining(['saida:Recebemos, obrigado!', 'entrada:Bom dia, enviei o comprovante de residência.']));
    expect(conversa.enviados.map((d: { nome: string }) => d.nome)).toContain('comprovante.pdf');
    expect(((await amb.req('GET', '/mensagens/nao-lidas', undefined, luisa)).corpo as { pessoa_id: string }[]).some((m) => m.pessoa_id === cliente)).toBe(false);
  });

  it('WhatsApp: o aviso da Meta só entra com a assinatura certa e vira mensagem do cliente', async () => {
    expect((await amb.req('PUT', '/whatsapp/recebimento', { appSecret: 'segredo-do-app-e2e', verifyToken: 'verificacao-e2e-123456' }, luisa)).status).toBe(403);
    const cfg = (await amb.req('PUT', '/whatsapp/recebimento', { appSecret: 'segredo-do-app-e2e', verifyToken: 'verificacao-e2e-123456' }, helena)).corpo;
    expect(cfg.caminho).toBe(`/publico/whatsapp/${DEMO.escritorio}`);
    const v = await fetch(`${amb.api}${cfg.caminho}?hub.mode=subscribe&hub.verify_token=verificacao-e2e-123456&hub.challenge=desafio42`);
    expect(await v.text()).toBe('desafio42');
    expect((await fetch(`${amb.api}${cfg.caminho}?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=x`)).status).toBe(403);
    const corpo = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ id: 'wamid.E2E1', from: '5531977772222', type: 'text', text: { body: 'Oi, tenho uma dúvida sobre o processo' } }] } }] }] });
    const { createHmac } = await import('node:crypto');
    const assinar = (s: string) => `sha256=${createHmac('sha256', s).update(corpo).digest('hex')}`;
    const ruim = await fetch(`${amb.api}${cfg.caminho}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar('outro') }, body: corpo });
    expect(ruim.status).toBe(403);
    const ok = await fetch(`${amb.api}${cfg.caminho}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar('segredo-do-app-e2e') }, body: corpo });
    expect(await ok.json()).toEqual({ recebidas: 1 });
    await fetch(`${amb.api}${cfg.caminho}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': assinar('segredo-do-app-e2e') }, body: corpo });
    const msgs = (await amb.req('GET', `/clientes/${cliente}/mensagens`, undefined, luisa)).corpo.itens as { canal: string; direcao: string; texto: string }[];
    expect(msgs.filter((m) => m.canal === 'whatsapp' && m.direcao === 'entrada')).toEqual([expect.objectContaining({ texto: 'Oi, tenho uma dúvida sobre o processo' })]);
    // Dentro de 24h da mensagem do cliente, a resposta vai como texto livre.
    const antes = amb.whatsappMensagens.length;
    await amb.req('POST', `/clientes/${cliente}/mensagens`, { texto: 'Olá! Pode perguntar.', canais: 'whatsapp' }, luisa);
    expect(amb.whatsappMensagens.slice(antes)[0]!.corpo).toMatchObject({ type: 'text', to: '5531977772222', text: { body: 'Olá! Pode perguntar.' } });
  });

  it('aviso de andamento importante: rascunho automático, aprovação do advogado e envio ao portal', async () => {
    const numero = cnj(9981);
    const processo = (await amb.req('POST', '/processos', { numeroCnj: numero, clienteId: cliente, responsavelId: DEMO.luisa }, luisa)).corpo.id;
    const agora = new Date().toISOString();
    amb.datajudProcessos.set(numero, [{ grau: 'G1', classe: { codigo: 7, nome: 'Procedimento Comum Cível' }, orgaoJulgador: { codigo: 1, nome: '1ª Vara Cível' },
      movimentos: [{ codigo: 219, nome: 'Julgado procedente o pedido', dataHora: agora }, { codigo: 51, nome: 'Conclusos para despacho', dataHora: agora }] }]);
    await amb.req('POST', `/processos/${processo}/andamentos`, undefined, luisa);
    expect((await amb.req('POST', '/avisos-cliente/verificar', {}, luisa)).corpo.novos).toBeGreaterThanOrEqual(1);
    const avisos = (await amb.req('GET', `/avisos-cliente?processoId=${processo}`, undefined, luisa)).corpo as { id: string; marco: string; texto: string; pedir_avaliacao: boolean }[];
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ marco: 'sentenca', pedir_avaliacao: true });
    expect(avisos[0]!.texto).toContain('Saiu a sentença');
    const texto = `${avisos[0]!.texto}\n\nVamos ligar amanhã para explicar.`;
    expect((await amb.req('POST', `/avisos-cliente/${avisos[0]!.id}/enviar`, { texto, canais: 'portal', pedirAvaliacao: false }, luisa)).status).toBe(201);
    expect((await amb.req('POST', `/avisos-cliente/${avisos[0]!.id}/descartar`, {}, luisa)).status).toBe(400);
    const conversa = (await amb.req('GET', `/portal/${portalToken}/conversa`)).corpo.mensagens as { texto: string }[];
    expect(conversa.some((m) => m.texto.includes('Vamos ligar amanhã'))).toBe(true);
    expect((await amb.req('POST', '/avisos-cliente/verificar', {}, luisa)).corpo.novos).toBe(0);
  });

  it('pesquisa de satisfação: link de uso único, nota baixa avisa quem cuida do cliente e entra no NPS', async () => {
    const r = (await amb.req('POST', `/clientes/${cliente}/nps`, { canais: 'portal' }, luisa)).corpo;
    const token = String(r.link).split('/avaliar/')[1]!;
    expect((await amb.req('POST', `/clientes/${cliente}/nps`, { canais: 'portal' }, luisa)).status).toBe(400);
    expect((await amb.req('GET', `/publico/avaliacao/${token}`)).corpo).toMatchObject({ respondida: false });
    expect((await amb.req('POST', `/publico/avaliacao/${token}`, { nota: 11 })).status).toBe(400);
    expect((await amb.req('POST', `/publico/avaliacao/${token}`, { nota: 4, comentario: 'Demoraram a responder.' })).status).toBe(200);
    expect((await amb.req('POST', `/publico/avaliacao/${token}`, { nota: 10 })).status).toBe(400);
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'nps_detrator' && a.nivel === 'alto')).toBe(true);
    const nps = (await amb.req('GET', '/nps', undefined, luisa)).corpo;
    expect(nps.total).toBeGreaterThanOrEqual(1);
    expect(nps.respostas[0]).toMatchObject({ nota: 4, comentario: 'Demoraram a responder.' });
  });

  it('aniversários e datas importantes', async () => {
    const daqui2 = new Date(Date.parse(`${hoje}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
    await amb.req('PATCH', `/clientes/${cliente}`, { nascimento: `1990${daqui2.slice(4)}` }, luisa);
    await amb.req('POST', `/clientes/${cliente}/datas`, { titulo: 'Casamento', data: `2015${daqui2.slice(4)}` }, luisa);
    const lista = ((await amb.req('GET', '/aniversariantes?dias=5', undefined, luisa)).corpo as { pessoa_id: string; titulo: string; dias: number; idade: number | null }[])
      .filter((l) => l.pessoa_id === cliente);
    expect(lista.map((l) => `${l.titulo}:${l.dias}`).sort()).toEqual(['Aniversário:2', 'Casamento:2']);
    expect(lista.find((l) => l.titulo === 'Aniversário')!.idade).toBe(Number(daqui2.slice(0, 4)) - 1990);
  });

  it('página do escritório: contato vira lead e o cliente marca horário livre na agenda do advogado', async () => {
    expect((await amb.req('PUT', '/pagina-publica', { ativa: true, slug: 'Demo E2E' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/pagina-publica', { ativa: true, slug: 'demo-e2e', apresentacao: 'Advocacia cível e trabalhista.' }, luisa)).status).toBe(403);
    await amb.req('PUT', '/pagina-publica', { ativa: true, slug: 'demo-e2e', apresentacao: 'Advocacia cível e trabalhista.' }, helena);
    await amb.req('PUT', '/agenda-publica/minha', { ativa: true, diasSemana: '0,1,2,3,4,5,6', horaInicio: '08:00', horaFim: '20:00', duracaoMin: 60, antecedenciaHoras: 0, janelaDias: 3 }, luisa);
    const pagina = (await amb.req('GET', '/publico/escritorio/demo-e2e')).corpo;
    expect(pagina).toMatchObject({ apresentacao: 'Advocacia cível e trabalhista.' });
    expect(pagina.advogados.map((a: { id: string }) => a.id)).toContain(DEMO.luisa);
    const h = (await amb.req('GET', `/publico/escritorio/demo-e2e/horarios?usuario=${DEMO.luisa}`)).corpo;
    expect(h.horarios.length).toBeGreaterThan(0);
    const horario = h.horarios[h.horarios.length - 1];
    const dados = { usuarioId: DEMO.luisa, horario, nome: 'Rodrigo Interessado', email: 'rodrigo@lead.test', assunto: 'Revisão de contrato de aluguel', aceite: true };
    const ag = await amb.req('POST', '/publico/escritorio/demo-e2e/agendar', dados);
    expect(ag.corpo).toMatchObject({ ok: true, advogado: 'Luísa Martins' });
    expect((await amb.req('GET', `/publico/escritorio/demo-e2e/horarios?usuario=${DEMO.luisa}`)).corpo.horarios).not.toContain(horario);
    expect((await amb.req('POST', '/publico/escritorio/demo-e2e/agendar', dados)).corpo.message).toMatch(/ocupado/);
    expect((await amb.req('POST', '/publico/escritorio/demo-e2e/contato', { nome: 'Robô', email: 'x@y.z', mensagem: 'spam', aceite: true, site: 'http://spam' })).status).toBe(400);
    expect((await amb.req('POST', '/publico/escritorio/demo-e2e/contato', { nome: 'Carla Contato', email: 'carla@lead.test', mensagem: 'Fui demitida sem justa causa.', area: 'trabalhista' })).corpo.message).toMatch(/autoriza/);
    expect((await amb.req('POST', '/publico/escritorio/demo-e2e/contato', { nome: 'Carla Contato', email: 'carla@lead.test', mensagem: 'Fui demitida sem justa causa.', area: 'trabalhista', aceite: true })).status).toBe(201);
    const funil = (await amb.req('GET', '/funil', undefined, helena)).corpo.itens as { pessoa: string; origem: string; area: string | null }[];
    expect(funil.filter((o) => o.origem === 'site').map((o) => o.pessoa)).toEqual(expect.arrayContaining(['Rodrigo Interessado', 'Carla Contato']));
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'agendamento_site')).toBe(true);
    expect((await amb.req('GET', '/publico/escritorio/nao-existe')).status).toBe(404);
  });

  it('conflito de interesses ao cadastrar: cliente que já é parte contrária gera alerta para a gestão', async () => {
    const r = (await amb.req('POST', '/clientes', { nome: 'Empresa Ré Ltda' }, luisa)).corpo;
    expect(r.conflito.length).toBeGreaterThanOrEqual(1);
    expect((await alertasDe(helena)).some((a) => a.tipo === 'conflito_interesses')).toBe(true);
  });

  it('atendimento gravado: só com consentimento; a transcrição fica no atendimento e na busca', async () => {
    const audio = Buffer.from('1A45DFA3 audio de teste').toString('base64');
    const base = { resumo: 'Reunião sobre a sentença', canal: 'videochamada', transcricao: 'Cliente perguntou sobre o recurso de apelação.', arquivoBase64: audio, mime: 'audio/webm' };
    expect((await amb.req('POST', `/clientes/${cliente}/atendimentos/gravacao`, base, luisa)).corpo.message).toMatch(/concordou/);
    const r = (await amb.req('POST', `/clientes/${cliente}/atendimentos/gravacao`, { ...base, consentimento: true, comoConsentiu: 'verbal_gravado' }, luisa)).corpo;
    expect(r.documentoId).toBeTruthy();
    const ficha = (await amb.req('GET', `/clientes/${cliente}`, undefined, luisa)).corpo;
    expect(ficha.atendimentos.some((a: { resumo: string }) => a.resumo === 'Reunião sobre a sentença')).toBe(true);
    const busca = (await amb.req('GET', '/documentos/busca?q=apelação', undefined, luisa)).corpo.resultados as { id: string }[];
    expect(busca.some((d) => d.id === r.documentoId)).toBe(true);
  });
});

describe('equipe e gestão (segunda rodada)', () => {
  const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const somar = (iso: string, d: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
  const br = (iso: string) => iso.split('-').reverse().join('/');
  const sufixo = Date.now().toString(36);
  let bia = '';
  let caio = '';
  let tokenBia = '';

  /** ZIP sem compressão, com o CRC do próprio Node. */
  const zip = (arquivos: [string, Buffer][]) => {
    const locais: Buffer[] = [];
    const centrais: Buffer[] = [];
    let pos = 0;
    for (const [nome, dados] of arquivos) {
      const n = Buffer.from(nome, 'utf8');
      const crc = zlib.crc32(dados);
      const l = Buffer.alloc(30);
      l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x0800, 6); l.writeUInt32LE(crc, 14);
      l.writeUInt32LE(dados.length, 18); l.writeUInt32LE(dados.length, 22); l.writeUInt16LE(n.length, 26);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt32LE(crc, 16);
      c.writeUInt32LE(dados.length, 20); c.writeUInt32LE(dados.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(pos, 42);
      locais.push(l, n, dados);
      centrais.push(c, n);
      pos += 30 + n.length + dados.length;
    }
    const central = Buffer.concat(centrais);
    const fim = Buffer.alloc(22);
    fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
    fim.writeUInt32LE(central.length, 12); fim.writeUInt32LE(pos, 16);
    return Buffer.concat([...locais, central, fim]);
  };

  it('preparo: duas pessoas novas na equipe', async () => {
    bia = (await amb.req('POST', '/usuarios', { nome: 'Bia Equipe', email: `bia.${sufixo}@demo.sciadv.test`, papel: 'associado', senha: 'Senha-Forte-2026!' }, helena)).corpo.id;
    caio = (await amb.req('POST', '/usuarios', { nome: 'Caio Equipe', email: `caio.${sufixo}@demo.sciadv.test`, papel: 'associado', senha: 'Senha-Forte-2026!' }, helena)).corpo.id;
    expect(bia && caio).toBeTruthy();
    tokenBia = await amb.entrar(`bia.${sufixo}@demo.sciadv.test`, 'Senha-Forte-2026!');
  });

  it('ausência: o que é atribuído vai para o substituto; o que já estava pode ser redistribuído; sem substituto, a gestão é avisada', async () => {
    const tipos = (await amb.req('GET', '/tipos-prazo', undefined, helena)).corpo as { id: string; codigo: string }[];
    const tipo = tipos.find((t) => t.codigo === 'manifestacao') ?? tipos[0]!;
    const prazoAntes = (await amb.req('POST', '/prazos', { processoId: DEMO.procHorizonte, tipoPrazoId: tipo.id, descricao: 'Prazo antes das férias E2E', quantidade: 2,
      unidade: 'dias_corridos', dataDisponibilizacao: hoje, responsavelId: bia }, helena)).corpo;
    expect(prazoAntes.id).toBeTruthy();
    expect((await amb.req('POST', '/ausencias', { usuarioId: bia, inicio: hoje, fim: somar(hoje, 10), motivo: 'ferias', substitutoId: caio }, luisa)).status).toBe(403);
    const aus = (await amb.req('POST', '/ausencias', { usuarioId: bia, inicio: hoje, fim: somar(hoje, 10), motivo: 'ferias', substitutoId: caio }, helena)).corpo;
    expect((await amb.req('POST', '/ausencias', { usuarioId: bia, inicio: somar(hoje, 2), fim: somar(hoje, 3) }, helena)).corpo.message).toMatch(/Já há uma ausência/);
    const t = (await amb.req('POST', '/tarefas', { titulo: 'Tarefa durante as férias E2E', responsavelId: bia }, helena)).corpo;
    const tarefa = ((await amb.req('GET', '/tarefas?escopo=todas', undefined, helena)).corpo as { id: string; responsavel_id: string }[]).find((x) => x.id === t.id);
    expect(tarefa?.responsavel_id).toBe(caio);
    const pend = (await amb.req('GET', `/ausencias/${aus.id}/pendencias`, undefined, helena)).corpo;
    expect(pend.prazos.map((p: { id: string }) => p.id)).toContain(prazoAntes.id);
    expect((await amb.req('POST', `/ausencias/${aus.id}/redistribuir`, { prazos: [prazoAntes.id] }, helena)).corpo).toMatchObject({ prazos: 1 });
    const lista = (await amb.req('GET', '/ausencias', undefined, helena)).corpo.itens as { id: string; fora_hoje: boolean; substituto: string }[];
    expect(lista.find((a) => a.id === aus.id)).toMatchObject({ fora_hoje: true, substituto: 'Caio Equipe' });
    // Sem substituto: segue para quem está fora, mas a gestão fica sabendo.
    await amb.req('POST', `/ausencias/${aus.id}/cancelar`, {}, helena);
    const aus2 = (await amb.req('POST', '/ausencias', { usuarioId: bia, inicio: hoje, fim: somar(hoje, 1), motivo: 'curso' }, tokenBia)).corpo;
    expect(aus2.id).toBeTruthy();
    await amb.req('POST', '/tarefas', { titulo: 'Tarefa sem substituto E2E', responsavelId: bia }, helena);
    expect((await alertasDe(helena)).some((a) => a.tipo === 'atribuido_ausente' && a.titulo.includes('Bia Equipe'))).toBe(true);
    await amb.req('POST', `/ausencias/${aus2.id}/cancelar`, {}, tokenBia);
  });

  it('produtividade: a gestão vê a equipe; cada um vê só os próprios números', async () => {
    const g = (await amb.req('GET', '/equipe/produtividade', undefined, helena)).corpo;
    expect(g.todos).toBe(true);
    expect(g.pessoas.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([bia, caio, DEMO.luisa]));
    expect(g.pessoas.find((p: { id: string }) => p.id === caio).carga_tarefas).toBeGreaterThanOrEqual(1);
    const proprio = (await amb.req('GET', '/equipe/produtividade', undefined, tokenBia)).corpo;
    expect(proprio).toMatchObject({ todos: false });
    expect(proprio.pessoas.map((p: { id: string }) => p.id)).toEqual([bia]);
  });

  it('carteira por área e correspondente externo: cada um vê só o que é dele', async () => {
    const todos = (await amb.req('GET', '/processos?status=todos', undefined, tokenBia)).corpo as { id: string; area: string | null }[];
    expect(todos.length).toBeGreaterThan(1);
    expect((await amb.req('PATCH', `/usuarios/${bia}`, { areas: 'astrologia' }, helena)).status).toBe(400);
    await amb.req('PATCH', `/usuarios/${bia}`, { areas: 'trabalhista' }, helena);
    const tokenBia2 = await amb.entrar(`bia.${sufixo}@demo.sciadv.test`, 'Senha-Forte-2026!');
    const trab = (await amb.req('GET', '/processos?status=todos', undefined, tokenBia2)).corpo as { id: string; area: string | null }[];
    expect(trab.length).toBeLessThan(todos.length);
    expect(trab.every((p) => p.area === 'trabalhista' || p.area === null)).toBe(true);
    const fora = todos.find((p) => p.area && p.area !== 'trabalhista')!;
    expect((await amb.req('GET', `/processos/${fora.id}`, undefined, tokenBia2)).status).toBe(404);

    expect((await amb.req('PATCH', `/usuarios/${DEMO.rafael}`, { externo: true }, helena)).corpo.message).toMatch(/não pode ser sócio nem coordenador/);
    await amb.req('PATCH', `/usuarios/${bia}`, { areas: '', externo: true }, helena);
    const proc = (await amb.req('POST', '/processos', { numeroCnj: cnj(9993), cliente: 'Cliente do Correspondente', responsavelId: bia }, helena)).corpo.id;
    const tokenBia3 = await amb.entrar(`bia.${sufixo}@demo.sciadv.test`, 'Senha-Forte-2026!');
    expect(((await amb.req('GET', '/processos?status=todos', undefined, tokenBia3)).corpo as { id: string }[]).map((p) => p.id)).toEqual([proc]);
    expect(((await amb.req('GET', '/clientes', undefined, tokenBia3)).corpo as { nome: string }[]).map((c) => c.nome)).toEqual(['Cliente do Correspondente']);
    expect(((await amb.req('GET', '/intimacoes', undefined, tokenBia3)).corpo as { processo_id: string | null }[]).every((i) => i.processo_id)).toBe(true);
    await amb.req('PATCH', `/usuarios/${bia}`, { areas: '', soAtribuidos: false, externo: false }, helena);
  });

  it('treinamento: trilha do perfil e o andamento da equipe', async () => {
    const t = (await amb.req('GET', '/treinamento', undefined, tokenBia)).corpo;
    expect(t).toMatchObject({ perfil: 'associado', concluidos: 0 });
    expect((await amb.req('POST', '/treinamento/nao-existe', {}, tokenBia)).status).toBe(404);
    await amb.req('POST', '/treinamento/meu-dia', {}, tokenBia);
    expect((await amb.req('GET', '/treinamento', undefined, tokenBia)).corpo.concluidos).toBe(1);
    expect(((await amb.req('GET', '/treinamento/equipe', undefined, helena)).corpo as { id: string; concluidos: number }[]).find((p) => p.id === bia)!.concluidos).toBe(1);
    expect((await amb.req('GET', '/treinamento/equipe', undefined, tokenBia)).status).toBe(403);
  });

  it('alertas no Slack: só endereço do serviço; teste e envio dos alertas altos', async () => {
    expect((await amb.req('POST', '/integracoes/chat', { tipo: 'slack', nome: 'Prazos', url: 'https://evil.example/hooks' }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/integracoes/chat', { tipo: 'slack', nome: 'Prazos', url: `${amb.siteFalso}/chat/slack` }, luisa)).status).toBe(403);
    const w = (await amb.req('POST', '/integracoes/chat', { tipo: 'slack', nome: 'Prazos', url: `${amb.siteFalso}/chat/slack`, niveis: 'critico,alto' }, helena)).corpo;
    expect(JSON.stringify((await amb.req('GET', '/integracoes/chat', undefined, helena)).corpo)).not.toContain('/chat/slack');
    const antes = amb.chatRecebidos.length;
    expect((await amb.req('POST', `/integracoes/chat/${w.id}/testar`, {}, helena)).status).toBe(200);
    // O vigia também manda os alertas pendentes a cada volta: a ordem das mensagens pode variar.
    expect(amb.chatRecebidos.slice(antes).some((m) => m.caminho === '/chat/slack' && String(m.corpo.text).includes('Teste do SciAdv'))).toBe(true);
    await amb.req('POST', '/integracoes/chat/enviar', {}, helena);
    expect(amb.chatRecebidos.slice(antes).some((m) => String(m.corpo.text).includes('Atribuído a quem está ausente'))).toBe(true);
    expect((await amb.req('POST', '/integracoes/chat/enviar', {}, helena)).corpo).toEqual({ enviados: 0 });
    await amb.req('DELETE', `/integracoes/chat/${w.id}`, undefined, helena);
  });

  it('API pública com chave: leitura, escrita só com chave de escrita, revogação', async () => {
    const leitura = (await amb.req('POST', '/integracoes/chaves', { nome: 'Painel BI' }, helena)).corpo.chave as string;
    expect(leitura).toMatch(/^sciadv_[a-z0-9]{8}_/);
    const procs = (await amb.req('GET', '/v1/processos?limite=5', undefined, leitura)).corpo;
    expect(procs.itens.length).toBeGreaterThan(0);
    expect(procs.itens[0]).toHaveProperty('numero');
    expect((await amb.req('GET', '/v1/prazos', undefined, leitura)).status).toBe(200);
    expect((await amb.req('POST', '/v1/clientes', { nome: 'Via API' }, leitura)).status).toBe(403);
    const escrita = (await amb.req('POST', '/integracoes/chaves', { nome: 'Site', escrita: true }, helena)).corpo;
    const novo = await amb.req('POST', '/v1/clientes', { nome: 'Cliente pela API E2E', email: 'api@cliente.test' }, escrita.chave);
    expect(novo.status).toBe(201);
    expect((await amb.req('POST', `/v1/clientes/${novo.corpo.id}/atendimentos`, { resumo: 'Contato pelo site' }, escrita.chave)).status).toBe(201);
    expect((await amb.req('GET', '/v1/processos', undefined, 'sciadv_aaaaaaaa_' + 'x'.repeat(40))).status).toBe(401);
    expect((await amb.req('GET', '/v1/processos', undefined, helena)).status).toBe(401);
    await amb.req('POST', `/integracoes/chaves/${escrita.id}/revogar`, {}, helena);
    expect((await amb.req('GET', '/v1/clientes', undefined, escrita.chave)).status).toBe(401);
    expect((await amb.req('GET', '/integracoes/chaves', undefined, luisa)).status).toBe(403);
  });

  it('importação de outros sistemas: processos, prazos, financeiro e documentos por pasta', async () => {
    const n1 = cnj(9994);
    const fmt = (n: string) => `${n.slice(0, 7)}-${n.slice(7, 9)}.${n.slice(9, 13)}.${n.slice(13, 14)}.${n.slice(14, 16)}.${n.slice(16)}`;
    const csv = (linhas: string[]) => Buffer.from(linhas.join('\r\n'), 'utf8').toString('base64');
    const procs = csv(['Número do Processo;Cliente;Parte Adversa;Área do Direito;Situação;Advogado Responsável',
      `${fmt(n1)};Cliente Importado Astrea;Banco Adverso S.A.;Direito do Trabalho;Em andamento;helena@demo.sciadv.test`,
      '1234567-00.2026.8.13.0024;Errado;;;;', `${fmt(n1)};Repetido;;;;`, `${fmt(cnj(9995))};Sem Dono;;;;fulano@nao.existe`]);
    const previa = (await amb.req('POST', '/importar/outros', { tipo: 'processos', arquivoNome: 'astrea.csv', arquivoBase64: procs }, helena)).corpo;
    expect(previa).toMatchObject({ total: 4, validas: 1, importadas: 0 });
    expect(previa.linhas.map((l: { erro?: string }) => l.erro ?? 'ok')).toEqual(['ok', expect.stringMatching(/CNJ inválido/), 'número repetido na planilha', expect.stringMatching(/não está na equipe/)]);
    expect((await amb.req('GET', `/processos/consulta-numero?numero=${n1}`, undefined, helena)).corpo.jaCadastrado).toBeNull();
    expect((await amb.req('POST', '/importar/outros', { tipo: 'processos', arquivoNome: 'astrea.csv', arquivoBase64: procs, confirmar: true }, helena)).corpo.importadas).toBe(1);
    const procId = (await amb.req('GET', `/processos/consulta-numero?numero=${n1}`, undefined, helena)).corpo.jaCadastrado;
    const ficha = (await amb.req('GET', `/processos/${procId}`, undefined, helena)).corpo;
    expect(ficha).toMatchObject({ area: 'trabalhista' });
    expect(ficha.partes.map((p: { nome: string }) => p.nome)).toEqual(expect.arrayContaining(['Cliente Importado Astrea', 'Banco Adverso S.A.']));

    const prazos = csv(['Processo;Descrição;Data Fatal', `${fmt(n1)};Manifestação sobre laudo;${br(somar(hoje, 15))}`, `${fmt(n1)};Antigo;01/01/2020`]);
    const rp = (await amb.req('POST', '/importar/outros', { tipo: 'prazos', arquivoNome: 'prazos.csv', arquivoBase64: prazos, confirmar: true }, helena)).corpo;
    expect(rp).toMatchObject({ importadas: 1 });
    expect(rp.linhas[1].erro).toMatch(/já vencido/);
    expect((await amb.req('GET', `/processos/${procId}`, undefined, helena)).corpo.prazos.some((p: { descricao: string }) => p.descricao === 'Manifestação sobre laudo')).toBe(true);

    const fin = csv(['Tipo;Histórico;Valor;Vencimento;Pago em;Cliente;Processo',
      `Receita;Honorários iniciais importados;R$ 2.500,00;${br(hoje)};${br(hoje)};Cliente Importado Astrea;${fmt(n1)}`,
      `Despesa;Aluguel importado;1.800,00;${br(somar(hoje, 5))};;;`]);
    expect((await amb.req('POST', '/importar/outros', { tipo: 'financeiro', arquivoNome: 'fin.csv', arquivoBase64: fin, confirmar: true }, luisa)).status).toBe(403);
    expect((await amb.req('POST', '/importar/outros', { tipo: 'financeiro', arquivoNome: 'fin.csv', arquivoBase64: fin, confirmar: true }, helena)).corpo.importadas).toBe(2);
    const lancs = (await amb.req('GET', `/financeiro/lancamentos?processoId=${procId}`, undefined, helena)).corpo as { descricao: string; situacao: string; categoria: string }[];
    expect(lancs.find((l) => l.descricao === 'Honorários iniciais importados')).toMatchObject({ situacao: 'pago', categoria: 'honorarios' });

    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1');
    const arq = zip([[`${fmt(n1)} - Cliente Importado/peticao inicial.pdf`, pdf], ['sem numero/outro.pdf', pdf], [`${fmt(n1)}/procuracao.pdf`, Buffer.from('%PDF-1.4 procuracao\n%%EOF\n', 'latin1')]]);
    const rd = (await amb.req('POST', '/importar/outros', { tipo: 'documentos', arquivoNome: 'documentos.zip', arquivoBase64: arq.toString('base64'), confirmar: true }, helena)).corpo;
    expect(rd).toMatchObject({ total: 3, importadas: 2 });
    expect((await amb.req('GET', `/processos/${procId}`, undefined, helena)).corpo.documentos.map((d: { nome_arquivo: string }) => d.nome_arquivo).sort()).toEqual(['peticao inicial.pdf', 'procuracao.pdf']);
  });

  it('filial e números consolidados do grupo; modo apresentação para a gestão', async () => {
    expect((await amb.req('POST', '/filiais', { nome: 'Filial', administrador: 'X', email: `x.${sufixo}@demo.test`, senha: 'curta' }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/filiais', { nome: 'Filial', administrador: 'X', email: `x.${sufixo}@demo.test`, senha: 'senha-filial-2026' }, luisa)).status).toBe(403);
    const f = (await amb.req('POST', '/filiais', { nome: 'Andrade & Lima Uberlândia', administrador: 'Gerente Filial', email: `filial.${sufixo}@demo.test`, senha: 'senha-filial-2026' }, helena)).corpo;
    expect(f.id).toBeTruthy();
    const cons = (await amb.req('GET', '/grupo/consolidado', undefined, helena)).corpo;
    expect(cons.escritorios).toHaveLength(2);
    expect(cons.escritorios[0]).toMatchObject({ atual: true });
    expect(cons.total.processos_ativos).toBe(cons.escritorios.reduce((s: number, e: { processos_ativos: number }) => s + e.processos_ativos, 0));
    const tokenFilial = await amb.entrar(`filial.${sufixo}@demo.test`, 'senha-filial-2026');
    expect((await amb.req('GET', '/processos?status=todos', undefined, tokenFilial)).corpo).toEqual([]);
    expect((await amb.req('GET', '/grupo/consolidado', undefined, tokenFilial)).corpo.escritorios).toHaveLength(2);

    const ap = (await amb.req('GET', '/apresentacao', undefined, helena)).corpo;
    expect(ap.processos.ativos).toBeGreaterThan(0);
    expect(ap.financeiro).not.toBeNull();
    expect((await amb.req('GET', '/apresentacao', undefined, luisa)).status).toBe(403);
  });
});

describe('validação (segunda rodada)', () => {
  it('sugestão de dentro do app: diagnóstico só com consentimento, sem nomes; o sócio vê todas; vai ao suporte', async () => {
    expect((await amb.req('POST', '/sugestoes', { tipo: 'problema', texto: 'oi' }, luisa)).status).toBe(400);
    const sem = (await amb.req('POST', '/sugestoes', { tipo: 'sugestao', texto: 'Seria bom ter atalho para o prazo de hoje.', tela: '/prazos' }, luisa)).corpo;
    expect(sem).toMatchObject({ encaminhar: true, diagnostico: null });
    const com = (await amb.req('POST', '/sugestoes', { tipo: 'problema', texto: 'A tela de documentos demorou para abrir.', tela: '/documentos', anexarDiagnostico: true, navegador: 'Teste/1.0' }, luisa)).corpo;
    expect(com.diagnostico).toMatchObject({ navegador: 'Teste/1.0', contagens: { processos: expect.any(Number) } });
    expect(JSON.stringify(com.diagnostico)).not.toMatch(/Luísa|luisa@|Helena/);
    expect(((await amb.req('GET', '/sugestoes', undefined, luisa)).corpo as { id: string }[]).map((s) => s.id).sort()).toEqual([com.id, sem.id].sort());
    expect(((await amb.req('GET', '/sugestoes', undefined, rafael)).corpo as { id: string }[]).some((s) => s.id === com.id)).toBe(false);
    expect(((await amb.req('GET', '/sugestoes', undefined, helena)).corpo as { id: string }[]).some((s) => s.id === com.id)).toBe(true);
    // Encaminhada ao destino do suporte, sem o nome de quem mandou.
    const fim = Date.now() + 10_000;
    while (!amb.chatRecebidos.some((m) => m.caminho === '/chat/feedback' && m.corpo.id === com.id) && Date.now() < fim) await new Promise((r) => setTimeout(r, 200));
    const enviado = amb.chatRecebidos.find((m) => m.caminho === '/chat/feedback' && m.corpo.id === com.id)!;
    expect(enviado.corpo).toMatchObject({ tipo: 'problema', tela: '/documentos' });
    expect(JSON.stringify(enviado.corpo)).not.toMatch(/Luísa|luisa@/);
    expect((await amb.req('POST', `/sugestoes/${com.id}/resolvida`, {}, luisa)).status).toBe(403);
    expect((await amb.req('POST', `/sugestoes/${com.id}/resolvida`, {}, helena)).status).toBe(200);
  });

  it('conferência da captura: o DJEN consultado de novo acha o que faltou, recaptura e avisa a gestão', async () => {
    const antes = amb.djenItens;
    const ontem = new Date(Date.now() - 27 * 3600_000).toISOString().slice(0, 10);
    const oab = (await amb.req('POST', '/oabs', { numero: '88888', uf: 'MG', nomeAdvogado: 'Conferência E2E' }, helena)).corpo;
    expect(oab.id).toBeTruthy();
    amb.djenItens = [{ id: 987650, numero_processo: cnj(9996), texto: 'Intimação para conferência E2E: manifeste-se em 5 dias.', data_disponibilizacao: ontem }];
    expect((await amb.req('POST', '/conferencia-captura/agora', {}, luisa)).status).toBe(403);
    const r = (await amb.req('POST', '/conferencia-captura/agora', {}, helena)).corpo;
    expect(r.djenFaltando).toBeGreaterThanOrEqual(1);
    // A captura automática da OAB nova pode chegar antes: a falta aparece em alguma das OABs conferidas.
    const lista = (await amb.req('GET', '/conferencia-captura', undefined, helena)).corpo;
    const djen = lista.itens.filter((i: { fonte: string }) => i.fonte === 'djen') as { alvo: string; esperado: number; faltando: number; detalhes: { id: string }[] }[];
    expect(djen.some((i) => i.alvo === '88888/MG' && i.esperado === 1)).toBe(true);
    expect(djen.some((i) => i.detalhes.some((d) => d.id === '987650'))).toBe(true);
    expect((await alertasDe(helena)).some((a) => a.tipo === 'conferencia_captura')).toBe(true);
    // A recaptura guardou a publicação: na próxima conferência, nada falta.
    await amb.req('POST', '/conferencia-captura/agora', {}, helena);
    const depois = (await amb.req('GET', '/conferencia-captura', undefined, helena)).corpo;
    const djen2 = depois.itens.filter((i: { fonte: string }) => i.fonte === 'djen') as { esperado: number; encontrado: number; faltando: number }[];
    expect(djen2.length).toBeGreaterThan(0);
    expect(djen2.every((i) => i.faltando === 0 && i.encontrado === i.esperado)).toBe(true);
    expect(depois.dias[0]).toHaveProperty('djen_esperado');
    amb.djenItens = antes;
  });
});

describe('convite de usuário', () => {
  it('sócia convida sem senha; código errado não entra; o certo define a senha uma única vez', async () => {
    const r = await amb.req('POST', '/usuarios', { nome: 'Convidada E2E', email: 'convidada.e2e@demo.sciadv.test', papel: 'estagiario' }, helena);
    expect(r.status).toBe(201);
    const { codigo } = r.corpo.convite as { codigo: string };
    expect(codigo).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    const equipe = (await amb.req('GET', '/equipe', undefined, helena)).corpo as { email: string; tem_senha: boolean; convite_expira_em: string | null }[];
    expect(equipe.find((p) => p.email === 'convidada.e2e@demo.sciadv.test')).toMatchObject({ tem_senha: false });
    expect(equipe.find((p) => p.email === 'convidada.e2e@demo.sciadv.test')!.convite_expira_em).not.toBeNull();
    await expect(amb.entrar('convidada.e2e@demo.sciadv.test', 'qualquer-coisa')).rejects.toThrow();

    expect((await amb.req('POST', '/auth/convite', { email: 'convidada.e2e@demo.sciadv.test', codigo: 'AAAA-BBBB', senha: 'minha-senha-1' })).status).toBe(400);
    expect((await amb.req('POST', '/auth/convite', { email: 'convidada.e2e@demo.sciadv.test', codigo, senha: 'curta' })).status).toBe(400);
    const ok = await amb.req('POST', '/auth/convite', { email: 'Convidada.E2E@demo.sciadv.test', codigo: codigo.toLowerCase().replace('-', ' '), senha: 'minha-senha-1' });
    expect(ok.status).toBe(200);
    expect((await amb.req('GET', '/auth/eu', undefined, ok.corpo.token)).corpo.nome).toBe('Convidada E2E');
    expect((await amb.req('POST', '/auth/convite', { email: 'convidada.e2e@demo.sciadv.test', codigo, senha: 'outra-senha-2' })).status).toBe(400);
    await amb.entrar('convidada.e2e@demo.sciadv.test', 'minha-senha-1');

    expect((await amb.req('POST', `/usuarios/${DEMO.pedro}/convite`, {}, luisa)).status).toBe(403);
  });
});

// Por último: criar o escritório de verdade desliga as contas de demonstração.
describe('primeiro acesso', () => {
  it('cria o escritório real uma única vez, isolado da demonstração, e desliga as contas demo', async () => {
    expect((await amb.req('GET', '/onboarding/situacao')).corpo).toEqual({ podeCriarEscritorio: true, demonstracaoAtiva: true });
    const r = await amb.req('POST', '/onboarding/escritorio', {
      escritorio: 'Silva & Souza Advocacia', nome: 'Carla Silva', email: 'carla@silvasouza.test', senha: 'senha-forte-1',
    });
    expect(r.status).toBe(201);
    const eu = (await amb.req('GET', '/auth/eu', undefined, r.corpo.token)).corpo;
    expect(eu).toMatchObject({ nome: 'Carla Silva', papel: 'socio_admin' });
    expect((await amb.req('GET', '/processos', undefined, r.corpo.token)).corpo).toEqual([]);
    expect((await amb.req('GET', '/clientes', undefined, r.corpo.token)).corpo).toEqual([]);

    expect((await amb.req('GET', '/onboarding/situacao')).corpo).toEqual({ podeCriarEscritorio: false, demonstracaoAtiva: false });
    expect((await amb.req('POST', '/onboarding/escritorio', { escritorio: 'Outro', nome: 'X', email: 'x@x.test', senha: 'senha-forte-2' })).status).toBe(403);
    await expect(amb.entrar('rafael@demo.sciadv.test')).rejects.toThrow();
    await amb.entrar('carla@silvasouza.test', 'senha-forte-1');
  });
});
