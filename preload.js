const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const EVENTS = ['menu', 'open-paths', 'app:request-close', 'file:changed', 'dir:changed'];

contextBridge.exposeInMainWorld('api', {
  init: invoke('app:init'),
  setSettings: invoke('settings:set'),
  listThemes: invoke('themes:list'),
  openDialog: invoke('dialog:open'),
  openFolderDialog: invoke('dialog:openFolder'),
  saveAsDialog: invoke('dialog:saveAs'),
  confirmUnsaved: invoke('dialog:unsaved'),
  confirm: invoke('dialog:confirm'),
  showError: invoke('dialog:error'),
  readFile: invoke('file:read'),
  writeFile: invoke('file:write'),
  mtimes: invoke('file:mtimes'),
  watchFiles: invoke('files:watch'),
  listDir: invoke('dir:list'),
  watchDirs: invoke('dirs:watch'),
  openExternal: invoke('shell:openExternal'),
  openPath: invoke('shell:openPath'),
  closeReady: () => ipcRenderer.send('app:close-ready'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  on: (channel, cb) => {
    if (EVENTS.includes(channel)) ipcRenderer.on(channel, (_e, ...args) => cb(...args));
  },
});
