const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  init: () => ipcRenderer.invoke('init'),
  setModel: (model) => ipcRenderer.invoke('set-model', model),
  togglePin: () => ipcRenderer.invoke('toggle-pin'),
  quit: () => ipcRenderer.send('quit'),
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
});
