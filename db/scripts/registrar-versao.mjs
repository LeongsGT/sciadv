// Registra os arquivos do banco de uma versão publicada (backlog 202): nome e hash de cada
// migração, seed e arquivo de demonstração que a versão levou. O teste db/tests/atualizacao.mjs
// usa isso para conferir que nenhum desses arquivos mudou depois de publicado e para atualizar um
// banco daquela versão até a atual.
// Uso, antes de criar a tag (ou depois, com a tag já existente):
//   node db/scripts/registrar-versao.mjs v0.4.0          (a partir da tag)
//   node db/scripts/registrar-versao.mjs v0.4.0 --atual  (a partir dos arquivos de agora)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { raizDb } from './aplicar.mjs';

const versao = process.argv[2];
if (!/^v\d+\.\d+\.\d+$/.test(versao ?? '')) {
  console.error('Uso: node db/scripts/registrar-versao.mjs vX.Y.Z [--atual]');
  process.exit(1);
}
const atual = process.argv.includes('--atual');
const hash = (b) => createHash('sha256').update(b).digest('hex');
const arquivos = {};

for (const pasta of ['migrations', 'seeds', 'dev']) {
  const nomes = atual
    ? readdirSync(join(raizDb, pasta)).filter((f) => f.endsWith('.sql'))
    : execFileSync('git', ['ls-tree', '--name-only', `${versao}:db/${pasta}/`], { encoding: 'utf8' }).split('\n').filter((f) => f.endsWith('.sql'));
  for (const nome of nomes.sort()) {
    const conteudo = atual
      ? readFileSync(join(raizDb, pasta, nome))
      : execFileSync('git', ['show', `${versao}:db/${pasta}/${nome}`]);
    // Hash sem diferença de fim de linha (o Git no Windows pode trocar LF por CRLF).
    arquivos[`${pasta}/${nome}`] = hash(Buffer.from(conteudo.toString('utf8').replace(/\r\n/g, '\n')));
  }
}

mkdirSync(join(raizDb, 'versoes'), { recursive: true });
writeFileSync(join(raizDb, 'versoes', `${versao}.json`), `${JSON.stringify({ versao, arquivos }, null, 2)}\n`);
console.log(`db/versoes/${versao}.json: ${Object.keys(arquivos).length} arquivos`);
