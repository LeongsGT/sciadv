// Processo principal do app de desktop do SciAdv.
//
// Três modos, escolhidos na primeira abertura (config.json na pasta de dados):
//   local     banco, API e web neste computador, só para ele (127.0.0.1)
//   servidor  idem, mas a interface fica disponível para a rede do escritório (porta 47800)
//             e o computador se anuncia para os outros o encontrarem
//   cliente   nenhum serviço local: a janela abre a interface do computador servidor
//
// Os serviços rodam como processos filhos usando o próprio executável do Electron no modo
// Node (ELECTRON_RUN_AS_NODE), sem depender de Node instalado:
//   1. banco  (PGlite, dados salvos em %APPDATA%\SciAdv\banco)
//   2. API    (NestJS, sempre só em 127.0.0.1)
//   3. web    (Next.js standalone)

const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, shell, clipboard, safeStorage, session } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const rede = require('./rede.cjs');
const manutencao = require('./manutencao.cjs');
const { criarRegistroRotativo, criarVigia, registrarReinicio } = require('./vigia.cjs');
const { abrirPortaExterna, PORTA_EXTERNA_PADRAO } = require('./externo.cjs');
const { criarOffline } = require('./offline.cjs');

const PORTA_PADRAO = 47800;
const CHAVE_CONFIRMACAO = 'HKLM\\SOFTWARE\\SciAdv';

// Confirmação de administrador para recuperar o acesso do sócio: o próprio SciAdv é aberto com
// "Executar como administrador" (o Windows só deixa com a senha ou o PIN de um administrador do
// computador), grava o número que recebeu numa chave do registro que só administrador grava
// (HKLM) e sai na hora. A janela de recuperação só abre quando esse número aparece lá.
{
  const i = process.argv.indexOf('--confirmar-administrador');
  if (i >= 0) {
    const numero = String(process.argv[i + 1] ?? '');
    if (/^[0-9a-f]{32}$/.test(numero) && process.platform === 'win32') {
      require('node:child_process').spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe'),
        ['add', CHAVE_CONFIRMACAO, '/v', 'Recuperacao', '/t', 'REG_SZ', '/d', numero, '/f'], { windowsHide: true });
    }
    process.exit(0);
  }
}

// No Windows, os avisos do sistema (notificações) só aparecem com o identificador do app.
if (process.platform === 'win32') app.setAppUserModelId('br.com.sciadv.app');

// Perfil separado (testes: um servidor e um cliente na mesma máquina).
if (process.env.SCIADV_PERFIL) {
  app.setPath('userData', `${app.getPath('userData')}-${process.env.SCIADV_PERFIL.replace(/[^\w-]/g, '')}`);
}

// Pasta de dados escolhida de fora: --dados "C:\ProgramData\SciAdv" (ou --dados=...).
//
// Serve ao SciAdv rodando como serviço do Windows (backlog 479). O serviço roda na conta LOCAL
// SERVICE, que tem o seu próprio perfil: sem isto, o Electron procuraria a configuração e o banco na
// pasta de dados dela, que está vazia, em vez de subir os serviços do escritório. A pasta precisa
// ser a mesma que a pessoa configurou.
const dadosDoArgumento = (() => {
  const i = process.argv.findIndex((a) => a === '--dados' || a.startsWith('--dados='));
  if (i < 0) return null;
  const valor = process.argv[i].startsWith('--dados=') ? process.argv[i].slice('--dados='.length) : process.argv[i + 1];
  return valor && !valor.startsWith('--') ? valor : null;
})();
if (dadosDoArgumento) app.setPath('userData', path.resolve(dadosDoArgumento));

const recursos = app.isPackaged
  ? process.resourcesPath
  : path.join(__dirname, '..', '..', '..', 'build', 'desktop');

const pastaDados = app.getPath('userData');
const pastaLogs = path.join(pastaDados, 'logs');
const arquivoConfig = path.join(pastaDados, 'config.json');
const iniciadoOculto = process.argv.includes('--oculto');
// Rodando como serviço do Windows (servico-windows.ps1): não há ninguém logado nem tela. Nenhuma
// janela é criada, e um erro encerra o programa — uma caixa de mensagem ali ficaria esperando para
// sempre um clique que ninguém pode dar, com o escritório sem servidor.
const comoServico = process.argv.includes('--servico');
if (comoServico) app.disableHardwareAcceleration();
const registro = manutencao.criarRegistroApp(pastaLogs);
let atualizador = null;
const filhos = [];

let janela = null;
let abertura = null;
let bandeja = null;
let encerrando = false;
let saindo = false;
let config = null;
let urlInterface = null;
let offline = null;

// --- Configuração ------------------------------------------------------------------

function lerConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(arquivoConfig, 'utf8'));
    return ['local', 'servidor', 'cliente'].includes(c.modo) ? c : null;
  } catch {
    // Instalações anteriores à escolha de modo já têm banco: seguem no modo local sem perguntar.
    return fs.existsSync(path.join(pastaDados, 'banco')) ? { modo: 'local' } : null;
  }
}

function salvarConfig(c) {
  fs.mkdirSync(pastaDados, { recursive: true });
  fs.writeFileSync(arquivoConfig, JSON.stringify(c, null, 2));
}

// Segredo que assina as sessões de login: gerado uma vez e guardado na pasta de dados.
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

// --- Instância única ---------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => mostrarJanela());
  app.whenReady().then(iniciar);
}

function mostrarJanela() {
  const alvo = janela ?? abertura;
  if (!alvo || alvo.isDestroyed()) return;
  if (alvo.isMinimized()) alvo.restore();
  alvo.show();
  alvo.focus();
}

// --- Serviços ------------------------------------------------------------------------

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

function portaDisponivel(porta) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(porta, '0.0.0.0', () => s.close(() => resolve(true)));
  });
}

// Cada serviço guarda como foi iniciado, para o vigia poder subir de novo (backlog 222).
const servicos = new Map();
const REINICIAVEIS = ['api', 'web'];
let vigia = null;
let bancoPronto = false;

function iniciarServico(nome, script, cwd, env, { novaExecucao = true } = {}) {
  fs.mkdirSync(pastaLogs, { recursive: true });
  // Registro com rodízio por tamanho (backlog 221); o da execução anterior fica como <serviço>.1.log.
  const reg = servicos.get(nome)?.reg ?? criarRegistroRotativo(path.join(pastaLogs, `${nome}.log`));
  if (novaExecucao) reg.novaExecucao();
  const filho = spawn(process.execPath, [script], {
    cwd,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // O fim da saída fica também na memória: se o arquivo de registro estiver preso (antivírus,
  // permissão), o motivo da parada ainda chega à tela e ao app.log.
  let fim = '';
  const guardar = (d) => { reg.escrever(d); fim = (fim + d.toString()).slice(-4000); };
  filho.stdout.on('data', guardar);
  filho.stderr.on('data', guardar);
  filho.on('exit', (codigo) => {
    if (encerrando || servicos.get(nome)?.filho !== filho) return;
    if (vigia && REINICIAVEIS.includes(nome)) { void vigia.servicoParou(nome, codigo); return; }
    if (fim.trim()) registro.erro(`saída do serviço "${nome}" antes de parar:\n${fim.trim()}`);
    // O banco que para na abertura ganha uma segunda tentativa, com o registro detalhado do
    // PostgreSQL ligado: às vezes é só o antivírus segurando um arquivo, e quando não é, o motivo
    // aparece na tela.
    if (nome === 'banco' && !env.SCIADV_DB_DEBUG && !bancoPronto) {
      registro.info('o banco parou ao abrir; tentando de novo com o registro detalhado');
      reg.escrever(`\n--- ${new Date().toISOString()} segunda tentativa, com o registro detalhado ---\n`);
      setTimeout(() => {
        if (!encerrando) iniciarServico(nome, script, cwd, { ...env, SCIADV_DB_DEBUG: '1' }, { novaExecucao: false });
      }, 1500);
      return;
    }
    const detalhe = fim.trim().split(/\r?\n/).filter(Boolean).slice(-8).join('\n').slice(-1200);
    falhar(`O serviço "${nome}" parou (código ${codigo}).${detalhe ? `\n\nO que ele disse antes de parar:\n${detalhe}` : '\n\nEle não disse o motivo.'}`);
  });
  servicos.set(nome, { script, cwd, env, reg, filho });
  filhos.push(filho);
  return filho;
}

/** Sobe de novo um serviço que parou ou travou e espera ele responder. */
async function reiniciarServico(nome, motivo) {
  const s = servicos.get(nome);
  if (!s) throw new Error('serviço desconhecido');
  registro.erro(`serviço "${nome}" ${motivo}: reiniciando`);
  s.reg.escrever(`\n--- ${new Date().toISOString()} reiniciado pelo SciAdv: ${motivo} ---\n`);
  servicos.set(nome, { ...s, filho: null });
  if (s.filho && s.filho.exitCode === null) {
    await new Promise((ok) => { s.filho.once('exit', ok); s.filho.kill(); setTimeout(ok, 5000).unref(); });
  }
  iniciarServico(nome, s.script, s.cwd, s.env, { novaExecucao: false });
  const alvo = nome === 'api' ? `http://127.0.0.1:${s.env.API_PORT}/saude` : `http://127.0.0.1:${s.env.PORT}/entrar`;
  await esperarHttp(alvo, nome === 'api' ? LIMITE_API_MS : LIMITE_WEB_MS);
}

function ligarVigia(portaApi, urlWeb) {
  vigia = criarVigia({
    servicos: REINICIAVEIS,
    verificar: async (nome) => {
      const r = await obter(nome === 'api' ? `http://127.0.0.1:${portaApi}/saude` : `${urlWeb}/entrar`, 10_000).catch(() => null);
      return Boolean(r && r.status < 500);
    },
    reiniciar: reiniciarServico,
    falhar,
    aoReiniciar: (nome, motivo) => {
      registrarReinicio(pastaLogs, { servico: nome, motivo });
      registro.info(`serviço "${nome}" reiniciado (${motivo})`);
      bandeja?.displayBalloon?.({
        title: 'SciAdv: serviço reiniciado',
        content: `O serviço ${nome === 'api' ? 'de dados' : 'da interface'} ${motivo} e foi reiniciado sozinho. Se acontecer de novo, veja Servidor e dados.`,
      });
    },
  });
  vigia.iniciar();
}

// Segredo desta execução: só o próprio app de desktop fala com as rotas internas da API (backlog 226).
const segredoInterno = require('node:crypto').randomBytes(24).toString('hex');
let portaApiAtual = 0;

/** Antes de instalar uma atualização: a API bloqueia gravações até a versão nova subir. */
function bloquearParaAtualizar() {
  if (!portaApiAtual) return Promise.resolve();
  return new Promise((ok) => {
    const req = http.request({ host: '127.0.0.1', port: portaApiAtual, path: '/servidor/manutencao/atualizacao', method: 'POST',
      headers: { 'x-sciadv-interno': segredoInterno, 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', ok); });
    req.on('error', () => ok());
    req.setTimeout(3000, () => { req.destroy(); ok(); });
    req.end('{}');
  });
}

/** Chama uma rota interna da API deste computador. Devolve { status, corpo }. */
function chamarInterno(caminho, corpo = {}) {
  if (!portaApiAtual) return Promise.reject(new Error('O SciAdv ainda está iniciando neste computador. Espere a tela de entrada aparecer e tente de novo.'));
  return new Promise((ok, falha) => {
    const txt = JSON.stringify(corpo);
    const req = http.request({ host: '127.0.0.1', port: portaApiAtual, path: caminho, method: 'POST',
      headers: { 'x-sciadv-interno': segredoInterno, 'content-type': 'application/json', 'content-length': Buffer.byteLength(txt) } }, (res) => {
      let r = '';
      res.setEncoding('utf8');
      res.on('data', (p) => { r += p; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(r); } catch { /* corpo vazio */ }
        ok({ status: res.statusCode ?? 0, corpo: json });
      });
    });
    req.on('error', () => falha(new Error('Os serviços do SciAdv não responderam neste computador.')));
    req.setTimeout(15_000, () => req.destroy(new Error('timeout')));
    req.end(txt);
  });
}

// --- Recuperar o acesso do sócio (só no computador que guarda os dados) ---------------------
// Sem isto, quem esquecia a senha (ou reinstalava com os dados antigos) ficava sem saída: o
// primeiro acesso só existe sem escritório, e o convite precisa de um sócio que entre.

let janelaRecuperar = null;
let confirmandoAdministrador = false;

/**
 * Pede ao Windows a confirmação de administrador (UAC). Devolve true só quando ela veio.
 *
 * Sem PowerShell (em alguns computadores ele leva minutos para abrir; ver instalador.nsh): um
 * VBScript pede ao Windows para abrir o SciAdv como administrador, e este processo espera o número
 * aparecer na chave do registro que só administrador grava. Quem cancela o pedido do Windows
 * fecha também a caixa de espera.
 */
async function confirmarAdministrador() {
  if (process.platform !== 'win32') return !app.isPackaged; // fora do Windows, só em desenvolvimento
  const numero = require('node:crypto').randomBytes(16).toString('hex');
  const sistema = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const [alvo, args] = app.isPackaged
    ? [process.execPath, `--confirmar-administrador ${numero}`]
    : [path.join(sistema, 'reg.exe'), `add ${CHAVE_CONFIRMACAO} /v Recuperacao /t REG_SZ /d ${numero} /f`];
  const vbs = path.join(app.getPath('temp'), `sciadv-confirmar-${numero}.vbs`);
  fs.writeFileSync(vbs, 'CreateObject("Shell.Application").ShellExecute WScript.Arguments(0), WScript.Arguments(1), "", "runas", 0\r\n');
  const lerChave = () => new Promise((ok) => {
    const r = spawn(path.join(sistema, 'reg.exe'), ['query', CHAVE_CONFIRMACAO, '/v', 'Recuperacao'], { windowsHide: true });
    let saida = '';
    r.stdout.on('data', (p) => { saida += p; });
    r.on('error', () => ok(false));
    r.on('exit', () => ok(saida.includes(numero)));
  });
  const espera = new AbortController();
  let cancelou = false;
  dialog.showMessageBox({ type: 'info', title: 'SciAdv', message: 'Esperando a confirmação do Windows…',
    detail: 'Confirme no aviso do Windows com a senha ou o PIN de administrador. Se cancelou lá, cancele aqui também.',
    buttons: ['Cancelar'], signal: espera.signal }).then(() => { cancelou = true; }).catch(() => undefined);
  try {
    spawn(path.join(sistema, 'wscript.exe'), ['//nologo', vbs, alvo, args], { windowsHide: true }).on('error', () => { cancelou = true; });
    const limite = Date.now() + 180_000;
    while (!cancelou && Date.now() < limite) {
      if (await lerChave()) return true;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  } finally {
    espera.abort();
    fs.rm(vbs, { force: true }, () => undefined);
  }
}

async function abrirRecuperacao() {
  if (config?.modo === 'cliente') {
    dialog.showMessageBox({ type: 'info', title: 'SciAdv', message: 'A recuperação do acesso é feita no computador servidor.',
      detail: 'Abra o SciAdv no computador que guarda os dados do escritório e use "Recuperar o acesso do sócio" no ícone perto do relógio.' });
    return;
  }
  if (janelaRecuperar && !janelaRecuperar.isDestroyed()) { janelaRecuperar.focus(); return; }
  if (confirmandoAdministrador) return;
  const aviso = await dialog.showMessageBox({ type: 'warning', title: 'SciAdv · Recuperar o acesso do sócio',
    message: 'O Windows vai pedir a confirmação de um administrador deste computador.',
    detail: 'Use a senha ou o PIN de administrador do Windows. Depois da troca, o sócio sai de todos os aparelhos, '
      + 'e os sócios do escritório recebem um aviso com o usuário do Windows que trocou a senha.',
    buttons: ['Continuar', 'Cancelar'], defaultId: 0, cancelId: 1 });
  if (aviso.response !== 0) return;
  confirmandoAdministrador = true;
  let confirmado = false;
  try {
    confirmado = await confirmarAdministrador();
  } finally {
    confirmandoAdministrador = false;
  }
  if (!confirmado) {
    registro.info('recuperação do acesso: o Windows não confirmou o administrador');
    dialog.showMessageBox({ type: 'info', title: 'SciAdv', message: 'A recuperação do acesso foi cancelada.',
      detail: 'Sem a confirmação de administrador do Windows, a senha do sócio não é trocada.' });
    return;
  }
  janelaRecuperar = new BrowserWindow({
    width: 520, height: 560, resizable: false, minimizable: false, autoHideMenuBar: true, backgroundColor: '#111112',
    title: 'SciAdv · Recuperar o acesso do sócio',
    webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload-recuperar.cjs') },
  });
  janelaRecuperar.on('closed', () => { janelaRecuperar = null; });
  janelaRecuperar.loadFile(path.join(__dirname, 'recuperar.html'));
}

const daRecuperacao = (e) => !!janelaRecuperar && !janelaRecuperar.isDestroyed() && e.sender === janelaRecuperar.webContents;

ipcMain.handle('recuperar:socios', async (e) => {
  if (!daRecuperacao(e)) throw new Error('Origem não permitida.');
  const r = await chamarInterno('/interno/recuperar-acesso/socios');
  if (r.status !== 200) throw new Error('Esta versão dos serviços não tem a recuperação do acesso. Reinicie o SciAdv e tente de novo.');
  return r.corpo;
});

ipcMain.handle('recuperar:definir', async (e, id, senha) => {
  if (!daRecuperacao(e)) throw new Error('Origem não permitida.');
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new Error('Escolha o sócio.');
  const quem = [process.env.USERDOMAIN, require('node:os').userInfo().username].filter(Boolean).join('\\');
  const r = await chamarInterno(`/interno/recuperar-acesso/${id}/senha`, { senha: String(senha), usuarioWindows: quem });
  if (r.status !== 200) throw new Error(r.corpo?.message ? String(r.corpo.message) : 'Não deu para definir a senha.');
  registro.info('senha do sócio redefinida pela recuperação no servidor');
  return r.corpo;
});

/**
 * Pergunta à API o que a janela de atualização do escritório permite agora (backlog 484).
 * Devolve null quando não há como perguntar: computador cliente, API ainda subindo, ou a rota
 * recusando. Quem chama sabe que sem resposta vale o comportamento antigo.
 */
function consultarJanelaAtualizacao({ baixada, versao }) {
  if (!portaApiAtual) return Promise.resolve(null);
  return new Promise((ok) => {
    const corpo = JSON.stringify({ baixada: baixada === true, versao: versao ?? undefined });
    const req = http.request({ host: '127.0.0.1', port: portaApiAtual, path: '/servidor/manutencao/atualizacao/janela', method: 'POST',
      headers: { 'x-sciadv-interno': segredoInterno, 'content-type': 'application/json', 'content-length': Buffer.byteLength(corpo) } }, (res) => {
      let txt = '';
      res.setEncoding('utf8');
      res.on('data', (p) => { txt += p; });
      res.on('end', () => {
        if (res.statusCode !== 200) return ok(null);
        try { ok(JSON.parse(txt)); } catch { ok(null); }
      });
    });
    req.on('error', () => ok(null));
    req.setTimeout(3000, () => { req.destroy(); ok(null); });
    req.end(corpo);
  });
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

/** GET simples; resolve com status e um trecho do corpo, ou rejeita. */
function obter(url, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let corpo = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (corpo.length < 20000) corpo += d; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, corpo, local: res.headers.location }));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('tempo esgotado')));
  });
}

// Quanto esperar cada serviço responder na primeira abertura. Eram 60 s, e isso estourava em
// computador ocupado ou com antivírus examinando os arquivos do SciAdv pela primeira vez: a API
// tem quase mil rotas para montar. O relógio aqui não custa nada quando o serviço sobe rápido —
// a espera termina na primeira resposta.
const LIMITE_API_MS = 240_000;
const LIMITE_WEB_MS = 120_000;

function esperarHttp(url, limiteMs) {
  const fim = Date.now() + limiteMs;
  return new Promise((resolve, reject) => {
    const tentar = () => obter(url).then((r) => (r.status < 500 ? resolve() : repetir()), repetir);
    const repetir = () => {
      if (Date.now() > fim) {
        reject(new Error(`tempo esgotado aguardando ${url} por ${Math.round(limiteMs / 1000)} segundos`));
      }
      else setTimeout(tentar, 300);
    };
    tentar();
  });
}

/** Confere se o endereço é um servidor do SciAdv respondendo (página de entrada). */
async function testarServidor(url) {
  let base;
  try {
    base = new URL(url);
    if (base.protocol !== 'http:' && base.protocol !== 'https:') throw new Error();
  } catch {
    return { ok: false, mensagem: 'Endereço inválido. Use o formato 192.168.0.10:47800.' };
  }
  try {
    const r = await obter(new URL('/entrar', base).toString(), 4000);
    if (r.status === 200 && /SciAdv/.test(r.corpo)) return { ok: true, nome: `servidor em ${base.host}` };
    return { ok: false, mensagem: `Em ${base.host} responde outro programa, não o SciAdv.` };
  } catch {
    return { ok: false, mensagem: `O servidor ${base.host} não respondeu. Confira se o SciAdv está aberto nele, se estão na mesma rede e se o Windows do servidor permitiu o acesso pela rede.` };
  }
}

function etapa(texto) {
  if (abertura && !abertura.isDestroyed()) {
    abertura.webContents.executeJavaScript(`window.etapa && window.etapa(${JSON.stringify(texto)})`).catch(() => {});
  }
}

function falhar(mensagem) {
  if (encerrando) return;
  encerrando = true;
  registro.erro(mensagem);
  pararServicos();
  // A tarefa do Windows tenta de novo em até 5 minutos.
  if (comoServico) { app.exit(1); return; }
  dialog.showErrorBox(
    'O SciAdv não conseguiu iniciar',
    `${mensagem}\n\nQuando é "tempo esgotado", quase sempre é o computador ocupado demais (outro `
      + `programa pesado rodando, ou o antivírus examinando o SciAdv logo depois de instalar). `
      + `Espere terminar e abra de novo.\n\nOs registros estão em:\n${pastaLogs}\n\nSe continuar `
      + `acontecendo com o computador livre, envie essa pasta para o suporte.`,
  );
  app.quit();
}

function pararServicos() {
  for (const f of filhos) {
    if (f.exitCode === null) f.kill();
  }
}

/** Sobe banco, API e web. No modo servidor a web escuta na rede, na porta fixa. */
async function subirServicos(modo) {
  const servidor = modo === 'servidor';
  const portaWeb = servidor ? (config.porta || PORTA_PADRAO) : await portaLivre();
  if (servidor && !(await portaDisponivel(portaWeb))) {
    throw new Error(`A porta ${portaWeb} já está em uso neste computador (outro SciAdv servidor aberto?).`);
  }
  const [portaDb, portaApi] = [await portaLivre(), await portaLivre()];

  etapa('Abrindo o banco de dados…');
  // Chave dos anexos trazida de uma cópia externa (computador novo ou servidor reserva).
  manutencao.importarChavePendente(pastaDados, registro);
  // PostgreSQL de verdade (escritórios maiores, ver docs/POSTGRES.md): "postgres" no config.json.
  const postgres = typeof config.postgres === 'string' && /^postgres(ql)?:\/\//.test(config.postgres) ? config.postgres : null;
  const pastaDb = path.join(recursos, 'db');
  iniciarServico('banco', path.join(pastaDb, 'scripts', 'servidor-dev.mjs'), pastaDb, {
    DB_PORTA: String(portaDb),
    ...(postgres ? { SCIADV_POSTGRES_URL: postgres, SCIADV_POSTGRES_DEMO: 'nao' } : { SCIADV_DB_DIR: path.join(pastaDados, 'banco') }),
    SCIADV_PAI_PID: String(process.pid),
    SCIADV_BACKUP_DIR: path.join(pastaDados, 'backups'),
    SCIADV_ARQUIVOS_DIR: path.join(pastaDados, 'arquivos'),
  });
  await esperarPorta(portaDb, 120_000);
  bancoPronto = true;

  etapa('Iniciando os serviços…');
  // A API inteira é um arquivo só (scripts/empacotar-api.mjs na raiz do projeto).
  const pastaApi = path.join(recursos, 'api');
  iniciarServico('api', path.join(pastaApi, 'main.mjs'), pastaApi, {
    DATABASE_URL: postgres ?? `postgres://postgres:postgres@127.0.0.1:${portaDb}/postgres`,
    DB_ROLE: 'sciadv_app',
    PG_POOL_MAX: postgres ? '10' : '1',
    SCIADV_BANCO_TIPO: postgres ? 'postgres' : 'embutido',
    API_PORT: String(portaApi),
    AUTH_MODE: 'token',
    SCIADV_SEGREDO_SESSAO: segredoSessao(),
    SCIADV_CHAVE_ARQUIVOS: manutencao.chaveAnexos(pastaDados),
    SCIADV_ARQUIVOS_DIR: path.join(pastaDados, 'arquivos'),
    SCIADV_BACKUP_DIR: path.join(pastaDados, 'backups'),
    SCIADV_LOG_DIR: pastaLogs,
    SCIADV_SEGREDO_INTERNO: segredoInterno,
    SCIADV_VERSAO: app.getVersion(),
  });
  await esperarHttp(`http://127.0.0.1:${portaApi}/saude`, LIMITE_API_MS);
  portaApiAtual = portaApi;

  etapa('Preparando a interface…');
  // A interface fica no pacote web.asar; iniciar-web.cjs, ao lado dele, é quem a sobe.
  const enderecos = servidor ? rede.enderecosLocais().map((e) => `http://${e.endereco}:${portaWeb}`) : [];
  iniciarServico('web', path.join(recursos, 'iniciar-web.cjs'), recursos, {
    NODE_ENV: 'production',
    PORT: String(portaWeb),
    HOSTNAME: servidor ? '0.0.0.0' : '127.0.0.1',
    SCIADV_API_URL: `http://127.0.0.1:${portaApi}`,
    SCIADV_MODO: modo,
    SCIADV_ENDERECOS_REDE: enderecos.join(','),
    SCIADV_VERSAO: app.getVersion(),
  });
  const url = `http://127.0.0.1:${portaWeb}`;
  await esperarHttp(url, LIMITE_WEB_MS);
  ligarVigia(portaApi, url);
  if (servidor) {
    rede.anunciar(portaWeb, () => 'SciAdv');
    // Entrada dos túneis de acesso externo (Tailscale/Cloudflare), só neste computador.
    abrirPortaExterna({ portaWeb, porta: config.portaExterna || PORTA_EXTERNA_PADRAO, registro });
  }
  return url;
}

// --- Janelas -------------------------------------------------------------------------

function criarAbertura() {
  abertura = new BrowserWindow({
    width: 440, height: 280, frame: false, resizable: false, show: false, backgroundColor: '#111112',
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  abertura.loadFile(path.join(__dirname, 'abertura.html'));
  abertura.once('ready-to-show', () => { if (!iniciadoOculto) abertura.show(); });
}

/** Tela da primeira abertura: escolha do modo. Resolve com a configuração escolhida. */
function perguntarModo() {
  return new Promise((resolve) => {
    const tela = new BrowserWindow({
      width: 640, height: 720, resizable: false, show: false, backgroundColor: '#111112', autoHideMenuBar: true,
      title: 'SciAdv',
      webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload-escolha.cjs') },
    });
    ipcMain.handle('config:situacao', () => lerConfig());
    ipcMain.handle('rede:procurar', () => rede.procurar());
    ipcMain.handle('rede:testar', (_, url) => testarServidor(String(url)));
    ipcMain.handle('config:escolher', async (_, c) => {
      const nova = { modo: c?.modo };
      if (!['local', 'servidor', 'cliente'].includes(nova.modo)) return { erro: 'Escolha uma opção.' };
      if (nova.modo === 'cliente') {
        const t = await testarServidor(String(c.servidor ?? ''));
        if (!t.ok) return { erro: t.mensagem };
        nova.servidor = new URL(String(c.servidor)).origin;
      }
      if (nova.modo === 'servidor') {
        nova.porta = PORTA_PADRAO;
        nova.iniciarComWindows = c.iniciarComWindows !== false;
      }
      salvarConfig(nova);
      for (const canal of ['config:situacao', 'rede:procurar', 'rede:testar', 'config:escolher']) ipcMain.removeHandler(canal);
      escolhido = true;
      tela.close();
      resolve(nova);
      return { ok: true };
    });
    let escolhido = false;
    tela.on('closed', () => { if (!escolhido) app.quit(); });
    tela.loadFile(path.join(__dirname, 'escolha.html'));
    tela.once('ready-to-show', () => tela.show());
  });
}

function criarJanela(urlWeb) {
  janela = new BrowserWindow({
    width: 1320, height: 860, minWidth: 900, minHeight: 600, show: false, title: 'SciAdv',
    backgroundColor: '#111112', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false, preload: path.join(__dirname, 'preload-app.cjs') },
  });
  const origem = new URL(urlWeb).origin;

  // Links externos (ex.: sala da audiência) abrem no navegador do sistema, nunca dentro do app.
  // Documentos do próprio SciAdv (PDF, imagem) abrem numa janela do app, com o visualizador de PDF.
  janela.webContents.setWindowOpenHandler(({ url }) => {
    const alvo = new URL(url);
    if (alvo.origin === origem && /^\/(documentos|imprimir)\//.test(alvo.pathname)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1000, height: 820, autoHideMenuBar: true, backgroundColor: '#111112', title: 'SciAdv',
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

  // No modo servidor, fechar a janela só a esconde: a equipe continua usando o servidor.
  janela.on('close', (evento) => {
    if (config.modo === 'servidor' && !saindo) {
      evento.preventDefault();
      janela.hide();
      avisarBandeja();
    }
  });

  // Computador conectado ao servidor: guarda o pacote do modo offline e reage à queda do servidor.
  if (config.modo === 'cliente' && offline) {
    const guardar = () => offline.atualizar(urlWeb).then(() => offline.sincronizar(urlWeb)).catch(() => {});
    let primeira = true;
    janela.webContents.on('did-finish-load', () => { if (primeira) { primeira = false; setTimeout(guardar, 10_000); } });
    setInterval(guardar, 15 * 60 * 1000).unref();
    const ERROS_DE_REDE = new Set([-2, -7, -21, -100, -101, -102, -104, -105, -106, -109, -118, -130, -137]);
    janela.webContents.on('did-fail-load', async (_e, codigo, _desc, _url, principal) => {
      if (!principal || !ERROS_DE_REDE.has(codigo) || emOffline) return;
      janela.hide();
      await modoOffline();
      janela.loadURL(urlWeb);
      janela.show();
    });
  }

  janela.loadURL(urlWeb);
  janela.once('ready-to-show', () => {
    if (!iniciadoOculto) {
      janela.maximize();
      janela.show();
    }
    if (abertura && !abertura.isDestroyed()) abertura.close();
  });
}

let avisou = false;
function avisarBandeja() {
  if (avisou || !bandeja) return;
  avisou = true;
  bandeja.displayBalloon?.({
    title: 'O SciAdv continua aberto',
    content: 'Este computador é o servidor do escritório. Para sair de verdade, use o ícone do SciAdv aqui na área de notificação.',
  });
}

// --- Área de notificação -------------------------------------------------------------

async function criarBandeja() {
  const icone = await app.getFileIcon(process.execPath, { size: 'small' }).catch(() => null);
  if (!icone) return;
  bandeja = new Tray(icone);
  const rotuloModo = { local: 'Só neste computador', servidor: 'Servidor do escritório', cliente: 'Conectado ao servidor' }[config.modo];
  const enderecos = config.modo === 'servidor' ? rede.enderecosLocais().map((e) => `${e.endereco}:${config.porta || PORTA_PADRAO}`) : [];
  bandeja.setToolTip(`SciAdv · ${rotuloModo}`);
  bandeja.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir o SciAdv', click: mostrarJanela },
    { type: 'separator' },
    { label: `Modo: ${rotuloModo}`, enabled: false },
    ...(config.modo === 'cliente' ? [{ label: `Servidor: ${new URL(config.servidor).host}`, enabled: false }] : []),
    ...enderecos.map((e) => ({ label: `Endereço para a equipe: ${e} (copiar)`, click: () => clipboard.writeText(e) })),
    { label: 'Mudar o modo de conexão…', click: mudarModo },
    { label: 'Abrir a pasta de dados', click: () => shell.openPath(pastaDados) },
    ...(config.modo !== 'cliente' ? [{ label: 'Recuperar o acesso do sócio…', click: abrirRecuperacao }] : []),
    { label: 'Verificar atualizações', click: () => atualizador?.verificar().then((e) => bandeja?.displayBalloon?.({ title: 'SciAdv', content: e.mensagem })) },
    { type: 'separator' },
    { label: config.modo === 'servidor' ? 'Sair (a equipe perde o acesso)' : 'Sair', click: sair },
  ]));
  bandeja.on('click', mostrarJanela);
}

async function mudarModo() {
  const r = await dialog.showMessageBox({
    type: 'question', buttons: ['Mudar o modo', 'Cancelar'], defaultId: 0, cancelId: 1,
    title: 'SciAdv', message: 'Mudar o modo de conexão?',
    detail: 'O SciAdv vai fechar e abrir de novo na tela de escolha. Os dados deste computador continuam guardados.',
  });
  if (r.response !== 0) return;
  try { fs.unlinkSync(arquivoConfig); } catch { /* já não existe */ }
  fs.writeFileSync(path.join(pastaDados, 'perguntar-modo'), '1');
  app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--oculto') });
  sair();
}

function sair() {
  saindo = true;
  encerrando = true;
  pararServicos();
  app.quit();
}

// --- Modo offline (backlog 13) ----------------------------------------------------------

let emOffline = false;

/** Mostra os dados guardados e anota tarefas até o servidor voltar. Resolve com o endereço do servidor. */
function modoOffline() {
  emOffline = true;
  return new Promise((resolve) => {
    let terminou = false;
    const tela = new BrowserWindow({
      width: 1200, height: 820, show: false, backgroundColor: '#111112', autoHideMenuBar: true, title: 'SciAdv (sem conexão)',
      webPreferences: { contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload-offline.cjs') },
    });
    const verificar = async () => {
      if (terminou) return true;
      const t = await testarServidor(config.servidor);
      if (!t.ok) return false;
      await offline.sincronizar(config.servidor);
      fim();
      return true;
    };
    const timer = setInterval(() => { verificar().catch(() => {}); }, 30_000);
    ipcMain.handle('offline:dados', () => offline.dados());
    ipcMain.handle('offline:anotar', (_e, item) => offline.anotar(item));
    ipcMain.handle('offline:reconectar', () => verificar());
    function fim() {
      terminou = true;
      emOffline = false;
      clearInterval(timer);
      for (const canal of ['offline:dados', 'offline:anotar', 'offline:reconectar']) ipcMain.removeHandler(canal);
      registro.info('servidor de volta: saindo do modo offline');
      if (!tela.isDestroyed()) tela.destroy();
      resolve(config.servidor);
    }
    tela.on('closed', () => { if (!terminou) sair(); });
    tela.loadFile(path.join(__dirname, 'offline.html'));
    tela.once('ready-to-show', () => {
      if (abertura && !abertura.isDestroyed()) abertura.hide();
      tela.maximize();
      tela.show();
    });
    registro.info('modo offline: servidor fora do ar');
  });
}

// --- Início --------------------------------------------------------------------------

async function abrirCliente() {
  for (;;) {
    etapa('Conectando ao servidor do escritório…');
    const t = await testarServidor(config.servidor);
    if (t.ok) return config.servidor;
    if (abertura && !abertura.isDestroyed()) abertura.hide();
    const semConexao = offline?.temPacote();
    const r = await dialog.showMessageBox({
      type: 'warning', buttons: ['Tentar de novo', 'Escolher outro servidor', 'Sair', ...(semConexao ? ['Abrir sem conexão'] : [])],
      defaultId: 0, cancelId: 2,
      title: 'SciAdv', message: 'Não foi possível conectar ao servidor do escritório.',
      detail: semConexao ? `${t.mensagem}

"Abrir sem conexão" mostra seus prazos, agenda e contatos guardados neste computador e deixa anotar tarefas.` : t.mensagem,
    });
    if (r.response === 3) return modoOffline();
    if (r.response === 2) { sair(); return null; }
    if (r.response === 1) {
      config = await perguntarModo();
      if (config.modo !== 'cliente') return subirServicos(config.modo);
    }
    if (abertura && !abertura.isDestroyed() && !iniciadoOculto) abertura.show();
  }
}

async function iniciar() {
  Menu.setApplicationMenu(null);
  const pedirEscolha = fs.existsSync(path.join(pastaDados, 'perguntar-modo'));
  if (pedirEscolha) fs.rmSync(path.join(pastaDados, 'perguntar-modo'), { force: true });
  config = pedirEscolha ? null : lerConfig();
  if (comoServico && config?.modo !== 'servidor') {
    falhar(`a pasta ${pastaDados} não está configurada como servidor do escritório; abra o SciAdv apontando para ela e escolha o modo`);
    return;
  }
  if (!config) config = await perguntarModo();

  // Como serviço, quem sobe o SciAdv no boot é a tarefa do Windows.
  if (comoServico) {
    registro.info('rodando como serviço do Windows');
  } else if (config.modo === 'servidor') {
    app.setLoginItemSettings({ openAtLogin: config.iniciarComWindows !== false, args: ['--oculto'] });
  } else {
    app.setLoginItemSettings({ openAtLogin: false });
  }

  atualizador = manutencao.criarAtualizador({
    config, registro, comoServico,
    consultarJanela: consultarJanelaAtualizacao,
    // Instalar pela janela passa pelo mesmo caminho do botão "instalar agora": a API bloqueia as
    // gravações antes, para ninguém gravar durante a troca de versão (backlog 226).
    aoInstalar: () => { bloqueioFeito = true; void bloquearParaAtualizar().finally(() => atualizador.instalar()); },
    aoBaixar: (versao) => bandeja?.displayBalloon?.({
      title: `SciAdv ${versao} pronto para instalar`,
      content: 'A atualização entra na próxima janela de atualização do escritório, depois do aviso à equipe '
        + '(ou ao fechar o SciAdv, se o escritório não definiu janela).',
    }),
  });
  manutencao.registrarPonte({
    pastas: { dados: pastaDados, logs: pastaLogs, backups: path.join(pastaDados, 'backups') },
    config: () => config, origemPermitida: () => (urlInterface ? new URL(urlInterface).origin : ''),
    atualizador: { ...atualizador, instalar: () => void bloquearParaAtualizar().finally(() => { bloqueioFeito = true; atualizador.instalar(); }) },
    registro, sair, recuperarAcesso: abrirRecuperacao,
  });
  registro.info(`modo ${config.modo}`);
  if (config.modo === 'cliente') offline = criarOffline({ pastaDados, registro, safeStorage, session });

  // Sem isto o Electron aprova sozinho câmera, microfone, localização e notificações para qualquer
  // página que a janela abrir (um link num PDF, o servidor remoto no modo cliente). Só a própria
  // interface do SciAdv pede, e só o que ela usa: microfone (gravação do atendimento), localização
  // (rota no celular), notificações, área de transferência e tela cheia (leitura).
  const PERMISSOES_DA_INTERFACE = new Set(['media', 'geolocation', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
  const daInterface = (url) => {
    try { return Boolean(urlInterface) && new URL(url).origin === new URL(urlInterface).origin; } catch { return false; }
  };
  session.defaultSession.setPermissionRequestHandler((_wc, permissao, responder, detalhes) => {
    responder(PERMISSOES_DA_INTERFACE.has(permissao) && daInterface(detalhes?.requestingUrl ?? ''));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permissao, origem) => PERMISSOES_DA_INTERFACE.has(permissao) && daInterface(origem ?? ''));

  if (!comoServico) criarAbertura();
  try {
    urlInterface = config.modo === 'cliente' ? await abrirCliente() : await subirServicos(config.modo);
    if (!urlInterface) return;
    if (comoServico) {
      registro.info(`servidor do escritório no ar em ${urlInterface}`);
      return;
    }
    await criarBandeja();
    criarJanela(urlInterface);
  } catch (erro) {
    falhar(erro.message);
  }
}

app.on('window-all-closed', () => {
  // Entre a tela de escolha e a janela principal não há janela aberta: não é para sair.
  if (!janela) return;
  if (config?.modo === 'servidor' && !saindo) return; // continua na área de notificação
  sair();
});
let bloqueioFeito = false;
app.on('before-quit', (evento) => {
  // Atualização baixada: ela instala ao fechar. Antes, a API bloqueia as gravações (backlog 226).
  if (!bloqueioFeito && atualizador?.estado?.estado === 'baixada') {
    evento.preventDefault();
    bloqueioFeito = true;
    void bloquearParaAtualizar().finally(() => app.quit());
    return;
  }
  saindo = true;
  encerrando = true;
  vigia?.parar();
  pararServicos();
});
