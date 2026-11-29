// Ponte da tela de escolha do modo (escolha.html) com o processo principal.
// Só estas três funções ficam visíveis para a página; nada de Node nela.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sciadv', {
  procurarServidores: () => ipcRenderer.invoke('rede:procurar'),
  testarServidor: (url) => ipcRenderer.invoke('rede:testar', url),
  escolher: (config) => ipcRenderer.invoke('config:escolher', config),
  situacao: () => ipcRenderer.invoke('config:situacao'),
});
