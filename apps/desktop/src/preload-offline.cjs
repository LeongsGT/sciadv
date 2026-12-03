// Ponte da tela do modo offline (offline.html) com o processo principal. Nada de Node na página.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sciadvOffline', {
  dados: () => ipcRenderer.invoke('offline:dados'),
  anotar: (item) => ipcRenderer.invoke('offline:anotar', item),
  reconectar: () => ipcRenderer.invoke('offline:reconectar'),
});
