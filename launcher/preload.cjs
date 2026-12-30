// The launcher window's only bridge to the main process.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('dt', {
  refresh: () => ipcRenderer.invoke('dt:refresh'),
  install: (id, version) => ipcRenderer.invoke('dt:install', id, version),
  uninstall: (id, version) => ipcRenderer.invoke('dt:uninstall', id, version),
  play: (id, version) => ipcRenderer.invoke('dt:play', id, version),
  open: (what, id) => ipcRenderer.invoke('dt:open', what, id),
  onProgress: (fn) => ipcRenderer.on('dt:progress', (e, p) => fn(p)),
  onState: (fn) => ipcRenderer.on('dt:state', (e, s) => fn(s)),
});
