// Ponte da janela principal com o app de desktop (tela "Sobre o SciAdv"): só estas funções,
// sem acesso ao Node nem ao sistema de arquivos. O processo principal confere a origem.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sciadvDesktop', {
  info: () => ipcRenderer.invoke('sobre:info'),
  abrirPasta: (qual) => ipcRenderer.invoke('sobre:abrir-pasta', String(qual)),
  verificarAtualizacao: () => ipcRenderer.invoke('sobre:verificar-atualizacao'),
  instalarAtualizacao: () => ipcRenderer.invoke('sobre:instalar-atualizacao'),
  gerarPacoteSuporte: () => ipcRenderer.invoke('sobre:pacote-suporte'),
  salvarChaveRecuperacao: () => ipcRenderer.invoke('sobre:salvar-chave'),
  importarChaveRecuperacao: () => ipcRenderer.invoke('sobre:importar-chave'),
  recuperarAcesso: () => ipcRenderer.invoke('sobre:recuperar-acesso'),
});
