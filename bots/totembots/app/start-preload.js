// Мост стартового экрана (start.html) с main.js: показать список сайтов, выбрать сайт, перейти в раздел панели, «Позже».
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('start', {
  pick: (site) => ipcRenderer.invoke('start-pick', site),
  go: (sec) => ipcRenderer.invoke('start-go', sec),
  skip: () => ipcRenderer.invoke('start-skip'),
  key: (id) => ipcRenderer.invoke('start-key', id),
  onShow: (cb) => ipcRenderer.on('start-show', (_e, d) => cb(d)),
});
