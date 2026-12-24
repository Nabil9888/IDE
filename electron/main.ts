/**
 * AetherIDE — Electron main process.
 *
 * Responsibilities: window lifecycle, secure IPC handlers, and delegation to
 * the file-system / toolchain / process-runner services. No UI logic here,
 * no rendering — the renderer talks to this process exclusively through the
 * preload bridge (`window.aether`).
 */

import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import { IPC } from './ipcChannels';
import {
  createDirectory,
  createEmptyFile,
  deletePath,
  listFilesRecursive,
  loadProjectConfig,
  readDirLazy,
  readTextFile,
  renamePath,
  saveProjectConfig,
  writeTextFileAtomic,
  resolveInside,
} from './fileSystem';
import { detectToolchains } from './toolchain';
import {
  compileFile,
  killAllInteractiveRuns,
  killInteractiveRun,
  runAgainstTestCases,
  runFile,
  startInteractiveRun,
  writeToInteractiveRun,
} from './processRunner';
import type {
  CompileRequest,
  ProjectConfig,
  RunRequest,
  StartRunRequest,
  TestRunRequest,
} from '../shared/types';

const isDev =
  process.env.NODE_ENV === 'development' || Boolean(process.env.VITE_DEV_SERVER_URL);

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'AetherIDE',
    backgroundColor: '#0b0e14',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, // renderer cannot touch Node/IPC directly
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Open external links in the OS browser, never new Electron windows.
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isDev) {
    const devUrl = process.env.VITE_DEV_SERVER_URL ?? 'http://127.0.0.1:5173';
    void mainWindow.loadURL(devUrl);
    // mainWindow.webContents.openDevTools();
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ---------------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------------

function registerHandlers(): void {
  ipcMain.handle(IPC.selectFolder, async () => {
    const result = await dialog.showOpenDialog(mainWindow as BrowserWindow, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Open Project Folder',
    });
    return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
  });

  ipcMain.handle(IPC.readDir, (_e, dirPath: string) => readDirLazy(dirPath));
  ipcMain.handle(IPC.listFiles, (_e, root: string) => listFilesRecursive(root));

  ipcMain.handle(IPC.readFile, (_e, filePath: string) => readTextFile(filePath));

  ipcMain.handle(
    IPC.writeFile,
    (_e, workspaceRoot: string, filePath: string, content: string) =>
      writeTextFileAtomic(
        workspaceRoot ? resolveInside(workspaceRoot, filePath) : filePath,
        content,
      ),
  );

  // Mutating operations carry the workspace root so the main process — not
  // the renderer — enforces the "stay inside the workspace" invariant.
  ipcMain.handle(IPC.createFile, (_e, workspaceRoot: string, filePath: string) =>
    createEmptyFile(workspaceRoot, filePath),
  );
  ipcMain.handle(IPC.createFolder, (_e, workspaceRoot: string, dirPath: string) =>
    createDirectory(workspaceRoot, dirPath),
  );
  ipcMain.handle(IPC.rename, (_e, workspaceRoot: string, oldPath: string, newPath: string) =>
    renamePath(workspaceRoot, oldPath, newPath),
  );
  ipcMain.handle(IPC.delete, (_e, workspaceRoot: string, targetPath: string) =>
    deletePath(workspaceRoot, targetPath),
  );

  ipcMain.handle(IPC.loadConfig, (_e, workspaceRoot: string) =>
    loadProjectConfig(workspaceRoot),
  );
  ipcMain.handle(IPC.saveConfig, (_e, workspaceRoot: string, config: ProjectConfig) =>
    saveProjectConfig(workspaceRoot, config),
  );

  ipcMain.handle(IPC.detectToolchains, () => detectToolchains());

  ipcMain.handle(IPC.compile, (_e, req: CompileRequest) => compileFile(req));
  ipcMain.handle(IPC.run, (_e, req: RunRequest) => runFile(req));
  ipcMain.handle(IPC.runTests, (_e, req: TestRunRequest) =>
    runAgainstTestCases(
      req.filePath,
      req.workspaceRoot,
      req.testCases,
      req.flags ?? [],
      req.timeoutMs,
    ),
  );

  ipcMain.handle(IPC.startRun, async (_e, req: StartRunRequest) => {
    const runId = req.runId ?? `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const send = (event: import('../shared/types').RunStreamEvent) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC.runStream, event);
      }
    };
    await startInteractiveRun(runId, req, send);
    return { runId };
  });

  ipcMain.handle(IPC.writeStdin, (_e, runId: string, data: string) =>
    writeToInteractiveRun(runId, data),
  );
  ipcMain.handle(IPC.killRun, (_e, runId: string) => killInteractiveRun(runId));
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

app.whenReady().then(() => {
  registerHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  killAllInteractiveRuns();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => killAllInteractiveRuns());
