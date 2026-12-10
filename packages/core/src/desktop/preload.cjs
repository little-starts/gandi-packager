'use strict';
const {contextBridge, ipcRenderer} = require('electron');
if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('blockDesktop', Object.freeze({
    appState: () => ipcRenderer.invoke('app:state'),
    openExternal: url => ipcRenderer.invoke('app:open-external', String(url)),
    appControl: (operation, input) => ipcRenderer.invoke('app:control', operation, input),
    onVisibility: callback => {
      const listener = (_event, visible) => {if (typeof visible === 'boolean') callback(visible);};
      ipcRenderer.on('app:visibility', listener);
      return () => ipcRenderer.removeListener('app:visibility', listener);
    }
  }));
}
