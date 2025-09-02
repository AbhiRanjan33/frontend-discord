const { app, BrowserWindow, ipcMain, desktopCapturer } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), // Secure bridge to renderer
      nodeIntegration: false, // Security best practice
      contextIsolation: true,
    },
  });

  win.loadFile('login.html'); // Loads the entry HTML
  win.webContents.on('did-finish-load', () => {
    win.webContents.insertCSS(`
      #voice-controls button { margin: 5px; padding: 5px 10px; }
      #voice-status { margin-left: 10px; }
      #active-users { margin-top: 10px; color: #dcddde; }
    `); // Optional CSS for UI
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// IPC for secure communication
ipcMain.handle('store-data', async (event, key, value) => {
  // Placeholder for storage (e.g., electron-store)
});