// Backup e restauração do banco do app de desktop (scripts/backup.mjs), com PGlite de verdade.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { fazerBackup, prepararRestauracao } from '../scripts/backup.mjs';

let falhas = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FALHA'} ${msg}`); if (!cond) falhas++; };

const raiz = mkdtempSync(join(tmpdir(), 'sciadv-backup-'));
const pastaBanco = join(raiz, 'banco');
const pastaBackups = join(raiz, 'backups');
const pastaArquivos = join(raiz, 'arquivos');
mkdirSync(join(pastaArquivos, 'escritorio'), { recursive: true });
writeFileSync(join(pastaArquivos, 'escritorio', 'doc-1.pdf'), '%PDF documento');

let db = await PGlite.create({ dataDir: pastaBanco });
await db.exec("create table t (x text); insert into t values ('antes do backup');");
const s = await fazerBackup(db, pastaBackups, pastaArquivos, { manual: true });
ok(!s.erro && existsSync(join(pastaBackups, s.arquivo)), `backup gravado (${s.arquivo}, ${s.tamanho} bytes)`);
ok(s.documentosNovos === 1 && existsSync(join(pastaBackups, 'arquivos', 'escritorio', 'doc-1.pdf')), 'documentos copiados');
ok((await fazerBackup(db, pastaBackups, pastaArquivos)).documentosNovos === 0, 'segundo backup só copia documentos novos');
ok(JSON.parse(readFileSync(join(pastaBackups, 'situacao.json'), 'utf8')).arquivo !== undefined, 'situacao.json atualizado');

await db.exec("insert into t values ('depois do backup');");
await db.close();

writeFileSync(join(pastaBackups, 'restaurar.json'), JSON.stringify({ arquivo: s.arquivo }));
const blob = prepararRestauracao(pastaBackups, pastaBanco);
ok(blob !== null && !existsSync(join(pastaBackups, 'restaurar.json')), 'pedido de restauração atendido e removido');
ok(readdirSync(raiz).some((n) => n.startsWith('banco-antes-da-restauracao-')), 'banco anterior guardado à parte');
db = await PGlite.create({ dataDir: pastaBanco, loadDataDir: blob });
const linhas = (await db.query('select x from t order by x')).rows.map((r) => r.x);
ok(linhas.length === 1 && linhas[0] === 'antes do backup', `banco voltou ao estado do backup (${linhas.join(', ')})`);
await db.close();

writeFileSync(join(pastaBackups, 'restaurar.json'), JSON.stringify({ arquivo: '../../etc/passwd' }));
ok(prepararRestauracao(pastaBackups, pastaBanco) === null && existsSync(pastaBanco), 'nome de arquivo malicioso é ignorado');

console.log(falhas === 0 ? '\nBackup: todas as verificações passaram.' : `\nBackup: ${falhas} falha(s).`);
process.exit(falhas === 0 ? 0 : 1);
