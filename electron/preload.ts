/**
 * Preload bridge — the ONLY surface the renderer can reach.
 *
 * `contextIsolation: true` + `nodeIntegration: false` + `sandbox: true`:
 * the renderer gets this typed `window.aether` object and nothing else
 * (no Node, no IPC primitives, no fs).
 */

import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from './ipcChannels';
import type { AetherApi, RunStreamEvent } from '../shared/types';

const api: AetherApi = {
  platform: 'electron',

  selectFolder: () => ipcRenderer.invoke(IPC.selectFolder),
  readDir: (dirPath) => ipcRenderer.invoke(IPC.readDir, dirPath),
  listFiles: (root) => ipcRenderer.invoke(IPC.listFiles, root),
  readFile: (filePath) => ipcRenderer.invoke(IPC.readFile, filePath),
  writeFile: (workspaceRoot, filePath, content) =>
    ipcRenderer.invoke(IPC.writeFile, workspaceRoot, filePath, content),
  createFile: (workspaceRoot, filePath) =>
    ipcRenderer.invoke(IPC.createFile, workspaceRoot, filePath),
  createFolder: (workspaceRoot, dirPath) =>
    ipcRenderer.invoke(IPC.createFolder, workspaceRoot, dirPath),
  rename: (workspaceRoot, oldPath, newPath) =>
    ipcRenderer.invoke(IPC.rename, workspaceRoot, oldPath, newPath),
  delete: (workspaceRoot, targetPath) =>
    ipcRenderer.invoke(IPC.delete, workspaceRoot, targetPath),
  loadConfig: (workspaceRoot) => ipcRenderer.invoke(IPC.loadConfig, workspaceRoot),
  saveConfig: (workspaceRoot, config) => ipcRenderer.invoke(IPC.saveConfig, workspaceRoot, config),
  detectToolchains: () => ipcRenderer.invoke(IPC.detectToolchains),
  compile: (req) => ipcRenderer.invoke(IPC.compile, req),
  run: (req) => ipcRenderer.invoke(IPC.run, req),
  runTests: (req) => ipcRenderer.invoke(IPC.runTests, req),
  startRun: (req) => ipcRenderer.invoke(IPC.startRun, req),
  writeStdin: (runId, data) => ipcRenderer.invoke(IPC.writeStdin, runId, data),
  killProcess: (runId) => ipcRenderer.invoke(IPC.killRun, runId),

  onRunOutput(cb) {
    const listener = (_event: unknown, payload: RunStreamEvent) => cb(payload);
    ipcRenderer.on(IPC.runStream, listener);
    return () => ipcRenderer.removeListener(IPC.runStream, listener);
  },
};

contextBridge.exposeInMainWorld('aether', api);
