// Cobertura dos testes da API (backlog 214). A API roda num processo à parte nos testes de ponta a
// ponta: ela grava a cobertura do V8 (NODE_V8_COVERAGE) e o c8 traduz para os arquivos .ts pelos
// source maps. Falha se ficar abaixo do piso de .c8rc.json.
// Uso: pnpm --filter @sciadv/api cobertura  (depois de nest build, que o script do pacote já faz)
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const pasta = join(raiz, 'coverage', 'v8');
rmSync(join(raiz, 'coverage'), { recursive: true, force: true });
mkdirSync(pasta, { recursive: true });

const rodar = (cmd, args, env = {}) => spawnSync(cmd, args, { cwd: raiz, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...env } }).status ?? 1;

const testes = rodar('pnpm', ['exec', 'vitest', 'run'], { SCIADV_COBERTURA: pasta });
const relatorio = rodar('pnpm', ['exec', 'c8', 'report', '--temp-directory', pasta]);
const piso = rodar('pnpm', ['exec', 'c8', 'check-coverage', '--temp-directory', pasta]);
process.exit(testes || relatorio || piso);
