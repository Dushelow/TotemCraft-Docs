// Мост всплывающего меню (popup.html) с main.js: открыть меню, вернуть выбранный пункт.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('popup', {
  onOpen: (cb) => ipcRenderer.on('popup-open', (_e, d) => cb(d)),
  pick: (id) => ipcRenderer.send('popup-pick', id),
});
