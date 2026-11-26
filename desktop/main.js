'use strict';

const { app, BrowserWindow, Menu, shell, session, dialog, nativeTheme } = require('electron');
const path = require('node:path');

const APP_URL = 'https://chatbox.dpdns.org/chat.html';
const ALLOWED_ORIGIN = 'https://chatbox.dpdns.org';
const ICON = path.join(__dirname, 'build', 'icon.png');

let mainWindow = null;

function isAppUrl(url) {
  try {
    return new URL(url).origin === ALLOWED_ORIGIN;
  } catch {
    return false;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 940,
    minHeight: 620,
    backgroundColor: '#0b0f1a',
    title: 'ChatBox',
    icon: ICON,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  // Links that belong to other sites open in the real browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      shell.openExternal(url).catch(() => {});
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    if (errorCode === -3) return; // aborted navigation, not a real failure
    mainWindow?.loadURL(`data:text/html,${encodeURIComponent(offlinePage(errorDescription, validatedURL))}`);
  });

  mainWindow.loadURL(APP_URL);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function offlinePage(message, url) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>ChatBox</title>
<style>body{margin:0;height:100vh;display:grid;place-items:center;background:#0b0f1a;color:#e8ecf6;
font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center;padding:24px}
h1{font-size:20px;margin:0 0 8px}p{margin:0 0 18px;opacity:.75;font-size:14px}
button{background:#2f6bff;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-size:14px;cursor:pointer}
code{opacity:.5;font-size:12px;display:block;margin-top:14px;word-break:break-all}</style></head>
<body><div><h1>Can't reach ChatBox</h1><p>${message || 'Check your internet connection and try again.'}</p>
<button onclick="location.href='${url || APP_URL}'">Try again</button>
<code>${url || APP_URL}</code></div></body></html>`;
}

function grantAppPermissions() {
  const ses = session.defaultSession;

  // Mic/camera/notifications are allowed only for the ChatBox origin.
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = details?.requestingUrl || webContents?.getURL() || '';
    const allowed = ['media', 'audioCapture', 'videoCapture', 'notifications', 'clipboard-sanitized-write', 'fullscreen'];
    callback(Boolean(isAppUrl(origin)) && allowed.includes(permission));
  });

  ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    const allowed = ['media', 'audioCapture', 'videoCapture', 'notifications', 'clipboard-sanitized-write', 'fullscreen'];
    return Boolean(isAppUrl(requestingOrigin)) && allowed.includes(permission);
  });

  ses.setDisplayMediaRequestHandler?.((request, callback) => callback({}));
}

function buildMenu() {
  const template = [
    {
      label: 'ChatBox',
      submenu: [
        { role: 'reload', label: 'Reload' },
        { role: 'forceReload', label: 'Force reload' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Actual size' },
        { role: 'zoomIn', label: 'Zoom in' },
        { role: 'zoomOut', label: 'Zoom out' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Full screen' },
        { type: 'separator' },
        {
          label: 'About ChatBox',
          click() {
            dialog.showMessageBox({
              type: 'info',
              title: 'About ChatBox',
              icon: ICON,
              message: 'ChatBox',
              detail: `Version ${app.getVersion()}\nDesktop client for ${ALLOWED_ORIGIN}\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome}`,
              buttons: ['OK'],
            });
          },
        },
        { type: 'separator' },
        { role: 'quit', label: 'Quit ChatBox' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'toggleDevTools', label: 'Developer tools', visible: !app.isPackaged },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark';
    grantAppPermissions();
    buildMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
