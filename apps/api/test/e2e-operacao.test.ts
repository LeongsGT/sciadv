// Testes de ponta a ponta da API (operação): registro, reinícios, histórico das rotinas, integridade
// do banco, modo manutenção, métricas, limites do plano e o resumo da saúde (backlog 221 a 230).
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cnj, DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente } from './apoio.js';

prepararAmbiente('operacao');

const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000) => {
  const fim = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < fim) {
    await new Promise((r) => setTimeout(r, 300));
    v = await fn();
  }
  return v;
};

describe('registro e reinícios (221 e 222)', () => {
  it('a API grava o registro em JSON e a gestão lê com filtro', async () => {
    expect((await amb.req('GET', '/servidor/registro', undefined, luisa)).status).toBe(403);
    const r = (await amb.req('GET', '/servidor/registro?busca=API%20em', undefined, helena)).corpo;
    expect(r.disponivel).toBe(true);
    expect(r.linhas[0]).toMatchObject({ nivel: 'info', contexto: 'SciAdv', mensagem: expect.stringMatching(/^API em http/) });
    const erros = (await amb.req('GET', '/servidor/registro?nivel=erro', undefined, helena)).corpo.linhas as { nivel: string }[];
    expect(erros.every((l) => l.nivel === 'erro')).toBe(true);
  });

  it('os reinícios automáticos do app de desktop aparecem, do mais novo para o mais antigo', async () => {
    const arq = join(amb.pastaLogs, 'reinicios.jsonl');
    // Datas relativas a hoje: o resumo da saúde (230, abaixo) conta os reinícios dos últimos 30
    // dias, e com datas fixas (01/12 e 02/12) o teste quebrou em 31/12, quando a primeira saiu da janela.
    const diasAtras = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    writeFileSync(arq, `${JSON.stringify({ em: diasAtras(2), servico: 'api', motivo: 'não respondeu 3 vezes' })}\n`);
    appendFileSync(arq, `${JSON.stringify({ em: diasAtras(1), servico: 'web', motivo: 'parou (código 1)' })}\n`);
    const r = (await amb.req('GET', '/servidor/reinicios', undefined, helena)).corpo;
    expect(r.map((x: { servico: string }) => x.servico)).toEqual(['web', 'api']);
  });
});

describe('rotinas e integridade (223 e 224)', () => {
  it('cada execução das rotinas fica no histórico, com duração e erros', async () => {
    const h = await esperarAte(async () => (await amb.req('GET', '/servidor/rotinas/historico', undefined, helena)).corpo as
      { nome: string; rotulo: string; execucoes: { ms: number; ok: boolean }[]; mediaMs: number }[], (x) => x.some((r) => r.nome === 'prazos' && r.execucoes.length >= 2));
    const prazos = h.find((r) => r.nome === 'prazos')!;
    expect(prazos.rotulo).toBe('Alertas de prazo e escalonamento');
    expect(prazos.mediaMs).toBeGreaterThanOrEqual(0);
    expect((await amb.req('GET', '/servidor/rotinas/historico', undefined, luisa)).status).toBe(403);
  });

  it('a verificação de integridade lê todas as tabelas e guarda o resultado', async () => {
    const r = (await amb.req('POST', '/servidor/integridade/agora', {}, helena)).corpo;
    expect(r).toMatchObject({ ok: true, erros: [] });
    expect(r.tabelas).toBeGreaterThan(100);
    expect((await amb.req('GET', '/servidor/integridade', undefined, helena)).corpo).toMatchObject({ ok: true, em: r.em });
  });
});

describe('modo manutenção (226)', () => {
  it('aviso para a equipe; com bloqueio, gravar responde 503 e ler continua', async () => {
    const em = new Date(Date.now() + 3600_000).toISOString();
    expect((await amb.req('PUT', '/servidor/manutencao', { em, mensagem: 'Atualização às 19h.' }, luisa)).status).toBe(403);
    expect((await amb.req('PUT', '/servidor/manutencao', { em, mensagem: 'Atualização às 19h.' }, helena)).status).toBe(200);
    expect((await amb.req('GET', '/servidor/manutencao', undefined, luisa)).corpo).toMatchObject({ aviso: { em, mensagem: 'Atualização às 19h.' }, bloqueada: false });

    expect((await amb.req('PUT', '/servidor/manutencao', { em, bloquear: true }, helena)).corpo.bloqueada).toBe(true);
    const tarefa = await amb.req('POST', '/tarefas', { titulo: 'Durante a manutenção', processoId: DEMO.procMarcos }, luisa);
    expect(tarefa.status).toBe(503);
    expect(tarefa.corpo.message).toMatch(/manutenção/);
    expect((await amb.req('GET', '/processos', undefined, luisa)).status).toBe(200);
    expect((await amb.req('POST', '/auth/entrar', { email: 'luisa@demo.sciadv.test', senha: 'sciadv123' })).status).toBe(200);

    expect((await amb.req('POST', '/servidor/manutencao/encerrar', {}, helena)).status).toBe(200);
    expect((await amb.req('POST', '/tarefas', { titulo: 'Depois da manutenção', processoId: DEMO.procMarcos }, luisa)).status).toBe(201);
  });

  it('o app de desktop bloqueia antes de atualizar, só com o segredo interno', async () => {
    expect((await amb.req('POST', '/servidor/manutencao/atualizacao', {})).status).toBe(404);
    expect((await amb.req('POST', '/servidor/manutencao/atualizacao', {}, undefined, { 'x-sciadv-interno': 'errado' })).status).toBe(404);
    const r = await amb.req('POST', '/servidor/manutencao/atualizacao', {}, undefined, { 'x-sciadv-interno': amb.segredoInterno });
    expect(r.corpo).toMatchObject({ bloqueada: true, origem: 'atualizacao' });
    expect((await amb.req('POST', '/tarefas', { titulo: 'x', processoId: DEMO.procMarcos }, luisa)).status).toBe(503);
    expect((await amb.req('POST', '/servidor/manutencao/encerrar', {}, helena)).status).toBe(200);
  });
});

describe('métricas e limites (227 e 228)', () => {
  it('métricas no formato Prometheus, só com o token', async () => {
    expect((await fetch(`${amb.api}/metricas`)).status).toBe(403);
    const r = await fetch(`${amb.api}/metricas`, { headers: { authorization: `Bearer ${amb.tokenMetricas}` } });
    expect(r.headers.get('content-type')).toMatch(/text\/plain/);
    const t = await r.text();
    expect(t).toMatch(/^sciadv_pedidos_total\{metodo="GET",status="2xx"\} \d+$/m);
    expect(t).toMatch(/^sciadv_pedido_segundos_bucket\{le="\+Inf"\} \d+$/m);
    expect(t).toMatch(/^sciadv_rotina_ok\{rotina="prazos"\} [01]$/m);
    expect(t).toMatch(/^sciadv_processos \d+$/m);
  });

  it('limites do plano: o operador define; acima do limite, pessoa e documento novos são recusados', async () => {
    const definir = (corpo: object, segredo = amb.segredoInterno) =>
      amb.req('PUT', `/plataforma/escritorios/${DEMO.escritorio}/limites`, corpo, undefined, { 'x-sciadv-interno': segredo });
    expect((await definir({ maxUsuarios: 1 }, 'errado')).status).toBe(404);
    const uso = (await amb.req('GET', '/limites', undefined, helena)).corpo;
    expect(uso).toMatchObject({ max_usuarios: null });

    expect((await definir({ maxUsuarios: uso.usuarios, maxArmazenamentoMb: 1 })).corpo).toMatchObject({ max_usuarios: uso.usuarios, max_armazenamento_mb: 1 });
    const convite = await amb.req('POST', '/usuarios', { nome: 'Acima do Limite', email: 'acima.limite@demo.sciadv.test', papel: 'associado' }, helena);
    expect(convite.status).toBe(400);
    expect(convite.corpo.message).toMatch(/Limite de pessoas do plano/);

    const grande = Buffer.alloc(1_200_000, 1).toString('base64');
    const doc = await amb.req('POST', '/documentos', { processoId: DEMO.procMarcos, tipo: 'outro', arquivoNome: 'grande.pdf', mime: 'application/pdf', arquivoBase64: grande }, helena);
    expect(doc.status).toBe(400);
    expect(doc.corpo.message).toMatch(/Limite de armazenamento do plano/);

    // Sem limites, tudo volta ao normal.
    await definir({});
    expect((await amb.req('POST', '/usuarios', { nome: 'Dentro do Limite', email: 'dentro.limite@demo.sciadv.test', papel: 'associado' }, helena)).status).toBe(201);
  });
});

describe('resumo da saúde (230)', () => {
  it('o sócio vê o resumo do mês e pode mandar agora; os sócios recebem o alerta', async () => {
    expect((await amb.req('GET', '/servidor/resumo-saude', undefined, luisa)).status).toBe(403);
    const r = (await amb.req('GET', '/servidor/resumo-saude', undefined, helena)).corpo;
    expect(r).toHaveProperty('backups');
    expect(r).toHaveProperty('rotinasComFalha');
    expect(r.reinicios).toBe(2);
    const envio = (await amb.req('POST', '/servidor/resumo-saude/enviar', {}, helena)).corpo;
    expect(envio.problemas).toEqual(expect.arrayContaining([expect.stringMatching(/reiniciou sozinho 2 vez/)]));
    const alertas = (await amb.req('GET', '/alertas', undefined, helena)).corpo as { tipo: string }[];
    expect(alertas.some((a) => a.tipo === 'relatorio_saude')).toBe(true);
  });
});

describe('queda no meio da captura (225)', () => {
  it('a API derrubada no meio da captura do DJEN volta sem perder nem duplicar intimações', async () => {
    const oab = (await amb.req('POST', '/oabs', { numero: '55225', uf: 'MG', nomeAdvogado: 'Queda E2E' }, helena)).corpo;
    const hoje = new Date().toISOString().slice(0, 10);
    const antes = amb.djenItens;
    amb.djenItens = Array.from({ length: 120 }, (_, i) => ({
      id: 990000 + i, numero_processo: cnj(8000 + i), texto: `QUEDA-E2E ${i}: intime-se a parte para se manifestar em 5 dias.`, data_disponibilizacao: hoje,
    }));
    // A captura começa e a API cai no meio, sem aviso (como falta de energia).
    void amb.req('POST', `/oabs/${oab.id}/capturar`, {}, helena).catch(() => null);
    await new Promise((r) => setTimeout(r, 700));
    await amb.derrubarApi();
    await amb.subirApiDeNovo();
    // Na volta, a captura roda de novo e completa o que faltou.
    expect((await amb.req('POST', `/oabs/${oab.id}/capturar`, {}, helena)).status).toBe(200);
    const caixa = (await amb.req('GET', '/intimacoes', undefined, helena)).corpo as { resumo: string }[];
    const marcadas = caixa.filter((x) => x.resumo.startsWith('QUEDA-E2E'));
    expect(marcadas).toHaveLength(120);
    expect(new Set(marcadas.map((x) => x.resumo)).size).toBe(120);
    amb.djenItens = antes;
  }, 120_000);
});
