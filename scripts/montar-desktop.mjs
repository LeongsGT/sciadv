// Monta build/desktop com tudo o que o app de desktop embute:
//   build/desktop/db              banco (PGlite) com migrações, seeds e demonstração
//   build/desktop/api/main.mjs    a API inteira num arquivo só (scripts/empacotar-api.mjs)
//   build/desktop/web.asar        a interface (Next.js) num pacote único
//   build/desktop/iniciar-web.cjs quem sobe a interface de dentro do pacote
// Depois rode o empacotamento em apps/desktop (pnpm --filter @sciadv/desktop empacotar).
//
// Antes eram cerca de 17 mil arquivos soltos. Instalar milhares de arquivos pequenos é o que
// deixava a instalação lenta (o antivírus examina um por um) e criava caminhos compridos demais
// para o Windows. Agora são algumas centenas, quase todos do banco.
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPackage } from '@electron/asar';
import { empacotarApi } from './empacotar-api.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const destino = join(raiz, 'build', 'desktop');
const tmp = join(raiz, 'build', 'tmp');

const rodar = (cmd) => {
  console.log(`\n$ ${cmd}`);
  execSync(cmd, { cwd: raiz, stdio: 'inherit' });
};
const copiar = (de, para) => cpSync(de, para, { recursive: true, dereference: true });

// O pnpm guarda as dependências em node_modules/.pnpm/<pacote>/node_modules e liga tudo por
// links. Depois de copiar resolvendo os links, o Node não acha mais as dependências
// indiretas. Aqui cada pacote de .pnpm é copiado para o node_modules principal
// (a primeira versão encontrada vence), como num node_modules "plano".
function achatarPnpm(pasta) {
  const raizModulos = join(pasta, 'node_modules');
  const virtual = join(raizModulos, '.pnpm');
  if (!existsSync(virtual)) return 0;
  let copiados = 0;
  for (const entrada of readdirSync(virtual)) {
    const modulos = join(virtual, entrada, 'node_modules');
    if (!existsSync(modulos)) continue;
    for (const nome of readdirSync(modulos)) {
      const pacotes = nome.startsWith('@')
        ? readdirSync(join(modulos, nome)).map((sub) => `${nome}/${sub}`)
        : [nome];
      for (const p of pacotes) {
        const alvo = join(raizModulos, p);
        if (!existsSync(alvo)) {
          copiar(join(modulos, p), alvo);
          copiados++;
        }
      }
    }
  }
  return copiados;
}

rmSync(destino, { recursive: true, force: true });
rmSync(tmp, { recursive: true, force: true });
mkdirSync(destino, { recursive: true });

/**
 * Tira do pacote o que o app não usa para rodar (backlog 118): mapas e tipos do TypeScript,
 * documentação, as cópias para navegador do motor de OCR e o idioma que não usamos.
 * Devolve quantos MB saíram.
 */
function enxugar(pasta) {
  let bytes = 0;
  const apagar = (caminho) => {
    if (!existsSync(caminho)) return;
    const st = statSync(caminho);
    bytes += st.isDirectory() ? tamanhoPasta(caminho) : st.size;
    rmSync(caminho, { recursive: true, force: true });
  };
  const tamanhoPasta = (p) => readdirSync(p, { withFileTypes: true })
    .reduce((t, e) => t + (e.isDirectory() ? tamanhoPasta(join(p, e.name)) : statSync(join(p, e.name)).size), 0);
  const varrer = (p) => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const c = join(p, e.name);
      if (e.isDirectory()) { if (e.name === '__tests__') apagar(c); else varrer(c); }
      else if (/\.(map|d\.ts|d\.mts|d\.cts)$/.test(e.name) || /^(CHANGELOG|HISTORY)(\.md)?$/i.test(e.name)) apagar(c);
    }
  };
  const modulos = join(pasta, 'node_modules');
  if (!existsSync(modulos)) return 0;
  varrer(modulos);
  // OCR: no Node o tesseract.js carrega o .js + .wasm do núcleo; os .wasm.js são as cópias para
  // navegador (wasm embutido em base64). Todas as variantes do núcleo ficam: a escolha depende do
  // processador (simd) e de um detalhe da própria biblioteca.
  const core = join(modulos, 'tesseract.js-core');
  if (existsSync(core)) for (const f of readdirSync(core)) if (/\.wasm\.js$/.test(f)) apagar(join(core, f));
  apagar(join(modulos, '@tesseract.js-data', 'por', '4.0.0')); // usamos o 4.0.0_best_int
  apagar(join(modulos, '@anthropic-ai', 'sdk', 'src')); // fontes TypeScript; o pacote roda do .js
  return Math.round(bytes / 1024 / 1024);
}

// 1. Builds
rodar('pnpm --filter @sciadv/prazos build');
rodar('pnpm --filter @sciadv/api build');
rodar('pnpm --filter @sciadv/web build');

// 2. API: um arquivo só, mais os pacotes de OCR e PDF que leem arquivos próprios do disco.
await empacotarApi(join(destino, 'api'));
console.log(`api: ${enxugar(join(destino, 'api'))} MB a menos no pacote`);

// 2b. Banco: pacote isolado com dependências de produção em node_modules plano. Os testes do
// banco não vão para o computador do escritório.
{
  const saida = join(tmp, 'db');
  rodar(`pnpm --filter @sciadv/db --config.node-linker=hoisted deploy --prod --legacy "${saida}"`);
  copiar(saida, join(destino, 'db'));
  for (const sobra of ['tests', 'README.md']) rmSync(join(destino, 'db', sobra), { recursive: true, force: true });
  console.log(`db: ${enxugar(join(destino, 'db'))} MB a menos no pacote`);
}

// 3. Web: servidor standalone + arquivos estáticos.
const web = join(raiz, 'apps', 'web');
// Trava: nenhuma página pode sair do build com dados ou erro de API gravados no HTML.
// (Aconteceu na v0.2.0: o build pré-renderizou a tela de erro.)
for (const pagina of ['index.html', 'processos.html']) {
  const arq = join(web, '.next', 'server', 'app', pagina);
  if (existsSync(arq) && /não respondeu|Não foi possível falar com a API/.test(readFileSync(arq, 'utf8'))) {
    throw new Error(`${pagina} foi pré-renderizada com erro de API. As buscas de dados precisam de connection().`);
  }
}
const standalone = join(web, '.next', 'standalone');
if (!existsSync(join(standalone, 'apps', 'web', 'server.js'))) {
  throw new Error('Saída standalone do Next não encontrada. Confira output: "standalone" em next.config.ts.');
}
const montagemWeb = join(tmp, 'web');
copiar(standalone, montagemWeb);
console.log(`web: ${achatarPnpm(montagemWeb)} pacotes achatados no node_modules principal`);
// Depois de achatado, o .pnpm e a cópia do next dentro de apps/web são repetidos: saem.
rmSync(join(montagemWeb, 'node_modules', '.pnpm'), { recursive: true, force: true });
rmSync(join(montagemWeb, 'apps', 'web', 'node_modules'), { recursive: true, force: true });
console.log(`web: ${enxugar(montagemWeb)} MB a menos no pacote`);
copiar(join(web, '.next', 'static'), join(montagemWeb, 'apps', 'web', '.next', 'static'));
if (existsSync(join(web, 'public'))) copiar(join(web, 'public'), join(montagemWeb, 'apps', 'web', 'public'));
// Configuração local de desenvolvimento não vai para o app.
rmSync(join(montagemWeb, 'apps', 'web', '.env.local'), { force: true });
await createPackage(montagemWeb, join(destino, 'web.asar'));
cpSync(join(raiz, 'scripts', 'iniciar-web.cjs'), join(destino, 'iniciar-web.cjs'));
console.log(`web: web.asar com ${(statSync(join(destino, 'web.asar')).size / 1048576).toFixed(0)} MB`);

rmSync(tmp, { recursive: true, force: true });
// O pnpm deploy --prod deixa a instalação da raiz marcada como desatualizada; restaura.
execSync('pnpm install --frozen-lockfile', { cwd: raiz, stdio: 'inherit', env: { ...process.env, CI: 'true' } });
console.log(`\nbuild/desktop pronto em ${destino}`);
