// Ponte da tela "Recuperar o acesso do sócio" (recuperar.html) com o processo principal.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sciadvRecuperar', {
  socios: () => ipcRenderer.invoke('recuperar:socios'),
  definir: (id, senha) => ipcRenderer.invoke('recuperar:definir', String(id), String(senha)),
});
