// Postgres embutido (PGlite) exposto pelo protocolo do Postgres.
//
// Desenvolvimento (pnpm db:dev): banco em memória, recriado a cada início com migrações,
// seeds e dados de demonstração.
//   postgres://postgres:postgres@localhost:5433/postgres
//
// App de desktop: SCIADV_DB_DIR aponta para a pasta onde os dados ficam salvos.
// A cada abertura, aplica só as migrações que ainda faltam (registradas em
// public.sciadv_migracoes), então atualizar o app atualiza o banco sem perder dados.
//
// Variáveis: DB_PORTA (padrão 5433), SCIADV_DB_DIR (opcional), SCIADV_PAI_PID (opcional),
// SCIADV_BACKUP_DIR e SCIADV_ARQUIVOS_DIR (backup diário e restauração, ver backup.mjs).
// Limitação: o PGlite tem uma única sessão. Use PG_POOL_MAX=1 na API.
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { aplicarPendentes } from './aplicar.mjs';
import { agendarBackups, prepararRestauracao } from './backup.mjs';

const porta = Number(process.env.DB_PORTA ?? 5433);
const pasta = process.env.SCIADV_DB_DIR;
const pastaBackups = process.env.SCIADV_BACKUP_DIR;

// Restauração pedida na tela de Configurações: troca a pasta do banco antes de abrir.
const restaurar = pasta && pastaBackups ? prepararRestauracao(pastaBackups, pasta) : null;
const db = pasta
  ? await PGlite.create({ dataDir: pasta, ...(restaurar ? { loadDataDir: restaurar } : {}) })
  : await PGlite.create();
const aplicados = await aplicarPendentes(db);
console.log(`[db] Banco ${pasta ? `em ${pasta}` : 'em memória'}: ${aplicados.length} arquivo(s) aplicado(s)${aplicados.length ? `: ${aplicados.join(', ')}` : ''}`);

const servidor = new PGLiteSocketServer({ db, port: porta, host: '127.0.0.1' });
await servidor.start();
console.log(`[db] Postgres em postgres://postgres:postgres@localhost:${porta}/postgres`);

// Backup diário automático e "Fazer backup agora" (só com banco em pasta).
if (pasta && pastaBackups) agendarBackups(db, pastaBackups, process.env.SCIADV_ARQUIVOS_DIR);

const parar = async () => {
  await servidor.stop();
  await db.close();
  process.exit(0);
};
process.on('SIGINT', parar);
process.on('SIGTERM', parar);

// No app de desktop: se o processo principal sumir (ex.: encerrado à força), o banco
// fecha também, para não deixar a pasta de dados presa e travar a próxima abertura.
const pai = Number(process.env.SCIADV_PAI_PID);
if (pai) {
  setInterval(() => {
    try {
      process.kill(pai, 0);
    } catch {
      parar();
    }
  }, 2000).unref();
}
