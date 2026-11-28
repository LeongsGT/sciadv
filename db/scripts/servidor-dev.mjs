// Postgres de desenvolvimento sem Docker: PGlite em memória exposto pelo protocolo do Postgres.
// A cada início o banco é recriado do zero com migrações, seeds e dados de demonstração.
//
//   pnpm db:dev          → postgres://postgres:postgres@localhost:5433/postgres
//   DB_PORTA=5434 pnpm db:dev
//
// Limitação: o PGlite tem uma única sessão. Use PG_POOL_MAX=1 na API.
// Para um Postgres real, use o docker-compose.yml da raiz.
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { aplicarSql } from './aplicar.mjs';

const porta = Number(process.env.DB_PORTA ?? 5433);

const db = await PGlite.create();
await aplicarSql(db, ['migrations', 'seeds', 'dev']);

const servidor = new PGLiteSocketServer({ db, port: porta, host: '127.0.0.1' });
await servidor.start();
console.log(`[db] Postgres de desenvolvimento em postgres://postgres:postgres@localhost:${porta}/postgres`);
console.log('[db] Escritório de demonstração carregado (veja db/dev/demo.sql).');

const parar = async () => {
  await servidor.stop();
  await db.close();
  process.exit(0);
};
process.on('SIGINT', parar);
process.on('SIGTERM', parar);
