import { app, BrowserWindow, ipcMain, safeStorage, shell } from 'electron';
import { join } from 'node:path';
import { startBridgeServer, type RunningBridge, type SecretBox } from '@astra/server';

function createElectronSecretBox(): SecretBox | undefined {
  if (!safeStorage.isEncryptionAvailable()) return undefined;
  return {
    kind: 'dpapi',
    encrypt(plaintext: string): string {
      return `dpapi:${safeStorage.encryptString(plaintext).toString('base64')}`;
    },
    decrypt(ciphertext: string): string {
      if (ciphertext.startsWith('dpapi:')) {
        const buf = Buffer.from(ciphertext.slice('dpapi:'.length), 'base64');
        return safeStorage.decryptString(buf);
      }
      if (ciphertext.startsWith('plain:')) {
        return Buffer.from(ciphertext.slice('plain:'.length), 'base64').toString('utf8');
      }
      return ciphertext;
    },
  };
}

let mainWindow: BrowserWindow | null = null;
let bridge: RunningBridge | null = null;
let shuttingDown = false;

async function shutdownAndExit(exitCode: number): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  const failsafe = setTimeout(() => {
    bridge?.forceStopSync();
    app.exit(exitCode);
  }, 2500);
  failsafe.unref();

  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.destroy();
    }
    mainWindow = null;

    const active = bridge;
    bridge = null;
    if (active) {
      await active.close();
    }
  } catch (err) {
    const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
    process.stderr.write(`Error during shutdown: ${message}\n`);
  } finally {
    clearTimeout(failsafe);
    app.exit(exitCode);
  }
}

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
    secretBox: createElectronSecretBox(),
  });

  if (shuttingDown) {
    await bridge.close();
    return;
  }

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

  mainWindow.on('closed', () => {
    mainWindow = null;
    void shutdownAndExit(0);
  });

  await mainWindow.loadURL(bridge.url);
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.exit(0);
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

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
    void shutdownAndExit(1);
  });

  process.on('unhandledRejection', (reason) => {
    process.stderr.write(`Unhandled rejection in main process: ${String(reason)}\n`);
  });

  process.on('exit', () => {
    bridge?.forceStopSync();
  });

  process.on('SIGINT', () => void shutdownAndExit(0));
  process.on('SIGTERM', () => void shutdownAndExit(0));

  app.whenReady().then(() => {
    createAppWindow().catch((err: unknown) => {
      const message = err instanceof Error ? (err.stack ?? err.message) : String(err);
      process.stderr.write(`Failed to open companion window: ${message}\n`);
      void shutdownAndExit(1);
    });
  });

  app.on('window-all-closed', () => {
    void shutdownAndExit(0);
  });

  app.on('before-quit', (event) => {
    if (!shuttingDown) {
      event.preventDefault();
      void shutdownAndExit(0);
    }
  });
}
