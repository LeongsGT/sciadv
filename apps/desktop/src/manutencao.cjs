// Manutenção do app de desktop (backlog 5, 9, 10 e 12):
//   - registro do próprio app (app.log) e rodízio dos registros dos serviços
//   - chave dos anexos (chave-anexos), com cópia de recuperação
//   - pacote para o suporte (zip com os registros)
//   - atualização automática (electron-updater), quando há um endereço de atualizações

const { app, dialog, ipcMain, shell } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const LIMITE_LOG = 5 * 1024 * 1024;

// --- Registros -----------------------------------------------------------------------

/** Antes de abrir o registro de um serviço, guarda o da execução anterior (.1.log). */
function rodarRegistro(arquivo) {
  try {
    if (fs.existsSync(arquivo)) fs.renameSync(arquivo, arquivo.replace(/\.log$/, '.1.log'));
  } catch { /* em uso ou sem permissão: segue sobrescrevendo */ }
}

function criarRegistroApp(pastaLogs) {
  fs.mkdirSync(pastaLogs, { recursive: true });
  const arquivo = path.join(pastaLogs, 'app.log');
  try {
    if (fs.statSync(arquivo).size > LIMITE_LOG) rodarRegistro(arquivo);
  } catch { /* ainda não existe */ }
  const escrever = (nivel, texto) => {
    try {
      fs.appendFileSync(arquivo, `${new Date().toISOString()} ${nivel} ${texto}\n`);
    } catch { /* disco cheio: não há o que fazer */ }
  };
  process.on('uncaughtException', (e) => escrever('ERRO', e?.stack ?? String(e)));
  process.on('unhandledRejection', (e) => escrever('ERRO', e?.stack ?? String(e)));
  escrever('INFO', `SciAdv ${app.getVersion()} iniciando (Electron ${process.versions.electron}, ${os.platform()} ${os.release()})`);
  return { info: (t) => escrever('INFO', t), erro: (t) => escrever('ERRO', t) };
}

// --- Chave dos anexos ------------------------------------------------------------------

function chaveAnexos(pastaDados) {
  const arq = path.join(pastaDados, 'chave-anexos');
  try {
    const k = fs.readFileSync(arq, 'utf8').trim();
    if (Buffer.from(k, 'base64').length === 32) return k;
  } catch { /* primeira vez */ }
  const nova = crypto.randomBytes(32).toString('base64');
  fs.mkdirSync(pastaDados, { recursive: true });
  fs.writeFileSync(arq, nova, { mode: 0o600 });
  return nova;
}

// --- Zip simples (pacote para o suporte) ---------------------------------------------------

const TABELA = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b) => {
  let c = 0xffffffff;
  for (const x of b) c = TABELA[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function zip(arquivos) {
  const partes = [];
  const central = [];
  let offset = 0;
  for (const { nome, dados } of arquivos) {
    const n = Buffer.from(nome, 'utf8');
    const comp = zlib.deflateRawSync(dados);
    const crc = crc32(dados);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(dados.length, 22); local.writeUInt16LE(n.length, 26);
    partes.push(local, n, comp);
    const cab = Buffer.alloc(46);
    cab.writeUInt32LE(0x02014b50, 0); cab.writeUInt16LE(20, 4); cab.writeUInt16LE(20, 6); cab.writeUInt16LE(0x0800, 8); cab.writeUInt16LE(8, 10);
    cab.writeUInt32LE(crc, 16); cab.writeUInt32LE(comp.length, 20); cab.writeUInt32LE(dados.length, 24); cab.writeUInt16LE(n.length, 28);
    cab.writeUInt32LE(offset, 42);
    central.push(cab, n);
    offset += 30 + n.length + comp.length;
  }
  const tam = central.reduce((s, b) => s + b.length, 0);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(tam, 12); fim.writeUInt32LE(offset, 16);
  return Buffer.concat([...partes, ...central, fim]);
}

// --- Atualização automática -----------------------------------------------------------------

/**
 * Atualizações pelo electron-updater. O endereço vem de config.json ("atualizacoes") ou do
 * publish do instalador (latest.yml).
 *
 * A janela de atualização do escritório (backlog 484) manda aqui: nada é baixado nem instalado
 * fora dela, e a equipe é avisada antes. Quem decide é a API (`/servidor/manutencao/atualizacao/
 * janela`), porque a regra é de escritório e se testa sem subir Electron. Este processo pergunta
 * e obedece.
 *
 * `consultarJanela({ baixada, versao })` devolve a decisão, ou null quando não foi possível
 * perguntar (API no ar ainda não, computador cliente sem a API local). Sem resposta, o
 * comportamento é o antigo — baixa e instala ao fechar — porque travar a atualização para sempre
 * por não conseguir perguntar seria pior do que atualizar fora de hora.
 */
function criarAtualizador({ config, registro, comoServico = false, aoBaixar, consultarJanela, aoInstalar }) {
  const estado = { estado: 'inativo', mensagem: 'Atualização automática desligada nesta versão de desenvolvimento.' };
  // Como serviço, o programa roda de uma cópia em Arquivos de Programas que a conta dele não altera
  // (de propósito). O instalador instalaria a versão nova no perfil da conta do serviço, onde ela
  // não serve a ninguém, e fecharia o servidor no caminho.
  if (comoServico) {
    estado.mensagem = 'Este servidor roda como serviço do Windows e não se atualiza sozinho. Instale a versão nova e rode servico-windows.ps1 -Acao instalar de novo.';
    return { estado, verificar: async () => estado, instalar: () => {} };
  }
  if (!app.isPackaged) return { estado, verificar: async () => estado, instalar: () => {} };
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (e) {
    registro.erro(`electron-updater indisponível: ${e.message}`);
    estado.mensagem = 'Atualização automática indisponível nesta instalação.';
    return { estado, verificar: async () => estado, instalar: () => {} };
  }
  // Baixar deixa de ser automático: primeiro perguntamos à janela. O download pesa na mesma
  // internet que o escritório usa para peticionar, então ele também espera a janela.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = { info: (t) => registro.info(`[atualização] ${t}`), warn: (t) => registro.info(`[atualização] ${t}`), error: (t) => registro.erro(`[atualização] ${t}`), debug: () => {} };
  // Endereço próprio de atualizações só com https: por http, qualquer um no caminho troca o
  // latest.yml e o instalador juntos, e o sha512 confere porque vem do mesmo lugar.
  if (config.atualizacoes) {
    const feed = String(config.atualizacoes);
    if (/^https:\/\//i.test(feed)) autoUpdater.setFeedURL({ provider: 'generic', url: feed });
    else registro.erro(`[atualização] endereço de atualizações ignorado por não usar https: ${feed.slice(0, 120)}`);
  }
  Object.assign(estado, { estado: 'pronto', mensagem: `Versão ${app.getVersion()}. Ainda não verificou atualizações nesta sessão.` });

  const perguntar = async (baixada) => {
    if (typeof consultarJanela !== 'function') return null;
    try {
      return await consultarJanela({ baixada, versao: estado.versaoNova ?? null });
    } catch (e) {
      registro.info(`[atualização] não foi possível consultar a janela: ${e.message}`);
      return null;
    }
  };

  autoUpdater.on('checking-for-update', () => Object.assign(estado, { estado: 'verificando', mensagem: 'Procurando atualizações…' }));
  autoUpdater.on('update-not-available', () => Object.assign(estado, { estado: 'atualizado', mensagem: `Você está na versão mais recente (${app.getVersion()}).` }));
  autoUpdater.on('update-available', (i) => {
    Object.assign(estado, { estado: 'encontrada', versaoNova: i.version, mensagem: `Versão ${i.version} disponível.` });
    void (async () => {
      const d = await perguntar(false);
      if (d && !d.podeBaixar) {
        Object.assign(estado, { estado: 'aguardando_janela', mensagem: `Versão ${i.version} disponível. ${d.motivo}` });
        registro.info(`[atualização] ${d.motivo}`);
        return;
      }
      Object.assign(estado, { estado: 'baixando', mensagem: `Baixando a versão ${i.version}…` });
      try {
        await autoUpdater.downloadUpdate();
      } catch (e) {
        registro.erro(`[atualização] falha ao baixar: ${e?.message ?? e}`);
      }
    })();
  });
  autoUpdater.on('update-downloaded', (i) => {
    Object.assign(estado, { estado: 'baixada', versaoNova: i.version, mensagem: `A versão ${i.version} está pronta. Ela entra na próxima janela de atualização.` });
    aoBaixar(i.version);
    void passoDaInstalacao();
  });
  autoUpdater.on('error', (e) => {
    registro.erro(`[atualização] ${e?.message ?? e}`);
    Object.assign(estado, { estado: 'erro', mensagem: 'Não foi possível verificar atualizações agora (sem internet ou endereço de atualizações indisponível).' });
  });

  const instalar = () => (typeof aoInstalar === 'function' ? aoInstalar() : autoUpdater.quitAndInstall(true, true));

  /**
   * Com a atualização baixada, pergunta de minuto em minuto. É a própria API que avisa a equipe
   * quando chega a hora; aqui só esperamos o aviso prévio terminar para fechar e instalar.
   */
  let relogio = null;
  async function passoDaInstalacao() {
    if (estado.estado !== 'baixada') return;
    const d = await perguntar(true);
    // Sem resposta: fica o de antes, a atualização entra quando alguém fechar o SciAdv.
    if (!d) return;
    autoUpdater.autoInstallOnAppQuit = d.podeInstalar || !d.janela?.ativa;
    estado.mensagem = `A versão ${estado.versaoNova} está pronta. ${d.motivo}`;
    if (d.podeInstalar) {
      if (relogio) { clearInterval(relogio); relogio = null; }
      registro.info('[atualização] dentro da janela e com aviso cumprido: instalando');
      instalar();
      return;
    }
    if (!relogio) {
      relogio = setInterval(() => void passoDaInstalacao(), 60_000);
      relogio.unref?.();
    }
  }

  const verificar = async () => {
    try {
      await autoUpdater.checkForUpdates();
    } catch { /* o evento "error" já registrou */ }
    return estado;
  };
  setTimeout(() => void verificar(), 60_000).unref();
  setInterval(() => void verificar(), 6 * 60 * 60 * 1000).unref();
  return { estado, verificar, instalar: () => autoUpdater.quitAndInstall(true, true) };
}

// --- Ponte com a tela "Sobre" ----------------------------------------------------------------

function registrarPonte({ pastas, config, origemPermitida, atualizador, registro, sair, recuperarAcesso }) {
  const permitido = (e) => {
    try {
      return new URL(e.senderFrame?.url ?? e.sender.getURL()).origin === origemPermitida();
    } catch {
      return false;
    }
  };
  const tratar = (canal, fn) => ipcMain.handle(canal, (e, ...a) => {
    if (!permitido(e)) throw new Error('Origem não permitida.');
    return fn(...a);
  });

  // A tela de entrada oferece "Esqueci a senha" só dentro do app de desktop: abre a recuperação local.
  tratar('sobre:recuperar-acesso', () => { recuperarAcesso?.(); });
  tratar('sobre:info', () => ({
    versao: app.getVersion(), modo: config().modo, pastaDados: pastas.dados, pastaLogs: pastas.logs, pastaBackups: pastas.backups,
    atualizacao: { ...atualizador.estado },
  }));
  tratar('sobre:abrir-pasta', (qual) => {
    const alvo = { dados: pastas.dados, logs: pastas.logs, backups: pastas.backups }[qual];
    if (alvo) { fs.mkdirSync(alvo, { recursive: true }); return shell.openPath(alvo); }
    return undefined;
  });
  tratar('sobre:verificar-atualizacao', async () => ({ ...(await atualizador.verificar()) }));
  tratar('sobre:instalar-atualizacao', () => { atualizador.instalar(); });
  tratar('sobre:pacote-suporte', () => {
    try {
      const arquivos = [];
      if (fs.existsSync(pastas.logs)) {
        for (const nome of fs.readdirSync(pastas.logs)) {
          const p = path.join(pastas.logs, nome);
          if (fs.statSync(p).isFile()) arquivos.push({ nome: `registros/${nome}`, dados: fs.readFileSync(p) });
        }
      }
      // O pacote vai para o suporte: sem a conexão do PostgreSQL (usuário e senha) nem qualquer
      // campo com cara de segredo, como o próprio sistema.txt promete.
      const cfg = { ...config() };
      delete cfg.postgres;
      for (const k of Object.keys(cfg)) if (/senha|segredo|token|chave|password|secret/i.test(k)) cfg[k] = '(retirado)';
      arquivos.push({ nome: 'configuracao.json', dados: Buffer.from(JSON.stringify(cfg, null, 2)) });
      arquivos.push({ nome: 'sistema.txt', dados: Buffer.from([
        `SciAdv ${app.getVersion()} · Electron ${process.versions.electron} · Node ${process.versions.node}`,
        `${os.type()} ${os.release()} ${os.arch()} · ${Math.round(os.totalmem() / 2 ** 30)} GB de memória · livre ${Math.round(os.freemem() / 2 ** 30)} GB`,
        `Gerado em ${new Date().toLocaleString('pt-BR')}`,
        'Este pacote não contém processos, clientes, documentos, senhas nem chaves; só os registros técnicos.',
      ].join('\r\n')) });
      const destino = path.join(app.getPath('downloads'), `SciAdv-suporte-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.zip`);
      fs.writeFileSync(destino, zip(arquivos));
      shell.showItemInFolder(destino);
      return { caminho: destino };
    } catch (e) {
      registro.erro(`pacote de suporte: ${e.message}`);
      return { erro: `Não foi possível gerar o pacote: ${e.message}` };
    }
  });
  tratar('sobre:salvar-chave', async () => {
    if (config().modo === 'cliente') return { erro: 'Os anexos ficam no computador servidor: salve a chave por lá.' };
    const r = await dialog.showSaveDialog({
      title: 'Salvar a chave de recuperação dos anexos', defaultPath: path.join(app.getPath('documents'), 'SciAdv-chave-dos-anexos.txt'),
      filters: [{ name: 'Texto', extensions: ['txt'] }],
    });
    if (r.canceled || !r.filePath) return { cancelado: true };
    const chave = fs.readFileSync(path.join(pastas.dados, 'chave-anexos'), 'utf8').trim();
    fs.writeFileSync(r.filePath, [
      'SciAdv — chave de recuperação dos anexos',
      '',
      'Guarde este arquivo fora do computador (pen drive, cofre de senhas). Quem tiver esta chave e os',
      'arquivos do escritório consegue abrir os documentos. Para usar em outro computador: Sobre o SciAdv →',
      '"Importar chave de outro computador".',
      '',
      `CHAVE=${chave}`,
      '',
    ].join('\r\n'));
    registro.info('chave de recuperação dos anexos salva pelo usuário');
    return { caminho: r.filePath };
  });
  tratar('sobre:importar-chave', async () => {
    if (config().modo === 'cliente') return { erro: 'Os anexos ficam no computador servidor: importe a chave por lá.' };
    const r = await dialog.showOpenDialog({ title: 'Escolher a chave de recuperação', properties: ['openFile'], filters: [{ name: 'Texto', extensions: ['txt'] }] });
    if (r.canceled || !r.filePaths[0]) return { cancelado: true };
    const texto = fs.readFileSync(r.filePaths[0], 'utf8');
    const chave = /CHAVE=([A-Za-z0-9+/=]{40,})/.exec(texto)?.[1];
    if (!chave || Buffer.from(chave, 'base64').length !== 32) return { erro: 'Este arquivo não tem uma chave do SciAdv válida.' };
    const conf = await dialog.showMessageBox({
      type: 'warning', buttons: ['Importar e reiniciar', 'Cancelar'], defaultId: 1, cancelId: 1, title: 'SciAdv',
      message: 'Trocar a chave dos anexos deste computador?',
      detail: 'Use só para abrir anexos vindos de outro computador (backup restaurado). Os anexos cifrados com a chave atual deixam de abrir até você voltar a ela — a chave atual fica guardada como "chave-anexos.anterior" na pasta de dados.',
    });
    if (conf.response !== 0) return { cancelado: true };
    const arq = path.join(pastas.dados, 'chave-anexos');
    if (fs.existsSync(arq)) fs.copyFileSync(arq, `${arq}.anterior`);
    fs.writeFileSync(arq, chave, { mode: 0o600 });
    registro.info('chave dos anexos importada');
    setTimeout(() => { app.relaunch(); sair(); }, 300);
    return { ok: true };
  });
}

/**
 * Chave dos anexos trazida de uma cópia externa (a API grava backups/chave-anexos.importar ao trazer
 * a cópia de outro computador). Troca a chave antes de os serviços subirem; a atual fica como
 * chave-anexos.anterior. Devolve true se trocou.
 */
function importarChavePendente(pastaDados, registro) {
  const pendente = path.join(pastaDados, 'backups', 'chave-anexos.importar');
  if (!fs.existsSync(pendente)) return false;
  const chave = fs.readFileSync(pendente, 'utf8').trim();
  fs.rmSync(pendente, { force: true });
  if (Buffer.from(chave, 'base64').length !== 32) {
    registro?.erro?.('chave dos anexos trazida da cópia é inválida: ignorada');
    return false;
  }
  const arq = path.join(pastaDados, 'chave-anexos');
  if (fs.existsSync(arq)) {
    if (fs.readFileSync(arq, 'utf8').trim() === chave) return false;
    fs.copyFileSync(arq, `${arq}.anterior`);
  }
  fs.writeFileSync(arq, chave, { mode: 0o600 });
  registro?.info?.('chave dos anexos importada da cópia externa');
  return true;
}

module.exports = { rodarRegistro, criarRegistroApp, chaveAnexos, criarAtualizador, registrarPonte, importarChavePendente };
