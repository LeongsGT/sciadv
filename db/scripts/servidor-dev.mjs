// Postgres embutido (PGlite) exposto pelo protocolo do Postgres.
//
// Desenvolvimento (pnpm db:dev): banco em memória, recriado a cada início com migrações,
// seeds e dados de demonstração.
//   postgres://postgres:postgres@localhost:5433/postgres
//
// App de desktop: SCIADV_DB_DIR aponta para a pasta onde os dados ficam salvos.
// Na primeira vez o banco é criado e populado; nas seguintes, só é aberto.
//
// Variáveis: DB_PORTA (padrão 5433), SCIADV_DB_DIR (opcional).
// Limitação: o PGlite tem uma única sessão. Use PG_POOL_MAX=1 na API.
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { aplicarSql } from './aplicar.mjs';

const porta = Number(process.env.DB_PORTA ?? 5433);
const pasta = process.env.SCIADV_DB_DIR;

const db = pasta ? await PGlite.create({ dataDir: pasta }) : await PGlite.create();
const { rows } = await db.query(`select to_regclass('app.escritorios') is not null as existe`);
if (rows[0]?.existe) {
  console.log(`[db] Banco aberto em ${pasta}`);
} else {
  await aplicarSql(db, ['migrations', 'seeds', 'dev']);
  console.log(`[db] Banco criado${pasta ? ` em ${pasta}` : ' em memória'} com o escritório de demonstração`);
}

const servidor = new PGLiteSocketServer({ db, port: porta, host: '127.0.0.1' });
await servidor.start();
console.log(`[db] Postgres em postgres://postgres:postgres@localhost:${porta}/postgres`);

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
