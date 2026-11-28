// Monta build/desktop com tudo o que o app de desktop embute:
//   build/desktop/db   banco (PGlite) com migrações, seeds e demonstração
//   build/desktop/api  API NestJS compilada, com node_modules próprio
//   build/desktop/web  servidor standalone do Next.js
// Depois rode o empacotamento em apps/desktop (pnpm --filter @sciadv/desktop empacotar).
//
// Tudo é copiado sem links simbólicos, para a pasta funcionar em qualquer computador.
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

// 1. Builds
rodar('pnpm --filter @sciadv/prazos build');
rodar('pnpm --filter @sciadv/api build');
rodar('pnpm --filter @sciadv/web build');

// 2. API e banco: pacotes isolados com dependências de produção em node_modules plano.
for (const [pacote, pasta] of [['@sciadv/api', 'api'], ['@sciadv/db', 'db']]) {
  const saida = join(tmp, pasta);
  rodar(`pnpm --filter ${pacote} --config.node-linker=hoisted deploy --prod --legacy "${saida}"`);
  copiar(saida, join(destino, pasta));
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
copiar(standalone, join(destino, 'web'));
console.log(`web: ${achatarPnpm(join(destino, 'web'))} pacotes achatados no node_modules principal`);
copiar(join(web, '.next', 'static'), join(destino, 'web', 'apps', 'web', '.next', 'static'));
if (existsSync(join(web, 'public'))) copiar(join(web, 'public'), join(destino, 'web', 'apps', 'web', 'public'));
// Configuração local de desenvolvimento não vai para o app.
rmSync(join(destino, 'web', 'apps', 'web', '.env.local'), { force: true });
rmSync(join(destino, 'api', '.env'), { force: true });

rmSync(tmp, { recursive: true, force: true });
// O pnpm deploy --prod deixa a instalação da raiz marcada como desatualizada; restaura.
execSync('pnpm install --frozen-lockfile', { cwd: raiz, stdio: 'inherit', env: { ...process.env, CI: 'true' } });
console.log(`\nbuild/desktop pronto em ${destino}`);
