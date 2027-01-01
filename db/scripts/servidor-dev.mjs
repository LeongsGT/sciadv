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
// PostgreSQL de verdade (backlog 123, escritórios maiores): com SCIADV_POSTGRES_URL, este processo
// não abre o PGlite. Aplica as migrações pendentes no PostgreSQL, abre DB_PORTA só para avisar que
// está pronto e cuida da cópia dos documentos (o backup do banco fica com o próprio PostgreSQL:
// pg_dump, ver docs/POSTGRES.md). A API usa a mesma URL, com mais conexões.
//
// Variáveis: DB_PORTA (padrão 5433), SCIADV_DB_DIR (opcional), SCIADV_PAI_PID (opcional),
// SCIADV_BACKUP_DIR e SCIADV_ARQUIVOS_DIR (backup diário e restauração, ver backup.mjs),
// SCIADV_POSTGRES_URL (opcional).
// Limitação: o PGlite tem uma única sessão. Use PG_POOL_MAX=1 na API.
import { createServer } from 'node:net';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { abrirBanco } from './abrir.mjs';
import { aplicarPendentes } from './aplicar.mjs';
import { agendarBackups, agendarCopiaDocumentos, prepararRestauracao } from './backup.mjs';
import { abrirPostgres } from './postgres.mjs';

const porta = Number(process.env.DB_PORTA ?? 5433);
const pasta = process.env.SCIADV_DB_DIR;
const pastaBackups = process.env.SCIADV_BACKUP_DIR;
const urlPostgres = process.env.SCIADV_POSTGRES_URL;

const vigiarPai = (parar) => {
  // No app de desktop: se o processo principal sumir (ex.: encerrado à força), o banco
  // fecha também, para não deixar a pasta de dados presa e travar a próxima abertura.
  const pai = Number(process.env.SCIADV_PAI_PID);
  if (!pai) return;
  setInterval(() => {
    try {
      process.kill(pai, 0);
    } catch {
      parar();
    }
  }, 2000).unref();
};

if (urlPostgres) {
  const pg = await abrirPostgres(urlPostgres);
  const aplicados = await aplicarPendentes(pg, process.env.SCIADV_POSTGRES_DEMO === 'nao' ? ['migrations', 'seeds'] : undefined);
  console.log(`[db] PostgreSQL ${pg.descricao}: ${aplicados.length} arquivo(s) aplicado(s)${aplicados.length ? `: ${aplicados.join(', ')}` : ''}`);
  await pg.fechar();
  if (pastaBackups) agendarCopiaDocumentos(pastaBackups, process.env.SCIADV_ARQUIVOS_DIR);
  const pronto = createServer((s) => s.end()).listen(porta, '127.0.0.1');
  const parar = () => { pronto.close(); process.exit(0); };
  process.on('SIGINT', parar);
  process.on('SIGTERM', parar);
  vigiarPai(parar);
  console.log('[db] Pronto (PostgreSQL externo).');
} else {
  // Restauração pedida na tela de Configurações: troca a pasta do banco antes de abrir.
  const restaurar = pasta && pastaBackups ? prepararRestauracao(pastaBackups, pasta) : null;
  // Segunda tentativa do app de desktop depois de uma parada na abertura: o PostgreSQL escreve o
  // próprio registro, para o motivo aparecer na tela e em banco.log.
  const debug = process.env.SCIADV_DB_DEBUG ? 1 : undefined;
  let etapa = 'abrir a pasta do banco';
  let db;
  let aplicados;
  try {
    console.log(`[db] Abrindo o banco ${pasta ? `em ${pasta}` : 'em memória'}${debug ? ' (registro detalhado)' : ''}`);
    db = pasta
      ? await abrirBanco(pasta, { ...(restaurar ? { loadDataDir: restaurar } : {}), ...(debug ? { debug } : {}) })
      : await PGlite.create(debug ? { debug } : undefined);
    etapa = 'atualizar o banco para esta versão';
    aplicados = await aplicarPendentes(db);
  } catch (erro) {
    console.error(`[db] Não deu para ${etapa}: ${erro?.message ?? erro}`);
    if (erro?.stack) console.error(erro.stack);
    process.exit(1);
  }
  console.log(`[db] Banco ${pasta ? `em ${pasta}` : 'em memória'}: ${aplicados.length} arquivo(s) aplicado(s)${aplicados.length ? `: ${aplicados.join(', ')}` : ''}`);
  // Só para medições (backlog 106 e 107), com o banco em memória: um SQL extra depois das migrações.
  if (!pasta && process.env.SCIADV_SQL_EXTRA) {
    const { readFileSync } = await import('node:fs');
    const inicio = Date.now();
    await db.exec(readFileSync(process.env.SCIADV_SQL_EXTRA, 'utf8'));
    console.log(`[db] SQL extra aplicado em ${Math.round((Date.now() - inicio) / 1000)} s.`);
  }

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
  vigiarPai(parar);
}
