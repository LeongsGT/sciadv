// Testes de ponta a ponta da API (indicadores e relatórios, terceira rodada): painel por área, fases,
// êxito por tipo de ação, contingências, jurimetria, relatórios periódicos, BI e portal (backlog 261 a 270).
import { describe, expect, it } from 'vitest';
import { cnj, DEMO } from './ambiente.js';
import { amb, helena, luisa, prepararAmbiente, rafael } from './apoio.js';

prepararAmbiente('indicadores');

const marcos = '5c1ad000-0000-4000-8000-00000000c002';
const esperarAte = async <T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000) => {
  const fim = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < fim) { await new Promise((r) => setTimeout(r, 300)); v = await fn(); }
  return v;
};
const configurarEmail = () => amb.req('PUT', '/notificacoes/email', { host: '127.0.0.1', porta: amb.portaSmtp, remetente: 'SciAdv <relatorios@demo.sciadv.test>', ativo: true }, helena);

describe('painéis da gestão (261 a 263 e 265)', () => {
  it('por área: carteira, entradas, encerramentos, êxito e tempo médio', async () => {
    expect((await amb.req('GET', '/relatorios/areas', undefined, luisa)).status).toBe(403);
    const r = (await amb.req('GET', '/relatorios/areas', undefined, helena)).corpo;
    expect(r.areas.length).toBeGreaterThan(0);
    expect(r.areas[0]).toEqual(expect.objectContaining({ area: expect.any(String), carteira: expect.any(Number), entradas: expect.any(Number), exito: null }));
    const encerrar = await amb.req('POST', `/processos/${DEMO.procAnaClara}/encerrar`, { resultado: 'procedente', encerradoEm: r.ate, mesmoComPrazos: true }, helena);
    expect(encerrar.status).toBe(200);
    const depois = (await amb.req('GET', '/relatorios/areas', undefined, helena)).corpo;
    const comEncerrado = depois.areas.find((a: { encerrados: number }) => a.encerrados > 0);
    expect(comEncerrado).toMatchObject({ encerrados: 1, exito: expect.any(Number) });
    expect(comEncerrado.tempo_medio_dias).toBeGreaterThanOrEqual(0);
    const exito = (await amb.req('GET', '/relatorios/exito', undefined, helena)).corpo;
    expect(exito.tipo.length).toBeGreaterThan(0);
    expect(exito.tipo[0]).toEqual(expect.objectContaining({ grupo: 'tipo', total: expect.any(Number) }));
  });

  it('histórico de fases e processos parados', async () => {
    expect((await amb.req('PATCH', `/processos/${DEMO.procHorizonte}`, { fase: 'Conhecimento' }, helena)).status).toBe(200);
    expect((await amb.req('PATCH', `/processos/${DEMO.procHorizonte}`, { fase: 'Recursal' }, luisa)).status).toBe(200);
    const r = (await amb.req('GET', '/relatorios/fases?dias=15', undefined, helena)).corpo;
    const recursal = r.fases.find((f: { fase: string }) => f.fase === 'Recursal');
    expect(recursal.agora).toBeGreaterThanOrEqual(1);
    expect(recursal.passagens).toBeGreaterThanOrEqual(recursal.agora);
    expect(r.fases.find((f: { fase: string }) => f.fase === 'Conhecimento')?.passagens).toBeGreaterThanOrEqual(1);
    expect(r).toMatchObject({ dias: 15, parados: expect.any(Array), paradosPorFase: expect.any(Array) });
  });

  it('jurimetria: da distribuição à sentença pelos andamentos', async () => {
    const numero = cnj(9811);
    amb.datajudProcessos.set(numero, [{
      grau: 'G1', classe: { codigo: 7, nome: 'Procedimento Comum Cível' }, assuntos: [], orgaoJulgador: { codigo: 77, nome: '7ª Vara Cível de Teste' },
      movimentos: [
        { codigo: 26, nome: 'Distribuição', dataHora: '2020-01-10T10:00:00.000Z' },
        { codigo: 11010, nome: 'Mero expediente', dataHora: '2020-05-10T14:00:00.000Z' },
        { codigo: 219, nome: 'Procedência', dataHora: '2021-01-09T10:00:00.000Z' },
      ],
    }]);
    const p = await amb.req('POST', '/processos', { numeroCnj: numero, cliente: 'Cliente da Jurimetria' }, helena);
    expect(p.status).toBe(201);
    await esperarAte(async () => (await amb.req('GET', `/processos/${p.corpo.id}`, undefined, helena)).corpo, (f) => f.andamentos?.length === 3);
    const j = (await amb.req('GET', '/relatorios/jurimetria', undefined, helena)).corpo;
    const vara = j.varas.find((v: { vara: string }) => v.vara === '7ª Vara Cível de Teste');
    expect(vara).toMatchObject({ processos: 1, com_sentenca: 1, media_dias: 365, mediana_dias: 365 });
    expect(j.observacao).toMatch(/DataJud/);
  });
});

describe('contingências e relatório ao cliente (264 e 266)', () => {
  it('classificação pelo CPC 25 e envio periódico com a planilha', async () => {
    await amb.req('PATCH', `/processos/${DEMO.procMarcos}`, { risco: 'possivel', valorProvisionado: '15000' }, helena);
    const c = (await amb.req('GET', `/relatorios/contingencias?clienteId=${marcos}`, undefined, helena)).corpo;
    expect(c.cliente.nome).toBe('Marcos Pereira');
    expect(c.itens.length).toBeGreaterThan(0);
    const item = c.itens[0];
    expect(item).toEqual(expect.objectContaining({ tipo: expect.stringMatching(/ativo|passivo/), tratamento: expect.any(String), valor: expect.any(Number) }));
    expect((await amb.req('GET', `/relatorios/contingencias?clienteId=${marcos}`, undefined, luisa)).status).toBe(403);

    expect((await amb.req('PUT', `/clientes/${marcos}/relatorio-periodico`, { frequencia: 'semanal', email: 'x@y.test' }, helena)).status).toBe(400);
    expect((await amb.req('PUT', `/clientes/${marcos}/relatorio-periodico`, { frequencia: 'mensal', email: 'Financeiro@Cliente.test', comRiscos: true }, helena)).corpo)
      .toMatchObject({ frequencia: 'mensal', email: 'financeiro@cliente.test' });
    await configurarEmail();
    amb.emails.length = 0;
    expect((await amb.req('POST', `/clientes/${marcos}/relatorio-periodico/enviar`, {}, helena)).corpo).toEqual({ enviado: true });
    const email = await esperarAte(async () => amb.emails.find((e) => e.para.includes('<financeiro@cliente.test>')), (e) => !!e);
    expect(email!.dados).toMatch(/spreadsheetml/);
    expect((await amb.req('GET', `/clientes/${marcos}/relatorio-periodico`, undefined, helena)).corpo).toMatchObject({ ultimo_envio: expect.any(String), configurado_por: 'Helena Andrade' });
  });
});

describe('resumo semanal, relatórios salvos e BI (267 a 269)', () => {
  it('resumo da semana de cada pessoa', async () => {
    const r = (await amb.req('GET', '/relatorios/resumo-semanal', undefined, luisa)).corpo;
    expect(r).toEqual(expect.objectContaining({ nome: 'Luísa', semana: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), prazos: expect.any(Array), parados: expect.any(Array) }));
    expect(new Date(`${r.semana}T12:00:00Z`).getUTCDay()).toBe(1);
  });

  it('relatório salvo com filtros, só para quem criou e quem recebe; envio com a planilha', async () => {
    expect((await amb.req('POST', '/relatorios/salvos', { nome: 'X', filtros: {} }, luisa)).status).toBe(400);
    const s = (await amb.req('POST', '/relatorios/salvos', { nome: 'Carteira do Marcos', filtros: { clienteId: marcos, status: 'em_andamento' }, frequencia: 'semanal', destinatarios: [DEMO.rafael] }, luisa)).corpo;
    expect(s.id).toBeTruthy();
    expect(((await amb.req('GET', '/relatorios/salvos', undefined, rafael)).corpo as { id: string }[]).map((x) => x.id)).toContain(s.id);
    expect(((await amb.req('GET', '/relatorios/salvos', undefined, helena)).corpo as { id: string }[]).map((x) => x.id)).not.toContain(s.id);
    await configurarEmail();
    amb.emails.length = 0;
    expect((await amb.req('POST', `/relatorios/salvos/${s.id}/enviar`, {}, luisa)).corpo).toEqual({ enviados: 2 });
    expect((await amb.req('POST', `/relatorios/salvos/${s.id}/enviar`, {}, rafael)).status).toBe(404);
    expect((await amb.req('DELETE', `/relatorios/salvos/${s.id}`, undefined, rafael)).status).toBe(404);
    expect((await amb.req('DELETE', `/relatorios/salvos/${s.id}`, undefined, luisa)).status).toBe(200);
  });

  it('BI: conjuntos em CSV pela chave da API', async () => {
    const k = (await amb.req('POST', '/integracoes/chaves', { nome: 'Power BI' }, helena)).corpo;
    const chave = k.chave as string;
    const csv = await fetch(`${amb.api}/v1/bi/processos.csv`, { headers: { authorization: `Bearer ${chave}` } });
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toMatch(/text\/csv/);
    const texto = await csv.text();
    expect(texto.replace(/^﻿/, '').split('\r\n')[0]).toBe('id,numero,classe,assunto,area,fase,situacao,vara,tribunal,valor_causa,risco,valor_provisionado,chance_exito,resultado,encerrado_em,responsavel,criado_em,ultima_movimentacao_em');
    expect(texto.split('\r\n').length).toBeGreaterThan(3);
    expect((await fetch(`${amb.api}/v1/bi/senhas.csv`, { headers: { authorization: `Bearer ${chave}` } })).status).toBe(404);
  });

  it('BI: dicionário dos campos cobre exatamente as colunas de cada CSV (447)', async () => {
    const k = (await amb.req('POST', '/integracoes/chaves', { nome: 'Analista externo' }, helena)).corpo;
    const chave = k.chave as string;
    const pegar = (caminho: string) => fetch(`${amb.api}/v1/bi/${caminho}`, { headers: { authorization: `Bearer ${chave}` } });

    const dic = await pegar('dicionario');
    expect(dic.status).toBe(200);
    const corpo = await dic.json() as {
      conjuntos: Record<string, { descricao: string; campos: { coluna: string; significa: string }[] }>;
      avisos: string[];
    };
    expect(Object.keys(corpo.conjuntos).sort()).toEqual(['intimacoes', 'lancamentos', 'prazos', 'processos', 'tarefas']);
    expect(corpo.avisos.length).toBeGreaterThan(3);
    for (const d of Object.values(corpo.conjuntos)) {
      expect(d.descricao.length).toBeGreaterThan(20);
      for (const campo of d.campos) expect(campo.significa.length, campo.coluna).toBeGreaterThan(15);
    }

    // O dicionário tem de descrever as colunas que o arquivo realmente traz: coluna nova sem
    // explicação, ou explicação de coluna que já não existe, engana mais do que dicionário nenhum.
    let conferidos = 0;
    for (const [nome, d] of Object.entries(corpo.conjuntos)) {
      const texto = await (await pegar(`${nome}.csv`)).text();
      const cabecalho = texto.replace(/^﻿/, '').split('\r\n')[0];
      if (!cabecalho) continue;
      expect(cabecalho.split(','), nome).toEqual(d.campos.map((c) => c.coluna));
      conferidos++;
    }
    expect(conferidos, 'nenhum conjunto tinha linhas para conferir o cabeçalho').toBeGreaterThanOrEqual(4);

    const csv = await pegar('dicionario?formato=csv');
    expect(csv.headers.get('content-type')).toMatch(/text\/csv/);
    const linhas = (await csv.text()).replace(/^﻿/, '').split('\r\n');
    expect(linhas[0]).toBe('conjunto,arquivo,coluna,significa');
    expect(linhas.some((l) => l.startsWith('lancamentos,lancamentos.csv,valor_pago,'))).toBe(true);
  });
});

describe('portal do cliente (270)', () => {
  it('mostra a fase, o próximo passo e o resumo da carteira', async () => {
    expect((await amb.req('PATCH', `/processos/${DEMO.procMarcos}`, { fase: 'Instrução', proximoPassoCliente: 'Aguardamos a audiência; vamos avisar a data.' }, helena)).status).toBe(200);
    expect((await amb.req('GET', `/processos/${DEMO.procMarcos}`, undefined, helena)).corpo.proximo_passo_cliente).toBe('Aguardamos a audiência; vamos avisar a data.');
    const token = (await amb.req('POST', `/clientes/${marcos}/portal`, { validadeDias: 30 }, helena)).corpo.token as string;
    const d = (await amb.req('GET', `/portal/${token}`)).corpo;
    expect(d.resumo).toEqual(expect.objectContaining({ emAndamento: expect.any(Number), encerrados: expect.any(Number), proximasAudiencias: expect.any(Number) }));
    const p = d.processos.find((x: { id: string }) => x.id === DEMO.procMarcos);
    expect(p).toMatchObject({ fase: 'Instrução', proximo_passo: 'Aguardamos a audiência; vamos avisar a data.', fase_desde: expect.any(String) });
  });
});
