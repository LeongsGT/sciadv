// Junta a API compilada (apps/api/dist) e todas as suas dependências num arquivo só, main.mjs.
//
// Por quê: copiada do jeito antigo, a API levava cerca de 8.600 arquivos para o computador do
// escritório. Instalar milhares de arquivos pequenos é o que deixava a instalação lenta (o
// antivírus examina um por um) e gerava caminhos compridos demais para o Windows.
//
// Ficam de fora do arquivo único, em node_modules ao lado dele, só os pacotes que leem arquivos
// próprios do disco enquanto rodam: o OCR (motor e idioma) e o leitor de PDF.
//
// Uso: node scripts/empacotar-api.mjs <pasta de saída>
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const pastaApi = join(raiz, 'apps', 'api');

/** Pacotes que ficam soltos, ao lado do arquivo único. */
export const SOLTOS = ['tesseract.js', '@tesseract.js-data/por', 'unpdf', 'pg-native'];

/** Módulos opcionais do NestJS que o SciAdv não usa: o próprio Nest só os procura se forem pedidos. */
const OPCIONAIS_NEST = ['@nestjs/microservices', '@nestjs/websockets', 'class-transformer', 'class-validator'];

const ehExterno = (id) =>
  id.startsWith('node:')
  || [...SOLTOS, ...OPCIONAIS_NEST].some((p) => id === p || id.startsWith(`${p}/`));

// O arquivo único é um módulo ES, mas boa parte das dependências foi escrita no formato antigo
// (CommonJS) e usa require, __dirname e __filename. Estas linhas no topo dão isso a elas.
const CABECALHO = [
  "import { createRequire as __sciadvRequire } from 'node:module';",
  "import { fileURLToPath as __sciadvCaminho } from 'node:url';",
  "import { dirname as __sciadvPasta } from 'node:path';",
  'const require = __sciadvRequire(import.meta.url);',
  'const __filename = __sciadvCaminho(import.meta.url);',
  'const __dirname = __sciadvPasta(__filename);',
].join(' ');

/** Copia um pacote e as dependências dele (de produção) para destino/node_modules, sem links. */
function copiarComDependencias(nome, deOnde, destino, vistos = new Set()) {
  if (vistos.has(nome)) return;
  vistos.add(nome);
  // Procura como o Node procura: node_modules da pasta e das pastas acima. (Não dá para pedir
  // "pacote/package.json" ao require: vários pacotes não deixam.)
  let pastaPacote = null;
  for (let d = deOnde; ; d = dirname(d)) {
    const candidato = join(d, 'node_modules', nome);
    if (existsSync(join(candidato, 'package.json'))) { pastaPacote = realpathSync(candidato); break; }
    if (dirname(d) === d) break;
  }
  if (!pastaPacote) {
    if (nome === 'pg-native') return; // opcional do pg; não usamos
    throw new Error(`Não achei o pacote ${nome} (procurado a partir de ${deOnde}).`);
  }
  cpSync(pastaPacote, join(destino, 'node_modules', nome), { recursive: true, dereference: true });
  const pkg = JSON.parse(readFileSync(join(pastaPacote, 'package.json'), 'utf8'));
  for (const dep of Object.keys(pkg.dependencies ?? {})) copiarComDependencias(dep, pastaPacote, destino, vistos);
}

export async function empacotarApi(saida) {
  const entrada = join(pastaApi, 'dist', 'main.js');
  if (!existsSync(entrada)) throw new Error('apps/api/dist/main.js não existe: rode "pnpm --filter @sciadv/api build" antes.');
  rmSync(saida, { recursive: true, force: true });
  mkdirSync(saida, { recursive: true });

  const naoResolvidos = [];
  const pacote = await rolldown({
    input: entrada,
    platform: 'node',
    cwd: pastaApi,
    external: ehExterno,
    onwarn(aviso) {
      if (aviso.code === 'UNRESOLVED_IMPORT') naoResolvidos.push(aviso.message.split('\n')[0]);
    },
  });
  await pacote.write({ file: join(saida, 'main.mjs'), format: 'esm', codeSplitting: false, banner: CABECALHO });
  await pacote.close();
  // Se faltar um pacote que não está na lista de opcionais, a API quebraria só quando alguém
  // usasse aquela função. Melhor parar aqui.
  if (naoResolvidos.length) throw new Error(`Dependências não encontradas ao juntar a API:\n${naoResolvidos.join('\n')}`);

  for (const nome of SOLTOS) copiarComDependencias(nome, pastaApi, saida);
  const mb = (statSync(join(saida, 'main.mjs')).size / 1048576).toFixed(1);
  console.log(`api: main.mjs com ${mb} MB, mais ${SOLTOS.length - 1} pacotes soltos (OCR e PDF)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const saida = process.argv[2];
  if (!saida) throw new Error('Uso: node scripts/empacotar-api.mjs <pasta de saída>');
  await empacotarApi(resolve(saida));
}
