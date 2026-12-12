import { describe, expect, it } from 'vitest';
import { DEMO } from './ambiente.js';
import { alertasDe, amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';

// IA que trabalha (backlog 321 a 340): o copiloto com os dados do escritório e as fontes, o custo
// de cada chamada, o modelo por tarefa, a IA no servidor de casa, as regras do escritório, os
// resumos que se mantêm sozinhos, o acerto medido e o que a IA não pode fazer.
prepararAmbiente('ia');

const RESPOSTA_DO_COPILOTO = 'usando SOMENTE a tabela de dados enviada';

/**
 * A volta do copiloto que responde a pergunta. Procurar pela última chamada não serve: as rotinas do
 * vigia também falam com a IA falsa, e uma delas pode cair no meio.
 */
const chamadaDoCopiloto = () => {
  const c = amb.anthropic.filter((x) => String(x.corpo.system ?? '').includes(RESPOSTA_DO_COPILOTO)).at(-1);
  expect(c, 'a chamada do copiloto precisa estar na fila da IA falsa').toBeTruthy();
  return c!.corpo;
};

const CHAVE = 'sk-ant-api03-chave-de-teste-e2e-1234567890ABCD';

async function esperar(condicao: () => Promise<boolean>, oQue: string, limiteMs = 30_000) {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim) {
    if (await condicao()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Esperei demais por ${oQue}.`);
}

const config = (extra: Record<string, unknown> = {}) =>
  amb.req('PUT', '/ia/config', { chave: CHAVE, ativo: true, copiloto: true, ...extra }, helena);

describe('copiloto do escritório (321 e 325)', () => {
  it('sem a IA ligada, o copiloto diz que está desligado', async () => {
    expect((await amb.req('POST', '/copiloto/perguntar', { pergunta: 'quais prazos vencem?' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/ia/config', { chave: CHAVE, ativo: true }, helena)).status).toBe(200);
    const r = await amb.req('POST', '/copiloto/perguntar', { pergunta: 'quais prazos vencem?' }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('copiloto não está ligado');
  });

  it('pergunta em português vira consulta pronta, resposta e fontes para conferir', async () => {
    expect((await config()).status).toBe(200);
    const resposta = await amb.req('POST', '/copiloto/perguntar', { pergunta: 'quais prazos vencem nos próximos 30 dias?' }, helena);
    expect(resposta.status, JSON.stringify(resposta.corpo)).toBe(200);
    const r = resposta.corpo;
    expect(r.consulta).toBe('prazos_que_vencem');
    expect(r.resposta).toContain('Pelos dados do escritório');
    expect(r.linhas).toBeGreaterThan(0);
    expect(r.fontes.length).toBeGreaterThan(0);
    expect(r.fontes[0]).toMatchObject({ tipo: 'prazo', id: expect.stringMatching(/^[0-9a-f-]{36}$/), rotulo: expect.any(String) });
    // O que foi perguntado fica no histórico de quem perguntou, e não no dos outros.
    expect((await amb.req('GET', '/copiloto/historico', undefined, helena)).corpo.itens[0]).toMatchObject({ consulta: 'prazos_que_vencem' });
    expect((await amb.req('GET', '/copiloto/historico', undefined, luisa)).corpo.itens).toHaveLength(0);
  });

  it('toda consulta do catálogo roda no banco de verdade', async () => {
    await config();
    const nomes =(await amb.req('GET', '/copiloto/consultas', undefined, helena)).corpo.itens.map((i: { nome: string }) => i.nome);
    expect(nomes.length).toBeGreaterThanOrEqual(13);
    const falhas: string[] = [];
    for (const nome of nomes) {
      const r = await amb.req('POST', '/copiloto/perguntar', { pergunta: `consulta:${nome}` }, helena);
      if (r.status !== 200 || r.corpo.consulta !== nome) falhas.push(`${nome}: ${r.status} ${JSON.stringify(r.corpo).slice(0, 160)}`);
    }
    expect(falhas).toEqual([]);
  });

  it('pergunta fora do que ele sabe não vira invenção', async () => {
    const r = (await amb.req('POST', '/copiloto/perguntar', { pergunta: 'qual a capital da Austrália?' }, helena)).corpo;
    expect(r.consulta).toBeNull();
    expect(r.resposta).toContain('não consigo responder');
    expect(r.fontes).toEqual([]);
  });

  it('o copiloto não mostra a quem não vê o financeiro', async () => {
    const minhas = (await amb.req('GET', '/copiloto/consultas', undefined, luisa)).corpo;
    expect(minhas.itens.map((i: { nome: string }) => i.nome)).not.toContain('a_receber');
    expect((await amb.req('GET', '/copiloto/consultas', undefined, helena)).corpo.itens.map((i: { nome: string }) => i.nome)).toContain('a_receber');
    // Mesmo que a IA escolha a consulta do financeiro, a associada não recebe os valores.
    const r = (await amb.req('POST', '/copiloto/perguntar', { pergunta: 'o que temos a receber?' }, luisa)).corpo;
    expect(r.consulta).toBeNull();
    expect(r.resposta).not.toContain('R$');
  });

  it('o polegar da pessoa vira amostra de acerto', async () => {
    const p = (await amb.req('POST', '/copiloto/perguntar', { pergunta: 'quantos processos estão parados?' }, helena)).corpo;
    expect(p.consulta).toBe('processos_parados');
    expect((await amb.req('PATCH', `/copiloto/${p.id}`, { util: true }, helena)).corpo).toEqual({ id: p.id, util: true });
    const q = (await amb.req('GET', '/ia/qualidade', undefined, helena)).corpo;
    expect(q.itens.find((i: { recurso: string }) => i.recurso === 'copiloto')).toMatchObject({ amostras: 1, acerto: 100, confiavel: false });
  });
});

describe('custo, modelo e IA de casa (322, 323 e 324)', () => {
  it('cada chamada fica registrada por uso, pessoa e modelo', async () => {
    const custo = (await amb.req('GET', '/ia/custo', undefined, helena)).corpo;
    expect(custo.porRecurso.map((r: { recurso: string }) => r.recurso)).toEqual(expect.arrayContaining(['copiloto', 'copiloto_escolha']));
    expect(custo.porRecurso[0].rotulo).toBeTruthy();
    // Por modelo, no mês: o leve (Haiku, escolha da consulta) separado do principal (Sonnet, copiloto).
    const mes = custo.porMes[0].mes;
    const doMes = custo.porModelo.filter((m: { mes: string }) => m.mes === mes);
    expect(doMes.map((m: { modelo: string }) => m.modelo)).toEqual(expect.arrayContaining(['claude-haiku-5-5', 'claude-sonnet-5-5']));
    expect(doMes.reduce((s: number, m: { chamadas: number }) => s + m.chamadas, 0)).toBe(custo.porMes[0].chamadas);
    expect(custo.porPessoa.some((p: { pessoa: string }) => p.pessoa === 'Helena Andrade')).toBe(true);
    // Sem preço cadastrado, o SciAdv conta os tokens e avisa que não estimou o custo.
    expect(custo.semPreco.length).toBeGreaterThan(0);
    expect(custo.gastoCentavos).toBe(0);
    const chamadas = (await amb.req('GET', '/ia/chamadas', undefined, helena)).corpo.itens;
    expect(chamadas[0]).toMatchObject({ recurso: expect.any(String), modelo: expect.any(String), ok: true });
    // Quem não vê o financeiro não vê o custo.
    expect((await amb.req('GET', '/ia/chamadas', undefined, luisa)).corpo.itens).toEqual([]);
  });

  it('com o preço cadastrado, o custo sai em reais', async () => {
    const modelo = (await amb.req('GET', '/ia/custo', undefined, helena)).corpo.semPreco[0];
    expect((await amb.req('PUT', '/ia/precos', { modelo, entrada: '150', saida: '750' }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/ia/precos', { modelo, entrada: '150', saida: '750' }, helena)).status).toBe(200);
    await amb.req('POST', '/copiloto/perguntar', { pergunta: 'como está a carteira da equipe?' }, helena);
    const custo = (await amb.req('GET', '/ia/custo', undefined, helena)).corpo;
    expect(custo.semPreco).not.toContain(modelo);
    expect(custo.gastoCentavos).toBeGreaterThanOrEqual(0);
    expect(custo.precos.find((p: { modelo: string }) => p.modelo === modelo)).toMatchObject({ entrada: '150.0000' });
  });

  it('o teto do mês corta a IA antes de gastar, e a mensagem diz o que fazer', async () => {
    await config({ tetoMesReais: '0' });
    // Teto zero: o escritório decidiu não gastar nada com IA neste mês.
    const r = await amb.req('POST', '/copiloto/perguntar', { pergunta: 'quais prazos vencem?' }, helena);
    expect(r.status).toBe(400);
    expect(r.corpo.message).toContain('teto');
    expect(r.corpo.message).toContain('Configurações');
    const custo = (await amb.req('GET', '/ia/custo', undefined, helena)).corpo;
    expect(custo.situacao.pode).toBe(false);
    await config({ tetoMesReais: '' });
    expect((await amb.req('POST', '/copiloto/perguntar', { pergunta: 'quais prazos vencem?' }, helena)).status).toBe(200);
  });

  it('o escritório troca o modelo de cada tarefa', async () => {
    const antes = (await amb.req('GET', '/ia/modelos', undefined, helena)).corpo;
    const copiloto = antes.itens.find((i: { recurso: string }) => i.recurso === 'copiloto');
    expect(copiloto).toMatchObject({ padrao: true, rotulo: 'Copiloto do escritório' });
    expect((await amb.req('PUT', '/ia/modelos', { recurso: 'copiloto', modelo: 'modelo-escolhido', esforco: 'high' }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/ia/modelos', { recurso: 'inventado', modelo: 'x' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', '/ia/modelos', { recurso: 'copiloto', modelo: 'modelo-escolhido', esforco: 'high' }, helena)).status).toBe(200);
    await amb.req('POST', '/copiloto/perguntar', { pergunta: 'quais prazos vencem?' }, helena);
    expect(chamadaDoCopiloto()).toMatchObject({ model: 'modelo-escolhido', output_config: { effort: 'high' } });
    // Voltar ao padrão é apagar a escolha.
    expect((await amb.req('PUT', '/ia/modelos', { recurso: 'copiloto' }, helena)).corpo).toEqual({ recurso: 'copiloto', padrao: true });
  });

  it('com a IA de casa ligada, a chamada vai para o servidor do escritório', async () => {
    await config({ baseUrl: `http://127.0.0.1:${amb.portaAnthropic}`, modeloLocal: 'modelo-da-casa' });
    expect((await amb.req('PUT', '/ia/config', { chave: CHAVE, ativo: true, baseUrl: 'http://127.0.0.1:1' }, helena)).status).toBe(400);
    await amb.req('POST', '/copiloto/perguntar', { pergunta: 'quais prazos vencem?' }, helena);
    expect(chamadaDoCopiloto()).toMatchObject({ model: 'modelo-da-casa' });
    const chamada = (await amb.req('GET', '/ia/chamadas', undefined, helena)).corpo.itens[0];
    expect(chamada).toMatchObject({ modelo: 'modelo-da-casa', local: true });
    await config({ baseUrl: '', modeloLocal: '' });
  });
});

describe('regras do escritório (326 e 327)', () => {
  let regra = '';

  it('a regra é conferida antes de ser guardada', async () => {
    expect((await amb.req('POST', '/regras', { nome: 'Sem ação', gatilho: 'tarefa_concluida', acoes: [] }, helena)).status).toBe(400);
    expect((await amb.req('POST', '/regras', {
      nome: 'Campo errado', gatilho: 'tarefa_concluida', condicoes: [{ campo: 'fase', operador: 'igual', valor: 'x' }],
      acoes: [{ tipo: 'criar_tarefa', titulo: 'x' }],
    }, helena)).status).toBe(400);
    const r = await amb.req('POST', '/regras', {
      nome: 'Depois da análise, protocolar',
      gatilho: 'tarefa_concluida',
      condicoes: [{ campo: 'titulo', operador: 'contem', valor: 'analisar' }],
      acoes: [{ tipo: 'criar_tarefa', titulo: 'Protocolar a peça', dias: 2 }, { tipo: 'avisar', quem: 'responsavel', titulo: 'Próximo passo criado' }],
    }, luisa);
    expect(r.status).toBe(403);                       // associada não cria regra
    const criada = await amb.req('POST', '/regras', {
      nome: 'Depois da análise, protocolar',
      gatilho: 'tarefa_concluida',
      condicoes: [{ campo: 'titulo', operador: 'contem', valor: 'analisar' }],
      acoes: [{ tipo: 'criar_tarefa', titulo: 'Protocolar a peça', dias: 2 }, { tipo: 'avisar', quem: 'responsavel', titulo: 'Próximo passo criado' }],
    }, helena);
    expect(criada.status).toBe(201);
    regra = criada.corpo.id;
    expect(criada.corpo.frase).toContain('Quando uma tarefa foi concluída');
    expect(criada.corpo.frase).toContain('criar a tarefa "Protocolar a peça"');
  });

  // Cada gatilho tem a sua consulta de fatos, e consulta só quebra quando roda. Dois gatilhos
  // estavam lendo `limite_em` em `app.prazos`, coluna que é de `app.prazo_marcos` — e ninguém
  // percebia, porque a rotina que as usa roda sozinha e engole o erro no registro. Aqui todas
  // rodam de verdade contra o banco.
  it('326: a consulta de fatos de todo gatilho roda contra o banco', async () => {
    const gatilhos = [
      'intimacao_nova', 'prazo_criado', 'prazo_vencendo', 'fase_mudou',
      'tarefa_concluida', 'processo_encerrado', 'cliente_novo', 'mensagem_recebida',
    ];
    for (const gatilho of gatilhos) {
      const r = await amb.req('POST', '/regras/testar', {
        nome: `Teste de ${gatilho}`, gatilho, condicoes: [],
        acoes: [{ tipo: 'avisar', quem: 'responsavel', titulo: 'oi' }], dias: 60,
      }, helena);
      expect(r.status, `${gatilho}: ${JSON.stringify(r.corpo)}`).toBe(200);
      expect(r.corpo.achados, gatilho).toEqual(expect.any(Number));
    }
  });

  it('a regra só liga depois de ser testada contra o passado', async () => {
    expect((await amb.req('PATCH', `/regras/${regra}`, { ativa: true }, helena)).status).toBe(400);
    const teste = (await amb.req('GET', `/regras/${regra}/teste?dias=30`, undefined, helena)).corpo;
    expect(teste).toMatchObject({ achados: expect.any(Number), frase: expect.any(String) });
    expect((await amb.req('PATCH', `/regras/${regra}`, { ativa: true }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/regras', undefined, helena)).corpo.itens.find((r: { id: string }) => r.id === regra))
      .toMatchObject({ ativa: true, testada_achados: teste.achados });
  });

  it('concluída a tarefa que casa, a regra cria a próxima e avisa — uma vez só', async () => {
    const nova = await amb.req('POST', '/tarefas', {
      titulo: 'Analisar a sentença do caso novo', responsavelId: DEMO.rafael, processoId: DEMO.procMarcos,
    }, helena);
    expect(nova.status, JSON.stringify(nova.corpo)).toBe(201);
    const t = nova.corpo;
    const concluir = await amb.req('PATCH', `/tarefas/${t.id}`, { status: 'concluida' }, rafael);
    expect(concluir.status, JSON.stringify(concluir.corpo)).toBe(200);
    const criadas = async () => ((await amb.req('GET', '/tarefas?escopo=todas', undefined, helena)).corpo as { titulo: string }[])
      .filter((x) => x.titulo === 'Protocolar a peça');
    const execucoes = async () => ((await amb.req('GET', '/regras/execucoes', undefined, helena)).corpo.itens as
      { regra: string; alvo_tipo: string; alvo_id: string; feito: Record<string, string>[]; erro: string | null }[])
      .filter((e) => e.alvo_id === t.id);
    await esperar(async () => (await criadas()).length > 0 && (await execucoes()).length > 0, 'a regra criar a tarefa seguinte');
    expect((await alertasDe(rafael)).some((a) => a.titulo === 'Próximo passo criado')).toBe(true);
    const primeira = (await execucoes())[0]!;
    expect(primeira).toMatchObject({ regra: 'Depois da análise, protocolar', alvo_tipo: 'tarefa', erro: null });
    expect(primeira.feito[0]).toMatchObject({ tarefa: expect.any(String) });
    // A rotina roda de novo e não repete no mesmo caso (a regra pode agir em outros, e tudo bem).
    await new Promise((r) => setTimeout(r, 3000));
    expect(await execucoes()).toHaveLength(1);
  });

  it('mudar a regra desliga e apaga o teste; apagar remove', async () => {
    expect((await amb.req('PATCH', `/regras/${regra}`, {
      nome: 'Outro nome', gatilho: 'tarefa_concluida', condicoes: [], acoes: [{ tipo: 'criar_tarefa', titulo: 'Outra' }],
    }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/regras', undefined, helena)).corpo.itens.find((r: { id: string }) => r.id === regra))
      .toMatchObject({ ativa: false, testada_em: null });
    expect((await amb.req('DELETE', `/regras/${regra}`, undefined, luisa)).status).toBe(403);
    expect((await amb.req('DELETE', `/regras/${regra}`, undefined, helena)).status).toBe(200);
    expect((await amb.req('GET', '/regras', undefined, helena)).corpo.itens.some((r: { id: string }) => r.id === regra)).toBe(false);
  });
});

describe('resumos, qualidade e limites (328, 329, 330, 334, 337, 338, 339)', () => {
  it('o resumo do processo se refaz sozinho quando entra andamento novo', async () => {
    await config({ resumoAutomatico: true });
    const antes = (await amb.req('POST', `/processos/${DEMO.procHorizonte}/resumo-ia`, {}, helena)).corpo;
    expect(antes.resumo).toBeTruthy();
    await amb.req('POST', `/processos/${DEMO.procHorizonte}/andamentos`, {
      dataHora: new Date().toISOString(), descricao: 'Conclusos para sentença (andamento do teste)',
    }, helena);
    await esperar(async () => {
      const p = (await amb.req('GET', `/processos/${DEMO.procHorizonte}`, undefined, helena)).corpo;
      return p.resumo_ia_em !== antes.em;
    }, 'o resumo do processo se refazer sozinho');
    await config({ resumoAutomatico: false });
  });

  it('os textos da IA: linguagem simples, contraponto, cálculo e transcrição', async () => {
    const simples = (await amb.req('POST', '/ia/linguagem-simples', { texto: 'Julgo procedente o pedido exordial.' }, luisa)).corpo;
    expect(simples.texto).toContain('palavras simples');
    const contra = (await amb.req('POST', '/ia/contraponto', { texto: 'A tese é que houve dano moral presumido.' }, luisa)).corpo;
    expect(contra.texto).toContain('ponto mais frágil');
    const calc = (await amb.req('POST', '/ia/conferir-calculo', { deles: 'Total: R$ 10.000', nosso: 'Total: R$ 11.200' }, helena)).corpo;
    expect(calc.texto).toContain('divergência');
    const tr = (await amb.req('POST', '/ia/resumir-transcricao', { texto: 'Juiz: alguma proposta? Advogado: não.' }, luisa)).corpo;
    expect(tr.texto).toContain('sem acordo');
    // Esses usos entram no custo com o nome certo.
    const custo = (await amb.req('GET', '/ia/custo', undefined, helena)).corpo;
    expect(custo.porRecurso.map((r: { recurso: string }) => r.recurso))
      .toEqual(expect.arrayContaining(['linguagem_simples', 'contraponto', 'conferir_calculo', 'resumo_transcricao']));
  });

  it('o que a IA não pode fazer está escrito, com o porquê e onde está a trava', async () => {
    const r = (await amb.req('GET', '/ia/limites', undefined, luisa)).corpo;
    expect(r.itens.length).toBeGreaterThanOrEqual(6);
    expect(r.itens.map((i: { o_que: string }) => i.o_que).join(' ')).toMatch(/não dá baixa em prazo/i);
    expect(r.itens[0]).toMatchObject({ o_que: expect.any(String), porque: expect.any(String), onde: expect.any(String) });
  });

  it('a IA nunca escreve sozinha onde não pode: nenhum registro de regra ou IA mexeu em prazo ou dinheiro', async () => {
    // A rotina rodou várias vezes durante o arquivo; nada do que ela fez pode ter baixado prazo.
    const prazos = (await amb.req('GET', '/prazos?situacao=cumprido', undefined, helena)).corpo as { baixa_observacao?: string }[];
    expect(prazos.every((p) => !(p.baixa_observacao ?? '').toLowerCase().includes('regra'))).toBe(true);
    const exec = (await amb.req('GET', '/regras/execucoes', undefined, helena)).corpo.itens as { feito: Record<string, unknown>[] }[];
    for (const e of exec) {
      for (const f of e.feito) expect(Object.keys(f).every((k) => ['tarefa', 'avisados', 'etiqueta', 'responsavel'].includes(k))).toBe(true);
    }
  });
});
