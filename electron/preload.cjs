const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('astraWindow', {
  minimize: () => ipcRenderer.send('astra:minimize'),
  toggleMaximize: () => ipcRenderer.send('astra:toggle-maximize'),
  close: () => ipcRenderer.send('astra:close'),
});
