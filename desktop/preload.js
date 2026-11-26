'use strict';

const { contextBridge } = require('electron');

// Read-only facts the web app can use to detect the desktop build.
contextBridge.exposeInMainWorld('chatboxDesktop', {
  isDesktop: true,
  platform: process.platform,
  version: process.env.CHATBOX_APP_VERSION || '',
});
