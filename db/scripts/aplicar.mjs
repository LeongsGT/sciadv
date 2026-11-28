// Aplica migrações e seeds, em ordem, numa instância PGlite (ou qualquer objeto com exec()).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const raizDb = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function aplicarSql(db, pastas = ['migrations', 'seeds']) {
  for (const pasta of pastas) {
    const arquivos = readdirSync(join(raizDb, pasta)).filter((f) => f.endsWith('.sql')).sort();
    for (const arq of arquivos) {
      try {
        await db.exec(readFileSync(join(raizDb, pasta, arq), 'utf8'));
      } catch (e) {
        throw new Error(`Erro em ${pasta}/${arq}: ${e.message}`);
      }
    }
  }
}
