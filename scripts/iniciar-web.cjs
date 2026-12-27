// Sobe a interface do SciAdv (servidor do Next.js) de dentro do pacote web.asar.
//
// Fica fora do pacote de propósito: o Electron, rodando como Node, não começa um programa a partir
// de um arquivo de dentro de um .asar, mas lê de dentro dele tudo o que o programa pedir depois.
//
// Faz o mesmo que o server.js que o Next gera, com duas diferenças:
//   - não muda a pasta de trabalho para a pasta do servidor (dentro do pacote isso não existe);
//   - lê a configuração do arquivo que o próprio Next grava (required-server-files.json), em vez
//     de copiá-la de dentro do server.js.
//
// Variáveis: PORT e HOSTNAME, como no server.js do Next.
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const dir = path.join(__dirname, 'web.asar', 'apps', 'web');
const { config } = JSON.parse(fs.readFileSync(path.join(dir, '.next', 'required-server-files.json'), 'utf8'));
const requerer = createRequire(path.join(dir, 'server.js'));

process.env.NODE_ENV = 'production';
process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(config);

let keepAliveTimeout = parseInt(process.env.KEEP_ALIVE_TIMEOUT, 10);
if (!Number.isFinite(keepAliveTimeout) || keepAliveTimeout < 0) keepAliveTimeout = undefined;

requerer('next');
const { startServer } = requerer('next/dist/server/lib/start-server');
startServer({
  dir,
  isDev: false,
  config,
  hostname: process.env.HOSTNAME || '127.0.0.1',
  port: parseInt(process.env.PORT, 10) || 3000,
  allowRetry: false,
  keepAliveTimeout,
}).catch((erro) => {
  console.error(erro);
  process.exit(1);
});
