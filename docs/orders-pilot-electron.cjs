const { app, BrowserWindow } = require('electron');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'oms-pilot-electron-'));
app.setPath('userData', dataDirectory);

app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 1150, height: 850, webPreferences: {
    nodeIntegration: false, contextIsolation: true, sandbox: true
  } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.loadURL('http://127.0.0.1:4177/docs/orders-pilot.html?surface=desktop');
});
app.on('window-all-closed', () => app.quit());
