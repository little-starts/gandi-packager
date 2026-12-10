'use strict';

const {app, BrowserWindow, Menu, protocol, shell, session, ipcMain, dialog} = require('electron');
const path = require('node:path');
const settings = require('./application.json');
const {registerResources} = require('./resource-protocol.cjs');
const {resourcePath} = require('./resource-path.cjs');

if (typeof settings.storageId === 'string' && /^[a-f0-9]{32,64}$/.test(settings.storageId)) {
  const fs = require('node:fs');
  const requested = app.commandLine.getSwitchValue('user-data-dir');
  const data = requested ? path.resolve(requested) : path.join(app.getPath('appData'), 'gandi-packager', 'apps', settings.storageId);
  fs.mkdirSync(data, {recursive: true, mode: 0o700});
  app.setName('gandi-packager-' + settings.storageId.slice(0, 24));
  app.setPath('userData', data);
}

protocol.registerSchemesAsPrivileged([{scheme: 'project', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true
}}]);

const siteRoot = path.resolve(__dirname, 'site');
const resolveResource = requestURL => resourcePath(requestURL, siteRoot);

app.whenReady().then(async () => {
  registerResources(session.fromPartition('persist:game-public').protocol, resolveResource);
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
    {role: 'appMenu'}, {role: 'editMenu'}, {role: 'windowMenu'}
  ]) : null);
  const backgroundColor = typeof settings.backgroundColor === 'string' && /^#[0-9a-f]{6}$/i.test(settings.backgroundColor) ? settings.backgroundColor : '#2c2c36';
  const window = new BrowserWindow({
    title: settings.title, width: settings.width, height: settings.height,
    ...(settings.icon && ['application.png', 'application.ico'].includes(settings.icon) ? {icon: path.join(__dirname, settings.icon)} : {}),
    minWidth: 160, minHeight: 120,
    useContentSize: true,
    backgroundColor, frame: settings.windowControls !== 'frameless',
    autoHideMenuBar: true, show: false,
    webPreferences: {nodeIntegration: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, 'preload.cjs'), partition: 'persist:game-public'}
  });
  window.once('ready-to-show', () => {
    if (settings.windowMode === 'maximize') window.maximize();
    else if (settings.windowMode === 'fullscreen') window.setFullScreen(true);
    window.show();
  });
  require('./browser-permissions.cjs').installBrowserPermissions(window, dialog);
  const trusted = event => event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url === 'project://local/index.html';
  const visible = () => window.isVisible() && !window.isMinimized();
  let lastVisible = visible();
  const visibility = () => {
    const next = visible();
    if (next !== lastVisible) {lastVisible = next; window.webContents.send('app:visibility', next);}
  };
  for (const name of ['show', 'hide', 'minimize', 'restore']) window.on(name, visibility);
  ipcMain.handle('app:state', event => trusted(event) ? {visible: visible(), fullscreen: window.isFullScreen(), capabilities: {fullscreen: true, orientation: false, close: true}} : null);
  ipcMain.handle('app:control', (event, operation, input) => {
    if (!trusted(event)) return {status: 'failed', code: 'UNTRUSTED_CALLER'};
    if (operation === 'app.fullscreen' && input && typeof input.enabled === 'boolean' && Object.keys(input).length === 1) {
      window.setFullScreen(input.enabled); return {status: 'success'};
    }
    if (operation === 'app.close' && input === null) {
      setTimeout(() => {if (!window.isDestroyed()) window.close();}, 250);
      return {status: 'success'};
    }
    return {status: 'unsupported', code: 'UNSUPPORTED'};
  });
  ipcMain.handle('app:open-external', (event, url) => {
    if (!trusted(event) || typeof url !== 'string' || url.length > 2048) return false;
    let target;
    try {target = new URL(url);} catch {return false;}
    if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) return false;
    void shell.openExternal(target.href);
    return true;
  });
  window.on('closed', () => {
    ipcMain.removeHandler('app:state');
    ipcMain.removeHandler('app:control');
    ipcMain.removeHandler('app:open-external');
  });
  window.webContents.setWindowOpenHandler(({url}) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return {action: 'deny'};
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('project://local/')) event.preventDefault();
  });
  window.webContents.on('before-input-event', (event, input) => {
    if (event.defaultPrevented) return;
    if (input.key !== 'Escape' || input.type !== 'keyDown') return;
    if (settings.escapeBehavior === 'nothing') return;
    event.preventDefault();
    if (window.isFullScreen() && settings.escapeBehavior !== 'exit-only') window.setFullScreen(false);
    else if (settings.escapeBehavior === 'exit-only' || settings.escapeBehavior === 'unfullscreen-or-exit') window.close();
  });
  void window.loadURL('project://local/index.html');
});

app.on('window-all-closed', () => app.quit());
