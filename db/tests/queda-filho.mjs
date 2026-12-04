// Processo que os testes de queda derrubam no meio do trabalho (tests/quedas.mjs).
//   node tests/queda-filho.mjs migrar <pasta-do-banco>
//   node tests/queda-filho.mjs backup <pasta-do-banco> <pasta-backups> <pasta-arquivos>
import { PGlite } from '@electric-sql/pglite';
import { aplicarPendentes } from '../scripts/aplicar.mjs';
import { fazerBackup } from '../scripts/backup.mjs';

const [modo, banco, backups, arquivos] = process.argv.slice(2);
const db = await PGlite.create({ dataDir: banco });
if (modo === 'migrar') {
  await aplicarPendentes(db);
  console.log('PRONTO');
} else {
  process.stdout.write('PRONTO\n');
  for (;;) await fazerBackup(db, backups, arquivos);
}
