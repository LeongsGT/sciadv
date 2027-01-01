// Testes de queda (backlog 225): o processo é derrubado no meio da migração e do backup, como numa
// queda de energia, e na volta nada pode estar perdido, duplicado ou pela metade.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { abrirBanco } from '../scripts/abrir.mjs';
import { aplicarPendentes, raizDb } from '../scripts/aplicar.mjs';
import { fazerBackup, testarRestauracao } from '../scripts/backup.mjs';

let falhas = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FALHA'} ${msg}`); if (!cond) falhas++; };
const filho = join(dirname(fileURLToPath(import.meta.url)), 'queda-filho.mjs');
const hash = (arq) => createHash('sha256').update(readFileSync(arq)).digest('hex');
const total = ['migrations', 'seeds', 'dev'].reduce((t, p) => t + readdirSync(join(raizDb, p)).filter((f) => f.endsWith('.sql')).length, 0);

/** Sobe o processo e derruba depois de `ms` (contados a partir do "PRONTO", se pedido). */
function derrubar(args, ms, { depoisDePronto = false } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [filho, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let terminou = false;
    p.on('exit', () => { terminou = true; resolve(terminou); });
    const matar = () => setTimeout(() => { if (!terminou) p.kill('SIGKILL'); }, ms);
    if (depoisDePronto) p.stdout.on('data', (d) => { if (String(d).includes('PRONTO')) matar(); });
    else matar();
  });
}

// 1. Migração derrubada em momentos diferentes: a próxima abertura termina tudo, sem erro.
for (const ms of [800, 2500, 5000]) {
  const dir = mkdtempSync(join(tmpdir(), 'sciadv-queda-migracao-'));
  await derrubar(['migrar', dir], ms);
  const db = await abrirBanco(dir);
  let erro = null;
  try { await aplicarPendentes(db); } catch (e) { erro = e.message; }
  const registradas = erro ? -1 : Number((await db.query('select count(*)::int n from public.sciadv_migracoes')).rows[0].n);
  const escritorios = erro ? 0 : Number((await db.query('select count(*)::int n from app.escritorios')).rows[0].n);
  ok(!erro && registradas === total && escritorios === 1, `migração derrubada aos ${ms} ms: na volta, ${registradas} de ${total} arquivos e o banco completo${erro ? ` (erro: ${erro})` : ''}`);
  await db.close();
}

// 1b. Criação do banco derrubada no começo (ainda criando a pasta): a próxima abertura recomeça.
for (const ms of [300, 900, 1500]) {
  const dir = join(mkdtempSync(join(tmpdir(), 'sciadv-queda-criacao-')), 'banco');
  await derrubar(['migrar', dir], ms);
  let erro = null;
  try {
    const db = await abrirBanco(dir);
    await aplicarPendentes(db);
    await db.close();
  } catch (e) { erro = e.message; }
  ok(!erro, `criação derrubada aos ${ms} ms: o banco abre na volta${erro ? ` (erro: ${erro})` : ''}`);
}

// 2. Backup derrubado no meio (do dump ou da cópia dos documentos).
const base = mkdtempSync(join(tmpdir(), 'sciadv-queda-backup-'));
const pastaBanco = join(base, 'banco');
const pastaBackups = join(base, 'backups');
const pastaArquivos = join(base, 'arquivos');
mkdirSync(join(pastaArquivos, 'escritorio'), { recursive: true });
for (let i = 0; i < 300; i++) writeFileSync(join(pastaArquivos, 'escritorio', `doc-${i}.pdf`), Buffer.alloc(200_000, i % 251));
{
  const db = await PGlite.create({ dataDir: pastaBanco });
  await aplicarPendentes(db);
  await db.close();
}
for (const ms of [50, 400, 1500]) await derrubar(['backup', pastaBanco, pastaBackups, pastaArquivos], ms, { depoisDePronto: true });

const db = await PGlite.create({ dataDir: pastaBanco });
const s = await fazerBackup(db, pastaBackups, pastaArquivos);
await db.close();
ok(!s.erro, `backup depois das quedas: ${s.arquivo ?? s.erro}`);
ok(!readdirSync(pastaBackups).some((n) => n.endsWith('.parcial')), 'nenhuma sobra .parcial na pasta de backups');
const copiados = readdirSync(join(pastaBackups, 'arquivos', 'escritorio'));
ok(!copiados.some((n) => n.endsWith('.copiando')), 'nenhum documento pela metade (.copiando)');
const diferentes = readdirSync(join(pastaArquivos, 'escritorio')).filter((n) =>
  !existsSync(join(pastaBackups, 'arquivos', 'escritorio', n)) || hash(join(pastaArquivos, 'escritorio', n)) !== hash(join(pastaBackups, 'arquivos', 'escritorio', n)));
ok(diferentes.length === 0, `os 300 documentos estão inteiros no backup${diferentes.length ? ` (diferentes: ${diferentes.slice(0, 3).join(', ')})` : ''}`);
ok((await testarRestauracao(pastaBackups)).ok, 'o backup mais novo abre no teste de restauração');

if (falhas) {
  console.error(`\n${falhas} verificação(ões) falharam`);
  process.exit(1);
}
console.log('\nquedas: tudo certo');
