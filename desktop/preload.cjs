// 桌面版 preload：只把授权、无边框窗口控制、版本号交给页面（contextIsolation，页面拿不到 Node）
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bagScan', {
  license: {
    info: () => ipcRenderer.invoke('license:info'),
    activate: (code) => ipcRenderer.invoke('license:activate', String(code ?? '')),
  },
  window: {
    minimize: () => ipcRenderer.send('win:minimize'),
    toggleMax: () => ipcRenderer.send('win:toggle-max'),
    close: () => ipcRenderer.send('win:close'),
  },
  version: ipcRenderer.sendSync('app:version'),
  storage: {
    info: () => ipcRenderer.invoke('storage:info'),
    choose: () => ipcRenderer.invoke('storage:choose'),
    reset: () => ipcRenderer.invoke('storage:reset'),
    open: (which) => ipcRenderer.invoke('storage:open', which),
    relaunch: () => ipcRenderer.send('app:relaunch'),
    onExportSaved: (cb) => {
      const h = (_e, info) => cb(info);
      ipcRenderer.on('export:saved', h);
      return () => ipcRenderer.removeListener('export:saved', h);
    },
  },
});
