import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import { startBridgeServer, type RunningBridge } from '@astra/server';

let mainWindow: BrowserWindow | null = null;
let bridge: RunningBridge | null = null;

async function createAppWindow(): Promise<void> {
  const appRoot = app.getAppPath();
  const webDistDir = join(appRoot, 'web', 'dist');
  const preloadPath = join(appRoot, 'electron', 'preload.cjs');
  const dataDir = join(app.getPath('userData'), 'astra-data');
  const cwd = process.env.ASTRA_CWD ?? (app.isPackaged ? app.getPath('home') : process.cwd());

  bridge = await startBridgeServer({
    port: 0,
    cwd,
    dataDir,
    webDistDir,
  });

  mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 840,
    minHeight: 580,
    frame: false,
    backgroundColor: '#080a18',
    title: 'Astra Companion',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (bridge && !url.startsWith(bridge.url)) {
      event.preventDefault();
      if (url.startsWith('http://') || url.startsWith('https://')) {
        void shell.openExternal(url);
      }
    }
  });

  await mainWindow.loadURL(bridge.url);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.on('astra:minimize', () => {
  mainWindow?.minimize();
});

ipcMain.on('astra:toggle-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
});

ipcMain.on('astra:close', () => {
  mainWindow?.close();
});

process.on('uncaughtException', (err) => {
  process.stderr.write(`Fatal main process error: ${err.stack ?? err.message}\n`);
  app.exit(1);
});

app.whenReady().then(() => {
  createAppWindow().catch((err: unknown) => {
    const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
    process.stderr.write(`Failed to open companion window: ${message}\n`);
    app.exit(1);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', async (event) => {
  if (bridge) {
    event.preventDefault();
    const active = bridge;
    bridge = null;
    await active.close();
    app.quit();
  }
});
