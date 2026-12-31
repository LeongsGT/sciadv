import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';

// Testes e2e de interface e uso diário (backlog 451 a 456).

prepararAmbiente('interface-uso');

describe('interface e uso diário (backlog 451 a 456)', () => {
  it('451: salva e lê a ordem e visibilidade da tela inicial, recusando esconder tudo', async () => {
    const inicial = await amb.req('GET', '/preferencias/tela-inicial', undefined, helena);
    expect(inicial.status).toBe(200);
    expect(inicial.corpo.padrao).toBe(true);
    expect((inicial.corpo.blocos as { id: string }[]).length).toBeGreaterThanOrEqual(6);

    const recusado = await amb.req('PUT', '/preferencias/tela-inicial', {
      blocos: [
        { id: 'alertas', visivel: false },
        { id: 'indicadores', visivel: false },
        { id: 'prazos', visivel: false },
        { id: 'tarefas', visivel: false },
        { id: 'audiencias', visivel: false },
        { id: 'revisao', visivel: false },
        { id: 'aniversariantes', visivel: false },
      ],
    }, helena);
    expect(recusado.status).toBe(400);

    const salvo = await amb.req('PUT', '/preferencias/tela-inicial', {
      blocos: [
        { id: 'prazos', visivel: true },
        { id: 'audiencias', visivel: true },
        { id: 'aniversariantes', visivel: false },
      ],
    }, helena);
    expect(salvo.status).toBe(200);
    expect(salvo.corpo.padrao).toBe(false);
    expect((salvo.corpo.blocos as { id: string; visivel: boolean }[])[0]).toEqual({ id: 'prazos', visivel: true });

    const rele = await amb.req('GET', '/preferencias/tela-inicial', undefined, helena);
    expect(rele.status).toBe(200);
    expect(rele.corpo.padrao).toBe(false);
    const blocos = rele.corpo.blocos as { id: string; visivel: boolean }[];
    expect(blocos[0]!.id).toBe('prazos');
    expect(blocos.find((b) => b.id === 'aniversariantes')?.visivel).toBe(false);
  });

  it('452: filtros salvos e favoritos funcionam em qualquer lista e lembram o último filtro por pessoa', async () => {
    const salvo = await amb.req('POST', '/filtros', {
      tela: 'clientes',
      nome: 'Inativos da carteira',
      consulta: 'inativos=sim',
      favorito: true,
    }, helena);
    expect(salvo.status).toBe(201);
    const id = salvo.corpo.id as string;

    const lista = await amb.req('GET', '/filtros?tela=clientes', undefined, helena);
    expect(lista.status).toBe(200);
    const itens = lista.corpo as { id: string; favorito: boolean; tela: string }[];
    expect(itens.some((f) => f.id === id && f.favorito && f.tela === 'clientes')).toBe(true);

    const desfav = await amb.req('PATCH', `/filtros/${id}/favorito`, {}, helena);
    expect(desfav.status).toBe(200);
    expect(desfav.corpo.favorito).toBe(false);

    const gravarUltimo = await amb.req('PUT', '/filtros/ultimo', {
      tela: 'prazos',
      consulta: 'filtro=vencidos',
    }, helena);
    expect(gravarUltimo.status).toBe(200);

    const lerUltimo = await amb.req('GET', '/filtros/ultimo?tela=prazos', undefined, helena);
    expect(lerUltimo.status).toBe(200);
    expect(lerUltimo.corpo.consulta).toBe('filtro=vencidos');

    // Outra pessoa não herda o último filtro da Helena.
    const outro = await amb.req('GET', '/filtros/ultimo?tela=prazos', undefined, luisa);
    expect(outro.status).toBe(200);
    expect(outro.corpo.consulta).toBeNull();
  });

  it('454 e 453: edição em massa simula antes, aplica em lote e desfaz restaurando estado anterior', async () => {
    const antes = await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena);
    expect(antes.status).toBe(200);
    const faseOriginal = (antes.corpo.fase as string | null) ?? null;
    const tagsOriginais = (antes.corpo.tags as string[] | null) ?? [];

    // 1. Simulação não altera nada no banco.
    const sim = await amb.req('POST', '/processos/em-massa', {
      ids: [DEMO.procHorizonte],
      fase: 'Instrução em massa',
      adicionarEtiquetas: ['lote-454'],
      simular: true,
    }, helena);
    expect(sim.status).toBe(200);
    expect(sim.corpo.simulado).toBe(true);
    expect(sim.corpo.total).toBe(1);

    const posSim = await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena);
    expect((posSim.corpo.fase as string | null) ?? null).toBe(faseOriginal);

    // 2. Aplicação real devolve snapshot de desfazer.
    const apl = await amb.req('POST', '/processos/em-massa', {
      ids: [DEMO.procHorizonte],
      fase: 'Instrução em massa',
      adicionarEtiquetas: ['lote-454'],
      simular: false,
    }, helena);
    expect(apl.status).toBe(200);
    expect(apl.corpo.atualizados).toBe(1);
    const desfazer = apl.corpo.desfazer as { id: string; responsavel_id: string | null; fase: string | null; tags: string[]; depois?: unknown }[];
    expect(desfazer.length).toBe(1);
    // Sem o "depois" o desfazer não sabe se alguém mexeu no processo: não volta nada.
    const semDepois = await amb.req('POST', '/processos/em-massa/desfazer', { itens: desfazer.map(({ depois: _, ...resto }) => resto) }, helena);
    expect(semDepois.corpo.restaurados).toBe(0);

    const posApl = await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena);
    expect(posApl.corpo.fase).toBe('Instrução em massa');
    expect(posApl.corpo.tags as string[]).toContain('lote-454');

    // 3. Desfazer restaura exatamente a fase e as etiquetas anteriores.
    const des = await amb.req('POST', '/processos/em-massa/desfazer', { itens: desfazer }, helena);
    expect(des.status).toBe(200);
    expect(des.corpo.restaurados).toBe(1);

    const posDes = await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena);
    expect((posDes.corpo.fase as string | null) ?? null).toBe(faseOriginal);
    expect((posDes.corpo.tags as string[] | null) ?? []).toEqual(tagsOriginais);
  });

  it('455: marca do escritório (cor, cabeçalho, rodapé e logo) aparece no portal do cliente', async () => {
    const timbre = await amb.req('POST', '/timbre', {
      cabecalho: 'OAB/SP 99999 · Atendimento corporativo',
      rodape: 'Rua das Flores, 100',
      cor: '#123456',
      noPortal: true,
      nosEmails: true,
    }, helena);
    expect(timbre.status).toBe(201);

    const cli = await amb.req('POST', '/clientes', { tipo: 'fisica', nome: 'Cliente Marca Portal' }, helena);
    expect(cli.status).toBe(201);
    const link = await amb.req('POST', `/clientes/${cli.corpo.id}/portal`, { validadeDias: 7 }, helena);
    expect(link.status).toBe(201);

    const portal = await amb.req('GET', `/portal/${link.corpo.token}`);
    expect(portal.status).toBe(200);
    const esc = portal.corpo.escritorio as {
      nome: string;
      marca?: { cor: string | null; cabecalho: string | null; rodape: string | null; temLogo: boolean } | null;
    };
    expect(esc.marca?.cor).toBe('#123456');
    expect(esc.marca?.cabecalho).toContain('OAB/SP 99999');
    expect(esc.marca?.rodape).toContain('Rua das Flores');
  });

  it('456: anotações pessoais de leitura ficam isoladas por pessoa e podem ser excluídas', async () => {
    const peca = await amb.req('POST', `/processos/${DEMO.procHorizonte}/pecas`, {
      titulo: 'Contestação longa para leitura',
      tipoPeca: 'contestacao',
    }, helena);
    expect(peca.status).toBe(201);
    const pecaId = peca.corpo.id as string;

    const criada = await amb.req('POST', `/leitura/peca/${pecaId}/anotacoes`, {
      trecho: 'Preliminar de prescrição',
      nota: 'Conferir data da citação nos autos.',
    }, helena);
    expect(criada.status).toBe(201);
    const notaId = criada.corpo.id as string;

    const minhas = await amb.req('GET', `/leitura/peca/${pecaId}/anotacoes`, undefined, helena);
    expect(minhas.status).toBe(200);
    expect((minhas.corpo as { id: string }[]).some((n) => n.id === notaId)).toBe(true);

    // Outro usuário do mesmo escritório não vê as anotações pessoais da Helena.
    const outro = await amb.req('GET', `/leitura/peca/${pecaId}/anotacoes`, undefined, luisa);
    expect(outro.status).toBe(200);
    expect((outro.corpo as { id: string }[]).length).toBe(0);

    const del = await amb.req('DELETE', `/leitura/anotacoes/${notaId}`, undefined, helena);
    expect(del.status).toBe(200);
  });

  it('458: histórico pessoal registra itens abertos, isola por usuário e limpa quando pedido', async () => {
    const reg = await amb.req('POST', '/preferencias/historico', {
      tipo: 'processo',
      alvoId: DEMO.procHorizonte,
      titulo: 'Processo Horizonte',
      caminho: `/processos/${DEMO.procHorizonte}`,
      acao: 'abriu',
    }, helena);
    expect(reg.status).toBe(200);

    const listaHelena = await amb.req('GET', '/preferencias/historico', undefined, helena);
    expect(listaHelena.status).toBe(200);
    expect((listaHelena.corpo as { caminho: string }[]).some((i) => i.caminho === `/processos/${DEMO.procHorizonte}`)).toBe(true);

    // Outra pessoa não enxerga o histórico pessoal da Helena.
    const listaLuisa = await amb.req('GET', '/preferencias/historico', undefined, luisa);
    expect(listaLuisa.status).toBe(200);
    expect((listaLuisa.corpo as { caminho: string }[]).some((i) => i.caminho === `/processos/${DEMO.procHorizonte}`)).toBe(false);

    const limpar = await amb.req('DELETE', '/preferencias/historico', undefined, helena);
    expect(limpar.status).toBe(200);

    const aposLimpar = await amb.req('GET', '/preferencias/historico', undefined, helena);
    expect((aposLimpar.corpo as unknown[]).length).toBe(0);
  });

  it('463: presença simultânea mostra colegas no mesmo processo e retorna atualizado_em atual', async () => {
    const p1 = await amb.req('POST', `/processos/${DEMO.procHorizonte}/presenca`, {}, luisa);
    expect(p1.status).toBe(200);
    expect(typeof p1.corpo.atualizado_em).toBe('string');

    const p2 = await amb.req('POST', `/processos/${DEMO.procHorizonte}/presenca`, {}, helena);
    expect(p2.status).toBe(200);
    const outros = p2.corpo.outros as { usuario_nome: string }[];
    expect(outros.some((o) => o.usuario_nome.includes('Luísa'))).toBe(true);

    // A ficha do processo precisa mandar o atualizado_em: é a referência que a tela guarda ao abrir
    // para comparar com o que a batida devolve. Sem ele, a tela abria sem referência, a comparação
    // nunca acontecia e o aviso de "outra pessoa alterou" nunca aparecia para ninguém.
    const ficha = await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena);
    expect(ficha.status).toBe(200);
    expect(typeof ficha.corpo.atualizado_em).toBe('string');
    expect(String(ficha.corpo.atualizado_em).length).toBeGreaterThan(0);

    // E a referência da ficha é a mesma coisa que a batida devolve, senão o aviso dispararia sempre.
    expect(new Date(String(ficha.corpo.atualizado_em)).toISOString())
      .toBe(new Date(String(p2.corpo.atualizado_em)).toISOString());
  });
});
