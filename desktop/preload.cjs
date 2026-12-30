// The game's only window into the desktop shell: a small, fixed Steam API.
// Present in Steam builds only — the game checks `window.reefSteam` before use.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('reefSteam', {
  status: () => ipcRenderer.invoke('steam:status'),
  unlock: (ids) => ipcRenderer.invoke('steam:unlock', ids),
  presence: (text) => ipcRenderer.invoke('steam:presence', text),
  toggleFullscreen: () => ipcRenderer.invoke('shell:fullscreen'),
});
