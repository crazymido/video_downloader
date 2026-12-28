const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = [
  'binaries:status',
  'video:progress',
  'video:log',
  'video:done',
  'video:failed',
  'update:status'
];

contextBridge.exposeInMainWorld('api', {
  getState: () => ipcRenderer.invoke('app:getState'),
  selectDir: () => ipcRenderer.invoke('app:selectDir'),
  openPath: (target) => ipcRenderer.invoke('app:openPath', target),
  showInFolder: (target) => ipcRenderer.invoke('app:showInFolder', target),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),

  checkUpdates: () => ipcRenderer.invoke('app:checkUpdates'),
  installUpdate: () => ipcRenderer.invoke('app:installUpdate'),

  fetchVideo: (url) => ipcRenderer.invoke('video:fetch', url),
  startDownload: (payload) => ipcRenderer.invoke('video:start', payload),
  cancelDownload: () => ipcRenderer.invoke('video:cancel'),

  // Subscribe to main-process events; returns an unsubscribe function.
  on(channel, callback) {
    if (!EVENTS.includes(channel)) return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
});
