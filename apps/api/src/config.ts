import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';

// Carrega apps/api/.env em desenvolvimento (Node 22+). Em produção as variáveis vêm do ambiente.
if (existsSync('.env')) process.loadEnvFile('.env');

function obrigatoria(nome: string): string {
  const valor = process.env[nome];
  if (!valor) throw new Error(`Variável de ambiente ${nome} não definida (veja apps/api/.env.example)`);
  return valor;
}

// dev: além do login, aceita x-escritorio-id e x-usuario-id por cabeçalho (testes e desenvolvimento).
// token: só sessão de login (Authorization: Bearer). Padrão.
export type ModoAuth = 'dev' | 'token';

const producao = process.env.NODE_ENV === 'production';
const modoAuth: ModoAuth = process.env.AUTH_MODE === 'dev' ? 'dev' : 'token';

if (producao && modoAuth === 'dev') {
  throw new Error('AUTH_MODE=dev não pode ser usado com NODE_ENV=production');
}

// Segredo que assina as sessões. Sem ele, um segredo aleatório vale até a API reiniciar.
const segredoSessao = process.env.SCIADV_SEGREDO_SESSAO ?? randomBytes(32).toString('hex');

export const config = {
  porta: Number(process.env.API_PORT ?? 3001),
  origemWeb: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  bancoUrl: obrigatoria('DATABASE_URL'),
  papelBanco: process.env.DB_ROLE ?? 'sciadv_app',
  poolMax: Number(process.env.PG_POOL_MAX ?? 10),
  pastaArquivos: process.env.SCIADV_ARQUIVOS_DIR ?? 'arquivos',
  modoAuth,
  segredoSessao,
} as const;
