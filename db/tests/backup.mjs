// Backup e restauração do banco do app de desktop (scripts/backup.mjs), com PGlite de verdade.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { aApagar, fazerBackup, prepararRestauracao, testarRestauracao } from '../scripts/backup.mjs';
import { aplicarPendentes } from '../scripts/aplicar.mjs';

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

// Retenção (backlog 129): backups a cada hora ficam 48 h; antes disso, o último de cada dia, por 14 dias.
const nomeEm = (d) => `sciadv-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}0000.tar.gz`;
const agora = new Date(2026, 11, 20, 12, 0, 0).getTime();
const horarios = Array.from({ length: 24 * 30 }, (_, i) => nomeEm(new Date(agora - i * 60 * 60 * 1000)));
const saem = new Set(aApagar(horarios, agora));
const ficam = horarios.filter((n) => !saem.has(n));
ok(horarios.slice(0, 48).every((n) => !saem.has(n)), 'as últimas 48 horas ficam todas');
const diasAntigos = new Set(ficam.filter((n) => agora - new Date(n.slice(7, 17)).getTime() > 3 * 86400000).map((n) => n.slice(7, 17)));
ok(ficam.length <= 48 + 14 && diasAntigos.size <= 13, `um por dia depois disso, até 14 dias (${ficam.length} ficam)`);

// Teste de restauração (backlog 122): um banco de verdade, com as migrações e a demonstração.
const pastaTeste = join(raiz, 'teste');
const completo = await PGlite.create();
await aplicarPendentes(completo);
const b = await fazerBackup(completo, pastaTeste, pastaArquivos);
await completo.close();
const t = await testarRestauracao(pastaTeste);
ok(t.ok && t.arquivo === b.arquivo && t.contagens.escritorios >= 1 && t.contagens.migracoes > 40, `teste de restauração ok (${JSON.stringify(t.contagens)})`);
ok(JSON.parse(readFileSync(join(pastaTeste, 'teste-restauracao.json'), 'utf8')).ok === true, 'teste-restauracao.json gravado');
writeFileSync(join(pastaTeste, 'sciadv-2099-01-01-000000-manual.tar.gz'), 'isto não é um backup');
const ruim = await testarRestauracao(pastaTeste);
ok(!ruim.ok && ruim.erro, `backup danificado é apontado (${ruim.erro?.slice(0, 60)})`);

console.log(falhas === 0 ? '\nBackup: todas as verificações passaram.' : `\nBackup: ${falhas} falha(s).`);
process.exit(falhas === 0 ? 0 : 1);
