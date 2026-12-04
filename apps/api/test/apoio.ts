// Apoio dos testes de ponta a ponta (backlog 212): cada arquivo de teste sobe o próprio ambiente
// (banco, API e serviços falsos), com os logins da demonstração prontos. Os arquivos rodam em
// paralelo; com PostgreSQL (CI), cada um ganha um banco só dele.
import pg from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { Ambiente } from './ambiente.js';

export const amb = new Ambiente();
export let helena = '';
export let luisa = '';
export let rafael = '';

/** Com SCIADV_TESTE_POSTGRES_URL, troca o banco do ambiente por um novo, recriado a cada execução. */
export async function bancoProprio(nome: string) {
  const base = process.env.SCIADV_TESTE_POSTGRES_URL;
  if (!base) return;
  const banco = `sciadv_${nome.replace(/[^a-z0-9]/g, '_')}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`drop database if exists ${banco} with (force)`);
  await admin.query(`create database ${banco}`);
  await admin.end();
  const url = new URL(base);
  url.pathname = `/${banco}`;
  process.env.SCIADV_TESTE_POSTGRES_URL = url.toString();
}

/** Sobe o ambiente antes dos testes do arquivo e o derruba no fim. */
export function prepararAmbiente(nome: string) {
  beforeAll(async () => {
    await bancoProprio(nome);
    await amb.iniciar();
    [helena, luisa, rafael] = await Promise.all([
      amb.entrar('helena@demo.sciadv.test'), amb.entrar('luisa@demo.sciadv.test'), amb.entrar('rafael@demo.sciadv.test'),
    ]);
  }, 180_000);
  afterAll(async () => {
    await amb.parar();
  });
}

export const alertasDe = async (token: string) =>
  (await amb.req('GET', '/alertas', undefined, token)).corpo as { tipo: string; titulo: string; nivel: string; id: string }[];
