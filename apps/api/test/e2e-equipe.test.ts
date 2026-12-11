import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';

// Produtividade e gestão da equipe (backlog 341 a 360): peso em pontos, meta, custo por ponto,
// bônus, o dia que cabe no dia, foco, base de conhecimento, desempenho, jornada, escala, pauta,
// carteira, aceite da delegação, saída de colaborador e quem fez o quê.
prepararAmbiente('equipe');

const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

async function esperar(condicao: () => Promise<boolean>, oQue: string, limiteMs = 25_000) {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim) {
    if (await condicao()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Esperei demais por ${oQue}.`);
}

describe('peso das tarefas em pontos (341 e 346)', () => {
  it('o escritório já começa com uma lista de tipos, e a gestão ajusta', async () => {
    const r = (await amb.req('GET', '/pontos/tipos', undefined, luisa)).corpo;
    expect(r.itens.length).toBeGreaterThanOrEqual(10);
    expect(r.itens.find((t: { nome: string }) => t.nome === 'Participar de audiência')).toMatchObject({ pontos: 80 });
    expect(r.gestao).toBe(false);
    // Associada não muda o peso: a regra do jogo é da gestão.
    expect((await amb.req('PUT', '/pontos/tipos', { nome: 'Participar de audiência', pontos: 10 }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/pontos/tipos', { nome: 'Participar de audiência', pontos: 100, minutosTipicos: 150 }, helena)).status).toBe(200);
    const depois = (await amb.req('GET', '/pontos/tipos', undefined, helena)).corpo;
    expect(depois.itens.find((t: { nome: string }) => t.nome === 'Participar de audiência')).toMatchObject({ pontos: 100, minutos_tipicos: 150 });
    expect(depois.gestao).toBe(true);
  });

  it('a tarefa guarda os pontos do tipo no momento em que foi criada', async () => {
    const tipos = (await amb.req('GET', '/pontos/tipos', undefined, helena)).corpo.itens;
    const tipo = tipos.find((t: { nome: string }) => t.nome === 'Elaborar petição simples');
    const t = (await amb.req('POST', '/tarefas', {
      titulo: 'Petição de teste dos pontos', responsavelId: DEMO.luisa, processoId: DEMO.procMarcos, tipoTarefaId: tipo.id,
    }, helena)).corpo;
    expect((await amb.req('PATCH', `/tarefas/${t.id}`, { status: 'concluida' }, luisa)).status).toBe(200);
    const placar = (await amb.req('GET', '/pontos', undefined, helena)).corpo;
    const luisaPlacar = placar.pessoas.find((p: { nome: string }) => p.nome === 'Luísa Martins');
    expect(luisaPlacar.pontos).toBeGreaterThanOrEqual(40);
    expect(luisaPlacar.tarefas).toBeGreaterThanOrEqual(1);
    // Mudar o peso do tipo não mexe no que já foi feito.
    await amb.req('PUT', '/pontos/tipos', { id: tipo.id, nome: 'Elaborar petição simples', pontos: 5 }, helena);
    const depois = (await amb.req('GET', '/pontos', undefined, helena)).corpo;
    expect(depois.pessoas.find((p: { nome: string }) => p.nome === 'Luísa Martins').pontos).toBe(luisaPlacar.pontos);
    await amb.req('PUT', '/pontos/tipos', { id: tipo.id, nome: 'Elaborar petição simples', pontos: 40, minutosTipicos: 60 }, helena);
  });

  it('o peso é comparado com o tempo apontado de verdade', async () => {
    const r = (await amb.req('GET', '/pontos/pesos', undefined, helena)).corpo;
    expect(r.itens.length).toBeGreaterThan(5);
    expect(r.itens[0]).toMatchObject({ tipo: expect.any(String), pontos: expect.any(Number), amostras: expect.any(Number) });
    // Sem amostra suficiente, nenhuma sugestão é feita.
    expect(r.itens.every((i: { amostras: number; sugestao: number | null }) => i.amostras >= 5 || i.sugestao === null)).toBe(true);
  });

  it('tipo já usado não some: desliga', async () => {
    const novo = (await amb.req('PUT', '/pontos/tipos', { nome: 'Tipo que vai sumir', pontos: 7 }, helena)).corpo;
    expect((await amb.req('DELETE', `/pontos/tipos/${novo.id}`, undefined, helena)).corpo).toMatchObject({ apagado: true });
    const usado = (await amb.req('GET', '/pontos/tipos', undefined, helena)).corpo.itens.find((t: { usos: number }) => t.usos > 0);
    expect((await amb.req('DELETE', `/pontos/tipos/${usado.id}`, undefined, helena)).corpo).toMatchObject({ desligado: true });
    await amb.req('PUT', '/pontos/tipos', { id: usado.id, nome: usado.nome, pontos: usado.pontos, ativo: true }, helena);
  });
});

describe('meta, custo e bônus (342, 343 e 345)', () => {
  it('a meta é da gestão e o placar diz o esperado até hoje', async () => {
    const mes = `${hoje().slice(0, 7)}-01`;
    expect((await amb.req('PUT', '/pontos/metas', { mes, pontos: 300, usuarioId: DEMO.luisa }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/pontos/metas', { mes, pontos: 300, usuarioId: DEMO.luisa }, helena)).status).toBe(200);
    expect((await amb.req('PUT', '/pontos/metas', { mes, pontos: 1200 }, helena)).status).toBe(200);
    const r = (await amb.req('GET', '/pontos', undefined, helena)).corpo;
    expect(r.metaEquipe).toBe(1200);
    const l = r.pessoas.find((p: { nome: string }) => p.nome === 'Luísa Martins');
    expect(l.meta).toBe(300);
    expect(['sem_meta', 'no_caminho', 'abaixo', 'acima', 'muito_abaixo', 'muito_acima']).toContain(l.situacao);
    expect(l.esperado).toBeGreaterThanOrEqual(0);
    // Quem não é da gestão só vê a si mesmo.
    const minha = (await amb.req('GET', '/pontos', undefined, luisa)).corpo;
    expect(minha.todos).toBe(false);
    expect(minha.pessoas.map((p: { nome: string }) => p.nome)).toEqual(['Luísa Martins']);
  });

  it('o custo por ponto sai das despesas pagas, e só para quem vê o financeiro', async () => {
    expect((await amb.req('GET', '/pontos/custo', undefined, luisa)).corpo.aviso).toContain('financeiro');
    const r = (await amb.req('GET', '/pontos/custo', undefined, helena)).corpo;
    expect(r.meses.length).toBe(6);
    expect(r.meses[0]).toMatchObject({ mes: expect.any(String), pontos: expect.any(Number) });
    // Mês sem pontos não vira divisão por zero.
    expect(r.meses.every((m: { pontos: number; custoPorPontoCentavos: number | null }) => m.pontos > 0 || m.custoPorPontoCentavos === null)).toBe(true);
  });

  it('o bônus é simulado antes de fechar, e fechar é do sócio', async () => {
    const periodo = { inicio: `${hoje().slice(0, 7)}-01`, fim: hoje(), totalReais: '3.000,00' };
    expect((await amb.req('POST', '/pontos/bonus', periodo, luisa)).status).toBe(400);
    const sim = (await amb.req('POST', '/pontos/bonus', periodo, helena)).corpo;
    expect(sim.simulacao).toBe(true);
    expect(sim.totalCentavos).toBe(300_000);
    expect(sim.itens.reduce((s: number, i: { valorCentavos: number }) => s + i.valorCentavos, 0)).toBe(300_000);
    expect((await amb.req('POST', '/pontos/bonus', { ...periodo, fechar: true }, rafael)).status).toBe(400);
    const fechado = (await amb.req('POST', '/pontos/bonus', { ...periodo, fechar: true, observacao: 'Bônus do mês' }, helena)).corpo;
    expect(fechado.simulacao).toBe(false);
    const lista = (await amb.req('GET', '/pontos/bonus', undefined, helena)).corpo.itens;
    expect(lista[0]).toMatchObject({ total_centavos: '300000', fechado_em: expect.any(String) });
    expect(lista[0].itens.length).toBeGreaterThan(0);
    // Quem não vê o financeiro não vê bônus de ninguém.
    expect((await amb.req('GET', '/pontos/bonus', undefined, luisa)).corpo.itens).toEqual([]);
  });
});

describe('o dia que cabe no dia e o foco (347 e 348)', () => {
  it('o dia é montado até a capacidade, e o que não cabe é dito', async () => {
    await amb.req('PUT', '/equipe/config', { pontosPorDia: 50, exigirAceite: false }, helena);
    const r = (await amb.req('GET', '/pontos/meu-dia', undefined, luisa)).corpo;
    expect(r.capacidade).toBe(50);
    expect(Array.isArray(r.cabe)).toBe(true);
    expect(r.usado).toBe(r.cabe.reduce((s: number, i: { pontos: number }) => s + i.pontos, 0));
    // O prazo atrasado ou de hoje é inadiável e entra sempre.
    expect(r.cabe.filter((i: { inadiavel: boolean }) => i.inadiavel).length).toBe(
      [...r.cabe, ...r.empurrado].filter((i: { inadiavel: boolean }) => i.inadiavel).length);
  });

  it('no foco, só o crítico interrompe', async () => {
    expect((await amb.req('GET', '/equipe/foco', undefined, luisa)).corpo.meu).toBeNull();
    const r = (await amb.req('POST', '/equipe/foco', { minutos: 45, motivo: 'Escrevendo a inicial' }, luisa)).corpo;
    expect(r.aviso).toContain('crítico');
    expect((await amb.req('GET', '/equipe/foco', undefined, luisa)).corpo.meu).toMatchObject({ motivo: 'Escrevendo a inicial' });
    // O foco é de cada um: a sócia não vê o da associada como dela.
    expect((await amb.req('GET', '/equipe/foco', undefined, helena)).corpo.meu).toBeNull();
    expect((await amb.req('DELETE', '/equipe/foco', undefined, luisa)).status).toBe(200);
    expect((await amb.req('GET', '/equipe/foco', undefined, luisa)).corpo.meu).toBeNull();
  });
});

describe('delegação com aceite (358)', () => {
  it('ligada a exigência, a tarefa espera o recebi — e volta se ninguém aceitar', async () => {
    expect((await amb.req('PUT', '/equipe/config', { pontosPorDia: 50, exigirAceite: true, aceiteHoras: 1 }, helena)).status).toBe(200);
    const t = (await amb.req('POST', '/tarefas', { titulo: 'Tarefa que espera aceite', responsavelId: DEMO.luisa }, helena)).corpo;
    const pauta = (await amb.req('GET', '/equipe/pauta', undefined, helena)).corpo;
    expect(pauta.semAceite.some((x: { id: string }) => x.id === t.id)).toBe(true);
    // Quem recebeu aceita.
    expect((await amb.req('POST', `/tarefas/${t.id}/aceitar`, {}, helena)).status).toBe(404);  // não é dela
    expect((await amb.req('POST', `/tarefas/${t.id}/aceitar`, {}, luisa)).corpo).toMatchObject({ aceita: true });
    expect((await amb.req('POST', `/tarefas/${t.id}/aceitar`, {}, luisa)).status).toBe(404);   // duas vezes não
    expect((await amb.req('GET', '/equipe/pauta', undefined, helena)).corpo.semAceite.some((x: { id: string }) => x.id === t.id)).toBe(false);
  });

  it('quem não pode pegar devolve, com o motivo, e quem delegou é avisado', async () => {
    const t = (await amb.req('POST', '/tarefas', { titulo: 'Tarefa devolvida pela equipe', responsavelId: DEMO.luisa }, helena)).corpo;
    expect((await amb.req('POST', `/tarefas/${t.id}/devolver-delegacao`, {}, luisa)).status).toBe(400);
    expect((await amb.req('POST', `/tarefas/${t.id}/devolver-delegacao`, { motivo: 'Estou em audiência a semana toda' }, luisa)).corpo)
      .toMatchObject({ devolvida: true });
    expect((await alertasDe(helena)).some((a) => a.titulo === 'Devolvida: Tarefa devolvida pela equipe')).toBe(true);
    const minhas = (await amb.req('GET', '/tarefas?escopo=todas', undefined, helena)).corpo as { id: string; responsavel: string }[];
    expect(minhas.find((x) => x.id === t.id)?.responsavel).toBe('Helena Andrade');
    await amb.req('PUT', '/equipe/config', { pontosPorDia: 50, exigirAceite: false }, helena);
  });
});

describe('conhecimento, desempenho e jornada (350, 351 e 352)', () => {
  it('a base de conhecimento é escrita pela gestão e lida por todos', async () => {
    expect((await amb.req('PUT', '/equipe/conhecimento', { titulo: 'Como protocolamos no PJe', texto: 'Passo a passo do escritório.' }, luisa)).status).toBe(403);
    const a = (await amb.req('PUT', '/equipe/conhecimento', {
      titulo: 'Como protocolamos no PJe', texto: 'Passo a passo do escritório: conferir procuração, gerar o PDF/A e anexar o comprovante.',
      etiquetas: ['protocolo', 'pje'], tela: '/processos',
    }, helena)).corpo;
    const lista = (await amb.req('GET', '/equipe/conhecimento?busca=PJe', undefined, luisa)).corpo;
    expect(lista.itens.some((x: { id: string }) => x.id === a.id)).toBe(true);
    expect(lista.gestao).toBe(false);
    expect((await amb.req('GET', `/equipe/conhecimento/${a.id}`, undefined, luisa)).corpo.texto).toContain('PDF/A');
    // Por tela: o artigo aparece onde ele serve.
    expect((await amb.req('GET', '/equipe/conhecimento?tela=/processos', undefined, luisa)).corpo.itens.length).toBeGreaterThan(0);
    expect((await amb.req('DELETE', `/equipe/conhecimento/${a.id}`, undefined, luisa)).status).toBe(403);
    expect((await amb.req('DELETE', `/equipe/conhecimento/${a.id}`, undefined, helena)).status).toBe(200);
  });

  it('a avaliação junta o que o sistema mediu, a pessoa é avisada e marca como lida', async () => {
    const r = (await amb.req('GET', '/equipe/desempenho', undefined, helena)).corpo;
    expect(r.pessoas.length).toBeGreaterThan(1);
    expect(r.pessoas[0]).toMatchObject({ pontos: expect.any(Number), prazos: expect.any(Number), devolucoes: expect.any(Number) });
    const av = await amb.req('POST', '/equipe/desempenho', {
      usuarioId: DEMO.luisa, inicio: `${hoje().slice(0, 7)}-01`, fim: hoje(), nota: 4,
      pontosFortes: 'Prazos em dia.', aMelhorar: 'Registrar as horas no dia.', combinado: 'Apontar horas até sexta.',
    }, helena);
    expect(av.status).toBe(201);
    expect(av.corpo.numeros).toMatchObject({ pontos: expect.any(Number), prazos_no_prazo: expect.any(Number) });
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'desempenho')).toBe(true);
    // A pessoa vê a dela (e marca como lida); a associada não vê a dos outros.
    const minha = (await amb.req('GET', '/equipe/desempenho', undefined, luisa)).corpo;
    expect(minha.avaliacoes.every((x: { nome: string }) => x.nome === 'Luísa Martins')).toBe(true);
    expect((await amb.req('POST', `/equipe/desempenho/${av.corpo.id}/vista`, {}, helena)).status).toBe(404);
    expect((await amb.req('POST', `/equipe/desempenho/${av.corpo.id}/vista`, {}, luisa)).status).toBe(200);
  });

  it('a jornada mostra as horas por semana contra as contratadas', async () => {
    expect((await amb.req('PATCH', `/equipe/pessoas/${DEMO.luisa}`, { horasSemana: 20 }, luisa)).status).toBe(403);
    expect((await amb.req('PATCH', `/equipe/pessoas/${DEMO.luisa}`, { horasSemana: 20, pontosPorDia: 30 }, helena)).status).toBe(200);
    const r = (await amb.req('GET', '/equipe/jornada', undefined, helena)).corpo;
    expect(Array.isArray(r.itens)).toBe(true);
    const cfg = (await amb.req('GET', '/equipe/config', undefined, helena)).corpo;
    expect(cfg.pessoas.find((p: { nome: string }) => p.nome === 'Luísa Martins')).toMatchObject({ horas_semana: 20, pontos_por_dia: 30 });
  });
});

describe('escala, pauta, carteira e saída (353, 355, 357, 359 e 360)', () => {
  it('a escala junta plantão e ausências', async () => {
    const r = (await amb.req('GET', '/equipe/escala', undefined, helena)).corpo;
    expect(Array.isArray(r.plantoes)).toBe(true);
    expect(Array.isArray(r.ausencias)).toBe(true);
  });

  it('a pauta da reunião sai do sistema', async () => {
    const r = (await amb.req('GET', '/equipe/pauta', undefined, helena)).corpo;
    expect(r).toMatchObject({
      hoje: expect.any(String), atrasados: expect.any(Array), semana: expect.any(Array),
      travadas: expect.any(Array), semDono: expect.any(Array), semAceite: expect.any(Array), carteiraEstourada: expect.any(Array),
    });
  });

  it('a carteira com teto avisa a coordenação', async () => {
    expect((await amb.req('PUT', '/equipe/config', { pontosPorDia: 50, maxProcessos: 1 }, helena)).status).toBe(200);
    await esperar(async () => (await alertasDe(helena)).some((a) => a.tipo === 'carteira'), 'o aviso de carteira acima do teto');
    const pauta = (await amb.req('GET', '/equipe/pauta', undefined, helena)).corpo;
    expect(pauta.carteiraEstourada.length).toBeGreaterThan(0);
    await amb.req('PUT', '/equipe/config', { pontosPorDia: 50, maxProcessos: '' }, helena);
  });

  it('a saída lista o que é da pessoa e passa tudo de uma vez', async () => {
    const antes = (await amb.req('GET', `/equipe/pessoas/${DEMO.luisa}/pendencias`, undefined, helena)).corpo;
    expect(antes.pessoa).toBe('Luísa Martins');
    expect(antes).toMatchObject({ processos: expect.any(Array), prazos: expect.any(Array), tarefas: expect.any(Array) });
    expect((await amb.req('POST', `/equipe/pessoas/${DEMO.luisa}/transferir`, { paraId: DEMO.luisa }, helena)).status).toBe(400);
    expect((await amb.req('POST', `/equipe/pessoas/${DEMO.luisa}/transferir`, { paraId: DEMO.rafael }, luisa)).status).toBe(403);
    const r = (await amb.req('POST', `/equipe/pessoas/${DEMO.luisa}/transferir`, { paraId: DEMO.rafael }, helena)).corpo;
    expect(r.processos + r.prazos + r.tarefas).toBeGreaterThan(0);
    const depois = (await amb.req('GET', `/equipe/pessoas/${DEMO.luisa}/pendencias`, undefined, helena)).corpo;
    expect(depois.processos).toEqual([]);
    expect(depois.prazos).toEqual([]);
    expect((await alertasDe(rafael)).some((a) => a.tipo === 'transferencia')).toBe(true);
  });

  it('quem fez o quê no processo, com a divisão sugerida', async () => {
    const r = (await amb.req('GET', `/equipe/processos/${DEMO.procMarcos}/participacao`, undefined, helena)).corpo;
    expect(Array.isArray(r.itens)).toBe(true);
    if (r.itens.length) {
      expect(r.itens[0]).toMatchObject({ nome: expect.any(String), pontos: expect.any(Number), minutos: expect.any(Number) });
      const soma = r.itens.reduce((s: number, i: { parteSugerida: number | null }) => s + (i.parteSugerida ?? 0), 0);
      expect(soma).toBeGreaterThan(95);
      expect(soma).toBeLessThan(105);
    }
  });
});

describe('conversa interna da equipe (349)', () => {
  it('lista com não lidas, resposta a uma mensagem, lido ao abrir e alerta para quem foi respondido', async () => {
    const proc = DEMO.procHorizonte;
    const m1 = (await amb.req('POST', `/conversas/processo/${proc}`, { corpo: '@Rafael, pode olhar a contestação até sexta?' }, helena)).corpo;
    expect(m1).toMatchObject({ mencoes: 1 });

    const lista = (await amb.req('GET', '/conversas', undefined, rafael)).corpo as { tipo: string; id: string; nao_lidas: number; mencoes_nao_lidas: number; ultima: string }[];
    const fio = lista.find((x) => x.tipo === 'processo' && x.id === proc)!;
    expect(fio).toMatchObject({ nao_lidas: 1, mencoes_nao_lidas: 1 });
    expect(fio.ultima).toContain('contestação');
    expect((await amb.req('GET', '/conversas/resumo', undefined, rafael)).corpo.naoLidas).toBeGreaterThanOrEqual(1);

    // Abrir marca como lido; quem escreveu não conta a própria mensagem como nova.
    const aberto = (await amb.req('GET', `/conversas/processo/${proc}`, undefined, rafael)).corpo;
    const msg = aberto.mensagens.find((x: { id: string }) => x.id === m1.id);
    expect(msg).toMatchObject({ nova: true, me_citou: true, minha: false });
    expect((await amb.req('GET', '/conversas', undefined, rafael)).corpo.find((x: { id: string }) => x.id === proc).nao_lidas).toBe(0);

    // Resposta a uma mensagem específica: o autor respondido é avisado.
    const r = await amb.req('POST', `/conversas/processo/${proc}`, { corpo: 'Olho sim, até quinta.', respondendoA: m1.id }, rafael);
    expect(r.status).toBe(201);
    await esperar(async () => (await alertasDe(helena)).some((a) => a.titulo.includes('respondeu você no processo')), 'o alerta da resposta');
    const visto = (await amb.req('GET', `/conversas/processo/${proc}`, undefined, helena)).corpo.mensagens as { id: string; respondendo_a: string | null; respondendo_a_trecho: string | null; lida_por: string[]; nova: boolean }[];
    expect(visto.find((x) => x.id === r.corpo.id)).toMatchObject({ respondendo_a: m1.id, nova: true });
    expect(visto.find((x) => x.id === r.corpo.id)!.respondendo_a_trecho).toContain('contestação');
    expect(visto.find((x) => x.id === m1.id)!.lida_por.some((n) => n.startsWith('Rafael'))).toBe(true);

    // Responder a mensagem de outra conversa, tipo desconhecido e conversa inexistente são recusados.
    const t = (await amb.req('POST', '/tarefas', { titulo: 'Conversa na tarefa E2E', responsavelId: DEMO.luisa }, helena)).corpo;
    expect((await amb.req('POST', `/conversas/tarefa/${t.id}`, { corpo: 'x', respondendoA: m1.id }, helena)).status).toBe(400);
    expect((await amb.req('GET', `/conversas/prazo/${proc}`, undefined, helena)).status).toBe(404);
    expect((await amb.req('GET', '/conversas/tarefa/00000000-0000-4000-8000-000000000000', undefined, helena)).status).toBe(404);

    // Na tarefa, a responsável vê a conversa como não lida sem ter sido citada.
    await amb.req('POST', `/conversas/tarefa/${t.id}`, { corpo: 'Anexei o rascunho.' }, helena);
    expect((await amb.req('GET', '/conversas', undefined, luisa)).corpo.find((x: { id: string }) => x.id === t.id)).toMatchObject({ tipo: 'tarefa', nao_lidas: 1, mencoes_nao_lidas: 0 });
  });
});

describe('onboarding do novo colaborador (356)', () => {
  it('acessos a liberar, primeiro caso acompanhado e o andamento visível à coordenação', async () => {
    const sufixo = Date.now().toString(36);
    const nova = (await amb.req('POST', '/usuarios', { nome: 'Nina Nova', email: `nina.${sufixo}@demo.sciadv.test`, papel: 'associado', senha: 'Senha-Forte-2026!' }, helena)).corpo.id as string;
    const tokenNina = await amb.entrar(`nina.${sufixo}@demo.sciadv.test`, 'Senha-Forte-2026!');

    // Cada um vê o próprio; a lista da equipe é da gestão.
    const propria = (await amb.req('GET', `/equipe/onboarding/${nova}`, undefined, tokenNina)).corpo;
    expect(propria.acessos.map((a: { item: string }) => a.item)).toEqual(['conta', '2fa', 'email', 'certificado', 'tribunais', 'pasta_rede', 'whatsapp']);
    expect(propria.acessos.find((a: { item: string }) => a.item === 'conta').liberado).toBe(true);
    expect(propria).toMatchObject({ acessosLiberados: 1, caso: null });
    expect((await amb.req('GET', `/equipe/onboarding/${DEMO.luisa}`, undefined, tokenNina)).status).toBe(403);
    expect((await amb.req('GET', '/equipe/onboarding', undefined, tokenNina)).status).toBe(403);

    // A gestão libera o que acontece fora do SciAdv; o que o sistema confere sozinho não se marca.
    expect((await amb.req('PUT', `/equipe/onboarding/${nova}/acessos/email`, {}, tokenNina)).status).toBe(403);
    expect((await amb.req('PUT', `/equipe/onboarding/${nova}/acessos/2fa`, {}, helena)).status).toBe(400);
    expect((await amb.req('PUT', `/equipe/onboarding/${nova}/acessos/foguete`, {}, helena)).status).toBe(404);
    const liberado = (await amb.req('PUT', `/equipe/onboarding/${nova}/acessos/email`, {}, helena)).corpo;
    expect(liberado.acessos.find((a: { item: string }) => a.item === 'email')).toMatchObject({ liberado: true, por: expect.stringContaining('Helena') });
    expect((await amb.req('PUT', `/equipe/onboarding/${nova}/acessos/email`, { liberado: false }, helena)).corpo.acessosLiberados).toBe(1);

    // Primeiro caso: um processo de verdade, acompanhado por uma colega, que recebe alerta e confirma.
    expect((await amb.req('PUT', `/equipe/onboarding/${nova}/caso`, { processoId: DEMO.procMarcos, mentorId: nova }, helena)).status).toBe(400);
    expect((await amb.req('POST', `/equipe/onboarding/${nova}/caso/concluir`, {}, helena)).status).toBe(404);
    const caso = (await amb.req('PUT', `/equipe/onboarding/${nova}/caso`, { processoId: DEMO.procMarcos, mentorId: DEMO.luisa }, helena)).corpo.caso;
    expect(caso).toMatchObject({ processo_id: DEMO.procMarcos, mentor_id: DEMO.luisa, concluido_em: null });
    expect((await alertasDe(luisa)).some((a) => a.tipo === 'onboarding_caso' && a.titulo.includes('Nina Nova'))).toBe(true);
    expect((await amb.req('GET', '/equipe/onboarding/acompanho', undefined, luisa)).corpo.map((p: { id: string }) => p.id)).toContain(nova);
    expect((await amb.req('GET', '/equipe/onboarding/acompanho', undefined, tokenNina)).corpo).toEqual([]);
    expect((await amb.req('POST', `/equipe/onboarding/${nova}/caso/concluir`, {}, tokenNina)).status).toBe(403);
    const feito = (await amb.req('POST', `/equipe/onboarding/${nova}/caso/concluir`, { nota: 'Fez a manifestação com revisão.' }, luisa)).corpo.caso;
    expect(feito.concluido_por).toContain('Lu');
    expect(feito.nota).toBe('Fez a manifestação com revisão.');
    expect((await amb.req('POST', `/equipe/onboarding/${nova}/caso/concluir`, {}, luisa)).status).toBe(400);

    const equipe = (await amb.req('GET', '/equipe/onboarding', undefined, helena)).corpo as { id: string; completo: boolean; trilha: { total: number } }[];
    const ninaNaLista = equipe.find((p) => p.id === nova)!;
    expect(ninaNaLista.completo).toBe(false);
    expect(ninaNaLista.trilha.total).toBeGreaterThan(0);
  });
});
