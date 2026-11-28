import { existsSync } from 'node:fs';

// Carrega apps/api/.env em desenvolvimento (Node 22+). Em produção as variáveis vêm do ambiente.
if (existsSync('.env')) process.loadEnvFile('.env');

function obrigatoria(nome: string): string {
  const valor = process.env[nome];
  if (!valor) throw new Error(`Variável de ambiente ${nome} não definida (veja apps/api/.env.example)`);
  return valor;
}

export type ModoAuth = 'dev' | 'desligado';

const producao = process.env.NODE_ENV === 'production';
const modoAuth = (process.env.AUTH_MODE ?? 'desligado') as ModoAuth;

if (producao && modoAuth === 'dev') {
  throw new Error('AUTH_MODE=dev não pode ser usado com NODE_ENV=production');
}

export const config = {
  porta: Number(process.env.API_PORT ?? 3001),
  origemWeb: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  bancoUrl: obrigatoria('DATABASE_URL'),
  papelBanco: process.env.DB_ROLE ?? 'sciadv_app',
  poolMax: Number(process.env.PG_POOL_MAX ?? 10),
  modoAuth,
} as const;
