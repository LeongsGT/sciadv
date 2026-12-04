// Medição de desempenho (backlog 106 e 107): sobe banco e API com o volume de um escritório médio
// (volume.sql), mede o tempo das consultas das telas principais e simula 20 pessoas usando ao mesmo
// tempo. Não roda no "pnpm test": use "pnpm --filter @sciadv/api medir". Resultado em resultado.json.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Ambiente } from '../ambiente.js';

const amb = new Ambiente();
let helena = '';
let luisa = '';
let rafael = '';
const resultado: Record<string, unknown> = { quando: new Date().toISOString(), node: process.version };

const ordenar = (xs: number[]) => [...xs].sort((a, b) => a - b);
const pct = (xs: number[], p: number) => ordenar(xs)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]!;

async function cronometrar(caminho: string, token: string, vezes = 5) {
  const tempos: number[] = [];
  let status = 0;
  let tamanho = 0;
  for (let i = 0; i < vezes; i++) {
    const t = performance.now();
    const r = await fetch(`${amb.api}${caminho}`, { headers: { authorization: `Bearer ${token}` } });
    const corpo = await r.text();
    tempos.push(performance.now() - t);
    status = r.status;
    tamanho = corpo.length;
  }
  return { caminho, status, mediana: Math.round(pct(tempos, 50)), max: Math.round(Math.max(...tempos)), kb: Math.round(tamanho / 1024) };
}

beforeAll(async () => {
  amb.sqlExtra = join(import.meta.dirname, 'volume.sql');
  await amb.iniciar();
  [helena, luisa, rafael] = await Promise.all([
    amb.entrar('helena@demo.sciadv.test'), amb.entrar('luisa@demo.sciadv.test'), amb.entrar('rafael@demo.sciadv.test'),
  ]);
}, 900_000);

afterAll(async () => {
  writeFileSync(join(import.meta.dirname, 'resultado.json'), JSON.stringify(resultado, null, 2));
  await amb.parar();
});

describe('desempenho com volume de escritório médio', () => {
  it('106: tempo das consultas das telas principais', async () => {
    const lista = (await amb.req('GET', '/processos?status=todos', undefined, helena)).corpo as { id: string }[];
    const processo = lista[Math.floor(lista.length / 2)]!.id;
    const clientes = (await amb.req('GET', '/clientes', undefined, helena)).corpo as { id: string }[];
    const cliente = clientes[Math.floor(clientes.length / 2)]!.id;
    const hoje = new Date().toISOString().slice(0, 10);
    const daqui = new Date(Date.now() + 13 * 86_400_000).toISOString().slice(0, 10);
    const telas: [string, string][] = [
      ['Meu dia', '/cockpit'],
      ['Processos (lista)', '/processos'],
      ['Processos (todos)', '/processos?status=todos'],
      ['Processos (busca)', '/processos?busca=Volume%2002500'],
      ['Ficha do processo', `/processos/${processo}`],
      ['Linha do tempo', `/processos/${processo}/linha-do-tempo`],
      ['Prazos abertos', '/prazos'],
      ['Prazos por pessoa', '/prazos/painel'],
      ['Tarefas (todas)', '/tarefas?escopo=todas'],
      ['Agenda (2 semanas)', `/agenda?de=${hoje}&ate=${daqui}`],
      ['Intimações', '/intimacoes'],
      ['Clientes', '/clientes'],
      ['Ficha do cliente', `/clientes/${cliente}`],
      ['Alertas', '/alertas'],
      ['Financeiro (resumo)', '/financeiro/resumo'],
      ['Financeiro (a receber)', '/financeiro/lancamentos?natureza=receita&situacao=pendente'],
      ['DRE do ano', '/financeiro/dre'],
      ['Fluxo projetado', '/financeiro/fluxo-projetado'],
      ['Relatório de processos', '/relatorios/processos?status=todos'],
      ['Produtividade', '/equipe/produtividade'],
      ['Modo apresentação', '/apresentacao'],
    ];
    const medidas = [];
    for (const [nome, caminho] of telas) medidas.push({ tela: nome, ...(await cronometrar(caminho, helena)) });
    resultado.telas = medidas;
    console.table(medidas.map((m) => ({ tela: m.tela, status: m.status, mediana_ms: m.mediana, max_ms: m.max, kb: m.kb })));
    expect(medidas.every((m) => m.status === 200)).toBe(true);
  }, 600_000);

  it('107: 20 pessoas usando ao mesmo tempo por 60 segundos', async () => {
    const tokens = [helena, luisa, rafael];
    const lista = (await amb.req('GET', '/processos', undefined, helena)).corpo as { id: string }[];
    const caminhos = ['/cockpit', '/processos', '/prazos', '/tarefas?escopo=minhas', '/alertas', '/intimacoes', '/clientes'];
    const tempos: number[] = [];
    const porTipo: Record<string, number[]> = { leitura: [], ficha: [], escrita: [] };
    let erros = 0;
    let pedidos = 0;
    const fim = Date.now() + 60_000;
    const pessoa = async (k: number) => {
      const token = tokens[k % tokens.length]!;
      let i = 0;
      while (Date.now() < fim) {
        i++;
        const t = performance.now();
        let tipo: 'leitura' | 'ficha' | 'escrita' = 'leitura';
        let r: Response;
        try {
          if (i % 10 === 0) {
            tipo = 'escrita';
            r = await fetch(`${amb.api}/timesheet`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
              body: JSON.stringify({ data: new Date().toISOString().slice(0, 10), tempo: '0:15', descricao: `carga ${k}-${i}` }) });
          } else if (i % 3 === 0) {
            tipo = 'ficha';
            r = await fetch(`${amb.api}/processos/${lista[(k * 37 + i) % lista.length]!.id}`, { headers: { authorization: `Bearer ${token}` } });
          } else {
            r = await fetch(`${amb.api}${caminhos[(k + i) % caminhos.length]}`, { headers: { authorization: `Bearer ${token}` } });
          }
          await r.arrayBuffer();
          if (!r.ok) erros++;
        } catch {
          erros++;
        }
        const ms = performance.now() - t;
        tempos.push(ms);
        porTipo[tipo]!.push(ms);
        pedidos++;
        // Uma pessoa real não clica sem parar: 1 a 3 segundos entre uma ação e outra.
        await new Promise((res) => setTimeout(res, 1000 + ((k * 7 + i * 13) % 2000)));
      }
    };
    await Promise.all(Array.from({ length: 20 }, (_, k) => pessoa(k)));
    const resumo = {
      pessoas: 20, segundos: 60, pedidos, erros, porSegundo: Math.round((pedidos / 60) * 10) / 10,
      p50: Math.round(pct(tempos, 50)), p95: Math.round(pct(tempos, 95)), max: Math.round(Math.max(...tempos)),
      porTipo: Object.fromEntries(Object.entries(porTipo).filter(([, v]) => v.length).map(([k, v]) => [k, { n: v.length, p50: Math.round(pct(v, 50)), p95: Math.round(pct(v, 95)) }])),
    };
    resultado.carga = resumo;
    console.log('CARGA', JSON.stringify(resumo));
    expect(erros).toBe(0);
  }, 300_000);
});
