// Processo principal do app de desktop do SciAdv.
//
// O app embute três serviços e os inicia como processos filhos usando o próprio
// executável do Electron no modo Node (ELECTRON_RUN_AS_NODE), sem depender de Node instalado:
//   1. banco  (PGlite, dados salvos em %APPDATA%\SciAdv\banco)
//   2. API    (NestJS)
//   3. web    (Next.js, servidor standalone)
// Tudo escuta só em 127.0.0.1, em portas livres escolhidas a cada abertura.
// A interface aparece numa janela própria, sem barra de endereço nem menus de navegador.

const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');


const recursos = app.isPackaged
  ? process.resourcesPath
  : path.join(__dirname, '..', '..', '..', 'build', 'desktop');

const pastaDados = app.getPath('userData');
const pastaLogs = path.join(pastaDados, 'logs');
const filhos = [];

// Segredo que assina as sessões de login: gerado uma vez e guardado na pasta de dados,
// para que o login continue valendo entre aberturas do app.
function segredoSessao() {
  const arq = path.join(pastaDados, 'segredo-sessao');
  try {
    return fs.readFileSync(arq, 'utf8').trim();
  } catch {
    const novo = require('node:crypto').randomBytes(32).toString('hex');
    fs.mkdirSync(pastaDados, { recursive: true });
    fs.writeFileSync(arq, novo, { mode: 0o600 });
    return novo;
  }
}
let janela = null;
let abertura = null;
let encerrando = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const alvo = janela ?? abertura;
    if (alvo) {
      if (alvo.isMinimized()) alvo.restore();
      alvo.focus();
    }
  });
  app.whenReady().then(iniciar);
}

function portaLivre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function iniciarServico(nome, script, cwd, env) {
  fs.mkdirSync(pastaLogs, { recursive: true });
  const log = fs.createWriteStream(path.join(pastaLogs, `${nome}.log`), { flags: 'w' });
  const filho = spawn(process.execPath, [script], {
    cwd,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  filho.stdout.pipe(log);
  filho.stderr.pipe(log);
  filho.nome = nome;
  filho.on('exit', (codigo) => {
    if (!encerrando) falhar(`O serviço "${nome}" parou (código ${codigo}).`);
  });
  filhos.push(filho);
  return filho;
}

function esperarPorta(porta, limiteMs) {
  const fim = Date.now() + limiteMs;
  return new Promise((resolve, reject) => {
    const tentar = () => {
      const sock = net.connect(porta, '127.0.0.1');
      sock.once('connect', () => { sock.destroy(); resolve(); });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() > fim) reject(new Error(`tempo esgotado aguardando a porta ${porta}`));
        else setTimeout(tentar, 250);
      });
    };
    tentar();
  });
}

function esperarHttp(url, limiteMs) {
  const fim = Date.now() + limiteMs;
  return new Promise((resolve, reject) => {
    const tentar = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) resolve();
        else repetir();
      });
      req.on('error', repetir);
      req.setTimeout(5000, () => req.destroy());
    };
    const repetir = () => {
      if (Date.now() > fim) reject(new Error(`tempo esgotado aguardando ${url}`));
      else setTimeout(tentar, 300);
    };
    tentar();
  });
}

function etapa(texto) {
  if (abertura && !abertura.isDestroyed()) {
    abertura.webContents.executeJavaScript(`window.etapa && window.etapa(${JSON.stringify(texto)})`).catch(() => {});
  }
}

function falhar(mensagem) {
  if (encerrando) return;
  encerrando = true;
  pararServicos();
  dialog.showErrorBox(
    'O SciAdv não conseguiu iniciar',
    `${mensagem}\n\nOs registros estão em:\n${pastaLogs}\n\nFeche e abra o SciAdv de novo. Se continuar, envie essa pasta para o suporte.`,
  );
  app.quit();
}

function pararServicos() {
  for (const f of filhos) {
    if (f.exitCode === null) f.kill();
  }
}

function criarAbertura() {
  abertura = new BrowserWindow({
    width: 440,
    height: 280,
    frame: false,
    resizable: false,
    show: false,
    backgroundColor: '#111112',
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  abertura.loadFile(path.join(__dirname, 'abertura.html'));
  abertura.once('ready-to-show', () => abertura.show());
}

function criarJanela(urlWeb) {
  janela = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'SciAdv',
    backgroundColor: '#111112',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false },
  });
  const origem = new URL(urlWeb).origin;

  // Links externos (ex.: sala da audiência) abrem no navegador do sistema, nunca dentro do app.
  // Documentos do próprio SciAdv (PDF, imagem) abrem numa janela do app, com o visualizador de PDF.
  janela.webContents.setWindowOpenHandler(({ url }) => {
    const alvo = new URL(url);
    if (alvo.origin === origem && alvo.pathname.startsWith('/documentos/')) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1000, height: 820, autoHideMenuBar: true, backgroundColor: '#111112', title: 'Documento · SciAdv',
          webPreferences: { contextIsolation: true, sandbox: true, plugins: true, spellcheck: false },
        },
      };
    }
    if (/^https?:\/\//.test(url) && alvo.origin !== origem) shell.openExternal(url);
    return { action: 'deny' };
  });
  janela.webContents.on('will-navigate', (evento, url) => {
    if (new URL(url).origin !== origem) {
      evento.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
  janela.on('page-title-updated', (evento) => evento.preventDefault());

  janela.loadURL(urlWeb);
  janela.once('ready-to-show', () => {
    janela.maximize();
    janela.show();
    if (abertura && !abertura.isDestroyed()) abertura.close();
  });
}

async function iniciar() {
  Menu.setApplicationMenu(null);
  criarAbertura();

  try {
    const [portaDb, portaApi, portaWeb] = [await portaLivre(), await portaLivre(), await portaLivre()];

    etapa('Abrindo o banco de dados…');
    const pastaDb = path.join(recursos, 'db');
    iniciarServico('banco', path.join(pastaDb, 'scripts', 'servidor-dev.mjs'), pastaDb, {
      DB_PORTA: String(portaDb),
      SCIADV_DB_DIR: path.join(pastaDados, 'banco'),
      SCIADV_PAI_PID: String(process.pid),
    });
    await esperarPorta(portaDb, 120_000);

    etapa('Iniciando os serviços…');
    const pastaApi = path.join(recursos, 'api');
    iniciarServico('api', path.join(pastaApi, 'dist', 'main.js'), pastaApi, {
      DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${portaDb}/postgres`,
      DB_ROLE: 'sciadv_app',
      PG_POOL_MAX: '1',
      API_PORT: String(portaApi),
      WEB_ORIGIN: `http://127.0.0.1:${portaWeb}`,
      AUTH_MODE: 'token',
      SCIADV_SEGREDO_SESSAO: segredoSessao(),
      SCIADV_ARQUIVOS_DIR: path.join(pastaDados, 'arquivos'),
    });
    await esperarHttp(`http://127.0.0.1:${portaApi}/saude`, 60_000);

    etapa('Preparando a interface…');
    const pastaWeb = path.join(recursos, 'web', 'apps', 'web');
    iniciarServico('web', path.join(pastaWeb, 'server.js'), pastaWeb, {
      NODE_ENV: 'production',
      PORT: String(portaWeb),
      HOSTNAME: '127.0.0.1',
      SCIADV_API_URL: `http://127.0.0.1:${portaApi}`,
    });
    const urlWeb = `http://127.0.0.1:${portaWeb}`;
    await esperarHttp(urlWeb, 60_000);

    criarJanela(urlWeb);
  } catch (erro) {
    falhar(erro.message);
  }
}

app.on('window-all-closed', () => {
  encerrando = true;
  pararServicos();
  app.quit();
});
app.on('before-quit', () => {
  encerrando = true;
  pararServicos();
});
