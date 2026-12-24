/**
 * AetherIDE global store (Zustand).
 *
 * Owns: workspace + file tree, editor tabs, diagnostics, build/run state,
 * console lines, test cases/results, bottom-panel + sidebar layout, and
 * user settings. All platform work goes through `getApi()` (Electron IPC in
 * the desktop app, in-memory adapter in the browser preview) — the store
 * never touches Node, Electron or the filesystem directly.
 */

import { create } from 'zustand';
import type {
  BuildTask,
  Diagnostic,
  EditorTab,
  ExecutionResult,
  FileNode,
  IdeSettings,
  LanguageId,
  ProjectConfig,
  TestCase,
  TestCaseResult,
  ToolchainReport,
} from '../../shared/types';
import {
  DEFAULT_SETTINGS,
  isExecutableTarget,
  languageForPath,
  makeTestCase,
} from '../../shared/types';
import { diffLines } from '../../shared/diff';
import { getApi } from '../services/bridge';

export type BottomTabId = 'problems' | 'output' | 'console' | 'tests';
export type ConsoleStream = 'stdout' | 'stderr' | 'stdin' | 'system';

export interface ConsoleLine {
  id: number;
  stream: ConsoleStream;
  text: string;
  ts: number;
}

export interface PendingJump {
  path: string;
  line: number;
  column?: number;
  nonce: number;
}

const SESSION_KEY = 'aether-ide.session.v1';
const MAX_CONSOLE_LINES = 1000;
const AUTO_OPEN_BASENAMES = ['main.cpp', 'main.c', 'app.py', 'main.py', 'Main.java', 'hello.c'];

export function joinPath(a: string, b: string): string {
  if (!a) return b;
  const sep = a.includes('\\') ? '\\' : '/';
  return a.endsWith(sep) || a.endsWith('/') ? `${a}${b}` : `${a}${sep}${b}`;
}

export function baseName(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] ?? p;
}

function parentPath(p: string): string {
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  if (idx < 0) return p;
  if (idx === 0) return p.slice(0, 1);
  return p.slice(0, idx);
}

function diagnosticMatchesFile(d: Diagnostic, filePath: string): boolean {
  if (!d.filePath && !d.fileName) return false;
  if (d.filePath === filePath) return true;
  if (d.fileName && d.fileName === baseName(filePath)) return true;
  if (d.filePath && d.filePath.replace(/\\/g, '/').endsWith('/' + baseName(filePath))) return true;
  return false;
}

function replaceDiagnosticsForFile(
  existing: Diagnostic[],
  filePath: string,
  next: Diagnostic[],
): Diagnostic[] {
  const kept = existing.filter((d) => !diagnosticMatchesFile(d, filePath));
  const seen = new Set<string>();
  const merged = [...kept];
  for (const d of next) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    merged.push(d);
  }
  return merged;
}

function updateTree(nodes: FileNode[], targetPath: string, fn: (node: FileNode) => FileNode): FileNode[] {
  return nodes.map((node) => {
    if (node.path === targetPath) return fn(node);
    if (node.children) return { ...node, children: updateTree(node.children, targetPath, fn) };
    return node;
  });
}

function pushConsole(lines: ConsoleLine[], stream: ConsoleStream, text: string, ts = Date.now()): ConsoleLine[] {
  const parts = text.replace(/\r\n/g, '\n').split('\n');
  // A trailing chunk without newline still becomes a line (streaming output).
  const next = [...lines];
  parts.forEach((part, i) => {
    const isLastEmpty = i === parts.length - 1 && part === '';
    if (isLastEmpty && parts.length > 1) return;
    next.push({ id: ts * 1000 + next.length, stream, text: part, ts });
  });
  return next.slice(-MAX_CONSOLE_LINES);
}

function loadSession(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function initialSettings(): IdeSettings {
  const saved = loadSession().settings as Partial<IdeSettings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
}

let lastSessionJson = '';
function persistSession(partial: {
  workspaceRoot: string | null;
  tabs: EditorTab[];
  activeTabId: string | null;
  settings: IdeSettings;
  sidebarWidth: number;
  bottomHeight: number;
  bottomTab: BottomTabId;
}): void {
  const payload = {
    workspaceRoot: partial.workspaceRoot,
    openPaths: partial.tabs.map((t) => t.path),
    activeTabId: partial.activeTabId,
    settings: partial.settings,
    sidebarWidth: partial.sidebarWidth,
    bottomHeight: partial.bottomHeight,
    bottomTab: partial.bottomTab,
  };
  const json = JSON.stringify(payload);
  if (json === lastSessionJson) return;
  lastSessionJson = json;
  try {
    localStorage.setItem(SESSION_KEY, json);
  } catch {
    /* storage full/unavailable — session simply won't persist */
  }
}

const autosaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const configTimer = { current: null as ReturnType<typeof setTimeout> | null };

interface IdeState {
  // workspace
  workspaceRoot: string | null;
  workspaceName: string;
  fileTree: FileNode[] | null;
  allFilePaths: string[];
  expandedPaths: string[];
  projectConfig: ProjectConfig | null;
  toolchain: ToolchainReport | null;

  // editor
  tabs: EditorTab[];
  activeTabId: string | null;
  diagnostics: Diagnostic[];
  pendingJump: PendingJump | null;
  cursor: { line: number; column: number };

  // build / run / tests
  buildTask: BuildTask | null;
  buildLog: ConsoleLine[];
  lastExecution: ExecutionResult | null;
  consoleLines: ConsoleLine[];
  running: boolean;
  building: boolean;
  testing: boolean;
  interactiveRunId: string | null;
  testCases: TestCase[];
  testResults: TestCaseResult[];
  selectedTestId: string | null;

  // layout + ui
  bottomTab: BottomTabId;
  bottomHeight: number;
  sidebarWidth: number;
  settings: IdeSettings;
  settingsOpen: boolean;
  quickOpenOpen: boolean;
  statusMessage: { kind: 'info' | 'error' | 'success'; text: string; ts: number } | null;

  // actions
  init(): Promise<void>;
  openFolder(): Promise<void>;
  loadWorkspace(root: string): Promise<void>;
  toggleFolder(node: FileNode): Promise<void>;
  refreshDir(dirPath: string): Promise<void>;
  openFile(filePath: string): Promise<EditorTab | null>;
  closeTab(tabId: string): void;
  activateTab(tabId: string): void;
  updateTabContent(path: string, content: string): void;
  saveTab(path?: string): Promise<boolean>;
  saveAll(): Promise<void>;
  createFileIn(parentPath: string, name: string): Promise<void>;
  createFolderIn(parentPath: string, name: string): Promise<void>;
  renameNode(oldPath: string, newName: string): Promise<void>;
  deleteNode(targetPath: string): Promise<void>;

  buildActive(): Promise<void>;
  runActive(): Promise<void>;
  startInteractive(): Promise<void>;
  stopRun(): Promise<void>;
  writeStdin(data: string): Promise<void>;
  runTests(): Promise<void>;

  addTestCase(): void;
  updateTestCase(id: string, patch: Partial<TestCase>): void;
  removeTestCase(id: string): void;
  setSelectedTestId(id: string | null): void;

  jumpToDiagnostic(d: Diagnostic): Promise<void>;
  clearDiagnosticsForFile(path: string): void;
  setCursor(line: number, column: number): void;

  setBottomTab(tab: BottomTabId): void;
  setBottomHeight(h: number): void;
  setSidebarWidth(w: number): void;
  setSettingsOpen(open: boolean): void;
  setQuickOpenOpen(open: boolean): void;
  updateSettings(patch: Partial<IdeSettings>): void;
  setCompilerFlags(language: LanguageId, flagsText: string): void;
  updateProjectConfig(patch: Partial<ProjectConfig>): void;
  setStatus(kind: 'info' | 'error' | 'success', text: string): void;
  clearStatus(): void;
  clearConsole(): void;
}

// ---------------------------------------------------------------------------
// Internal helpers that need get/set
// ---------------------------------------------------------------------------

type Get = () => IdeState;
type Set = (partial: Partial<IdeState> | ((s: IdeState) => Partial<IdeState>)) => void;

function activeTab(state: IdeState): EditorTab | null {
  return state.tabs.find((t) => t.id === state.activeTabId) ?? null;
}

function flagsFor(state: IdeState, language: LanguageId): string[] {
  return state.projectConfig?.compilerFlags?.[language] ?? [];
}

function scheduleConfigSave(get: Get): void {
  if (configTimer.current) clearTimeout(configTimer.current);
  configTimer.current = setTimeout(() => {
    const s = get();
    if (!s.workspaceRoot || !s.projectConfig) return;
    void getApi()
      .saveConfig(s.workspaceRoot, {
        ...s.projectConfig,
        defaultTestCases: s.testCases,
      })
      .catch(() => undefined);
  }, 400);
}

async function compileTab(get: Get, set: Set, tab: EditorTab): Promise<BuildTask> {
  const s = get();
  if (!s.workspaceRoot) throw new Error('No workspace open — open a folder first.');
  if (tab.dirty) await get().saveTab(tab.id);
  const task = await getApi().compile({
    filePath: tab.path,
    workspaceRoot: s.workspaceRoot,
    flags: flagsFor(s, tab.language),
    timeoutMs: s.projectConfig?.buildTimeoutMs ?? 30000,
  });
  set({
    buildTask: task,
    diagnostics: replaceDiagnosticsForFile(s.diagnostics, tab.path, task.diagnostics),
    buildLog: [
      ...pushConsole([], 'system', `$ ${task.command} ${task.args.join(' ')}`),
      ...pushConsole([], task.status === 'success' ? 'stdout' : 'stderr', task.stdout + task.stderr),
    ],
  });
  return task;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export const useIdeStore = create<IdeState>()((set, get) => ({
  workspaceRoot: null,
  workspaceName: '',
  fileTree: null,
  allFilePaths: [],
  expandedPaths: [],
  projectConfig: null,
  toolchain: null,

  tabs: [],
  activeTabId: null,
  diagnostics: [],
  pendingJump: null,
  cursor: { line: 1, column: 1 },

  buildTask: null,
  buildLog: [],
  lastExecution: null,
  consoleLines: [],
  running: false,
  building: false,
  testing: false,
  interactiveRunId: null,
  testCases: [],
  testResults: [],
  selectedTestId: null,

  bottomTab: 'console',
  bottomHeight: 220,
  sidebarWidth: 260,
  settings: initialSettings(),
  settingsOpen: false,
  quickOpenOpen: false,
  statusMessage: null,

  async init() {
    const api = getApi();
    // Interactive stream subscription (registered once).
    api.onRunOutput((event) => {
      const s = get();
      if (s.interactiveRunId && event.runId !== s.interactiveRunId) return;
      if (event.type === 'stdout') {
        set({ consoleLines: pushConsole(s.consoleLines, 'stdout', event.data ?? '') });
      } else if (event.type === 'stderr' || event.type === 'error') {
        set({ consoleLines: pushConsole(s.consoleLines, 'stderr', event.data ?? '') });
      } else if (event.type === 'exit') {
        const summary = `Process exited — code ${event.exitCode ?? 'null'}${event.signal ? `, signal ${event.signal}` : ''} in ${event.durationMs ?? 0} ms`;
        set({
          running: false,
          interactiveRunId: null,
          consoleLines: pushConsole(get().consoleLines, 'system', summary),
        });
      }
    });

    void api
      .detectToolchains()
      .then((toolchain) => set({ toolchain }))
      .catch(() => undefined);

    const session = loadSession();
    const savedRoot = typeof session.workspaceRoot === 'string' ? session.workspaceRoot : null;
    const savedTab = session.bottomTab;
    set({
      bottomTab:
        savedTab === 'problems' || savedTab === 'output' || savedTab === 'console' || savedTab === 'tests'
          ? savedTab
          : get().bottomTab,
      bottomHeight: typeof session.bottomHeight === 'number' ? session.bottomHeight : get().bottomHeight,
      sidebarWidth: typeof session.sidebarWidth === 'number' ? session.sidebarWidth : get().sidebarWidth,
    });

    if (savedRoot) {
      try {
        await get().loadWorkspace(savedRoot);
        if (get().workspaceRoot) return;
      } catch {
        /* stale session (folder moved/deleted) — fall through */
      }
    }
    if (api.platform === 'web') {
      await get().openFolder(); // activates the demo workspace in the browser
    }
  },

  async openFolder() {
    const root = await getApi().selectFolder();
    if (!root) return;
    await get().loadWorkspace(root);
  },

  async loadWorkspace(root: string) {
    const api = getApi();
    const [tree, config, files] = await Promise.all([
      api.readDir(root),
      api.loadConfig(root),
      api.listFiles(root),
    ]);

    const session = loadSession();
    const sessionRoot = session.workspaceRoot === root ? root : null;
    const savedOpenPaths = Array.isArray(session.openPaths) ? (session.openPaths as string[]) : [];
    const savedActive = typeof session.activeTabId === 'string' ? session.activeTabId : null;

    set({
      workspaceRoot: root,
      workspaceName: baseName(root),
      fileTree: tree,
      allFilePaths: files,
      expandedPaths: [],
      projectConfig: config,
      testCases: config.defaultTestCases.length ? config.defaultTestCases : [makeTestCase({}, 0)],
      testResults: [],
      selectedTestId: null,
      diagnostics: [],
      tabs: [],
      activeTabId: null,
    });

    // Restore this workspace's previously open tabs.
    if (sessionRoot) {
      for (const p of savedOpenPaths) {
        if (typeof p === 'string') await get().openFile(p).catch(() => null);
      }
      if (savedActive && get().tabs.some((t) => t.id === savedActive)) {
        set({ activeTabId: savedActive });
      }
    }

    // Auto-open an entry file so first paint is never an empty editor.
    if (!get().activeTabId) {
      const entry = config.entryFile
        ? files.find((f) => f === config.entryFile || baseName(f) === config.entryFile)
        : undefined;
      const auto =
        entry ??
        AUTO_OPEN_BASENAMES.map((name) => files.find((f) => baseName(f) === name)).find(Boolean) ??
        files.find((f) => isExecutableTarget(f));
      if (auto) await get().openFile(auto).catch(() => null);
    }
  },

  async toggleFolder(node: FileNode) {
    const expanded = get().expandedPaths.includes(node.path);
    if (expanded) {
      set({ expandedPaths: get().expandedPaths.filter((p) => p !== node.path) });
      return;
    }
    set({ expandedPaths: [...get().expandedPaths, node.path] });
    if (!node.loaded || !node.children) {
      const children = await getApi().readDir(node.path);
      set((s) => ({
        fileTree: s.fileTree
          ? updateTree(s.fileTree, node.path, (n) => ({ ...n, children, loaded: true }))
          : s.fileTree,
      }));
    }
  },

  async refreshDir(dirPath: string) {
    const s = get();
    if (!s.workspaceRoot) return;
    const [children, files] = await Promise.all([
      getApi().readDir(dirPath),
      getApi().listFiles(s.workspaceRoot),
    ]);
    set((st) => ({
      allFilePaths: files,
      fileTree:
        dirPath === st.workspaceRoot
          ? children
          : st.fileTree
            ? updateTree(st.fileTree, dirPath, (n) => ({ ...n, children, loaded: true }))
            : st.fileTree,
    }));
  },

  async openFile(filePath: string) {
    const existing = get().tabs.find((t) => t.id === filePath);
    if (existing) {
      set({ activeTabId: filePath });
      return existing;
    }
    let content: string;
    try {
      const result = await getApi().readFile(filePath);
      content = result.content;
    } catch (err) {
      get().setStatus('error', err instanceof Error ? err.message : String(err));
      return null;
    }
    const tab: EditorTab = {
      id: filePath,
      path: filePath,
      fileName: baseName(filePath),
      language: languageForPath(filePath),
      content,
      savedContent: content,
      dirty: false,
    };
    set((s) => ({ tabs: [...s.tabs, tab], activeTabId: filePath }));
    return tab;
  },

  closeTab(tabId: string) {
    const s = get();
    const idx = s.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    const tabs = s.tabs.filter((t) => t.id !== tabId);
    let activeTabId = s.activeTabId;
    if (activeTabId === tabId) {
      activeTabId = tabs.length ? (tabs[Math.min(idx, tabs.length - 1)] as EditorTab).id : null;
    }
    const timer = autosaveTimers.get(tabId);
    if (timer) clearTimeout(timer);
    autosaveTimers.delete(tabId);
    set({ tabs, activeTabId });
  },

  activateTab(tabId: string) {
    set({ activeTabId: tabId });
  },

  updateTabContent(path: string, content: string) {
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === path ? { ...t, content, dirty: content !== t.savedContent } : t,
      ),
    }));
    const settings = get().settings;
    if (settings.autoSave) {
      const existing = autosaveTimers.get(path);
      if (existing) clearTimeout(existing);
      autosaveTimers.set(
        path,
        setTimeout(() => {
          void get().saveTab(path);
        }, settings.autoSaveDelayMs),
      );
    }
  },

  async saveTab(path?: string) {
    const s = get();
    const tab = path ? s.tabs.find((t) => t.id === path) : activeTab(s);
    if (!tab) return false;
    try {
      await getApi().writeFile(s.workspaceRoot ?? '', tab.path, tab.content);
      set((st) => ({
        tabs: st.tabs.map((t) =>
          t.id === tab.id ? { ...t, savedContent: t.content, dirty: false } : t,
        ),
      }));
      return true;
    } catch (err) {
      get().setStatus('error', `Save failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  },

  async saveAll() {
    for (const tab of get().tabs) {
      if (tab.dirty) await get().saveTab(tab.id);
    }
  },

  async createFileIn(parent: string, name: string) {
    const s = get();
    if (!s.workspaceRoot) return;
    const full = joinPath(parent, name);
    await getApi().createFile(s.workspaceRoot, full);
    await get().refreshDir(parent);
    await get().openFile(full);
  },

  async createFolderIn(parent: string, name: string) {
    const s = get();
    if (!s.workspaceRoot) return;
    await getApi().createFolder(s.workspaceRoot, joinPath(parent, name));
    await get().refreshDir(parent);
    set({ expandedPaths: [...get().expandedPaths, joinPath(parent, name)] });
  },

  async renameNode(oldPath: string, newName: string) {
    const s = get();
    if (!s.workspaceRoot) return;
    const newPath = joinPath(parentPath(oldPath), newName);
    // Unsaved edits would be orphaned by a rename — flush them first.
    await get().saveAll();
    await getApi().rename(s.workspaceRoot, oldPath, newPath);
    set((st) => ({
      tabs: st.tabs.map((t) => {
        if (t.path === oldPath || t.path.startsWith(oldPath + '/') || t.path.startsWith(oldPath + '\\')) {
          const moved = newPath + t.path.slice(oldPath.length);
          return { ...t, id: moved, path: moved, fileName: baseName(moved), language: languageForPath(moved) };
        }
        return t;
      }),
      activeTabId:
        st.activeTabId && (st.activeTabId === oldPath || st.activeTabId.startsWith(oldPath + '/'))
          ? newPath + st.activeTabId.slice(oldPath.length)
          : st.activeTabId,
    }));
    await get().refreshDir(parentPath(oldPath));
  },

  async deleteNode(targetPath: string) {
    const s = get();
    if (!s.workspaceRoot) return;
    await getApi().delete(s.workspaceRoot, targetPath);
    for (const tab of [...get().tabs]) {
      if (tab.path === targetPath || tab.path.startsWith(targetPath + '/') || tab.path.startsWith(targetPath + '\\')) {
        get().closeTab(tab.id);
      }
    }
    await get().refreshDir(parentPath(targetPath));
  },

  async buildActive() {
    const tab = activeTab(get());
    if (!tab) return;
    if (!isExecutableTarget(tab.path)) {
      get().setStatus('info', `${tab.fileName} is not a C/C++/Java/Python source file.`);
      return;
    }
    set({ building: true, bottomTab: 'output' });
    try {
      const task = await compileTab(get, set, tab);
      const summary =
        task.status === 'success'
          ? `✓ Build succeeded in ${task.durationMs} ms`
          : task.status === 'timeout'
            ? `⏱ Build timed out after ${task.durationMs} ms`
            : `✗ Build failed (exit ${task.exitCode ?? '?'}) in ${task.durationMs} ms — see Problems`;
      set((s) => ({ buildLog: pushConsole(s.buildLog, 'system', summary) }));
      if (task.status !== 'success') set({ bottomTab: 'problems' });
    } catch (err) {
      get().setStatus('error', err instanceof Error ? err.message : String(err));
    } finally {
      set({ building: false });
    }
  },

  async runActive() {
    const tab = activeTab(get());
    const s = get();
    if (!tab || !s.workspaceRoot) return;
    if (!isExecutableTarget(tab.path)) {
      get().setStatus('info', `${tab.fileName} is not runnable (expected .c, .cpp, .java or .py).`);
      return;
    }
    set({ running: true, bottomTab: 'console' });
    try {
      if (tab.language !== 'python') {
        const task = await compileTab(get, set, tab);
        if (task.status !== 'success') {
          set({ running: false, bottomTab: 'problems' });
          return;
        }
      } else if (tab.dirty) {
        await get().saveTab(tab.id);
      }
      const exec = await getApi().run({
        filePath: tab.path,
        workspaceRoot: s.workspaceRoot,
        stdin: '',
        timeoutMs: s.projectConfig?.runTimeoutMs ?? 5000,
      });
      set((st) => {
        let consoleLines = st.consoleLines;
        consoleLines = pushConsole(consoleLines, 'system', `▶ ${exec.command} ${exec.args.join(' ')}`);
        if (exec.stdout) consoleLines = pushConsole(consoleLines, 'stdout', exec.stdout);
        if (exec.stderr) consoleLines = pushConsole(consoleLines, 'stderr', exec.stderr);
        consoleLines = pushConsole(
          consoleLines,
          'system',
          exec.timedOut
            ? `⏱ Timed out after ${exec.durationMs} ms (killed)`
            : `Process exited — code ${exec.exitCode ?? 'null'} in ${exec.durationMs} ms`,
        );
        return {
          lastExecution: exec,
          consoleLines,
          diagnostics: exec.diagnostics.length
            ? replaceDiagnosticsForFile(st.diagnostics, tab.path, exec.diagnostics)
            : st.diagnostics,
          running: false,
        };
      });
      if (exec.diagnostics.length) set({ bottomTab: 'problems' });
    } catch (err) {
      get().setStatus('error', err instanceof Error ? err.message : String(err));
      set({ running: false });
    }
  },

  async startInteractive() {
    const tab = activeTab(get());
    const s = get();
    if (!tab || !s.workspaceRoot) return;
    if (tab.language !== 'python') {
      const task = await compileTab(get, set, tab).catch(() => null);
      if (!task || task.status !== 'success') {
        set({ bottomTab: 'problems' });
        return;
      }
    } else if (tab.dirty) {
      await get().saveTab(tab.id);
    }
    const runId = `ui-${Date.now()}`;
    set((st) => ({
      running: true,
      interactiveRunId: runId,
      bottomTab: 'console',
      consoleLines: pushConsole(st.consoleLines, 'system', `▶ Running ${tab.fileName} interactively — type stdin below, Stop to kill.`),
    }));
    try {
      await getApi().startRun({
        filePath: tab.path,
        workspaceRoot: get().workspaceRoot as string,
        runId,
        stdin: '',
        // Interactive sessions get a generous ceiling; one-shot runs keep the
        // project-config timeout. Stop button kills immediately either way.
        timeoutMs: Math.max(get().projectConfig?.runTimeoutMs ?? 5000, 120000),
      });
    } catch (err) {
      set({ running: false, interactiveRunId: null });
      get().setStatus('error', err instanceof Error ? err.message : String(err));
    }
  },

  async stopRun() {
    const id = get().interactiveRunId;
    if (id) await getApi().killProcess(id).catch(() => undefined);
    set((s) => ({
      running: false,
      interactiveRunId: null,
      consoleLines: pushConsole(s.consoleLines, 'system', '■ Stopped by user'),
    }));
  },

  async writeStdin(data: string) {
    const id = get().interactiveRunId;
    if (!id) return;
    set((s) => ({ consoleLines: pushConsole(s.consoleLines, 'stdin', data) }));
    await getApi().writeStdin(id, data + '\n').catch(() => undefined);
  },

  async runTests() {
    const tab = activeTab(get());
    const s = get();
    if (!tab || !s.workspaceRoot) return;
    if (!s.testCases.length) {
      get().setStatus('info', 'Add at least one test case in the Test Cases tab.');
      return;
    }
    set({ testing: true, bottomTab: 'tests' });
    try {
      const raw = await getApi().runTests({
        filePath: tab.path,
        workspaceRoot: s.workspaceRoot,
        testCases: s.testCases,
        flags: flagsFor(s, tab.language),
        timeoutMs: s.projectConfig?.runTimeoutMs ?? 5000,
      });
      // Recompute diffs renderer-side too, so every adapter returns full data.
      const results = raw.map((r) => ({ ...r, diff: diffLines(r.expectedStdout, r.actualStdout) }));
      const diags = results.flatMap((r) => r.diagnostics);
      const passed = results.filter((r) => r.status === 'passed').length;
      set((st) => ({
        testResults: results,
        selectedTestId: results[0]?.testCaseId ?? null,
        diagnostics: diags.length
          ? replaceDiagnosticsForFile(st.diagnostics, tab.path, diags)
          : st.diagnostics,
        consoleLines: pushConsole(
          st.consoleLines,
          'system',
          `Test Lens: ${passed}/${results.length} passed for ${tab.fileName} (compile+run ${results.reduce((a, r) => a + r.durationMs, 0)} ms total)`,
        ),
      }));
    } catch (err) {
      get().setStatus('error', err instanceof Error ? err.message : String(err));
    } finally {
      set({ testing: false });
    }
  },

  addTestCase() {
    const cases = [...get().testCases, makeTestCase({}, get().testCases.length)];
    set({ testCases: cases });
    scheduleConfigSave(get);
  },

  updateTestCase(id: string, patch: Partial<TestCase>) {
    set((s) => ({
      testCases: s.testCases.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
    scheduleConfigSave(get);
  },

  removeTestCase(id: string) {
    set((s) => ({ testCases: s.testCases.filter((t) => t.id !== id) }));
    scheduleConfigSave(get);
  },

  setSelectedTestId(id: string | null) {
    set({ selectedTestId: id });
  },

  async jumpToDiagnostic(d: Diagnostic) {
    const s = get();
    let targetPath: string | null = null;
    if (d.filePath && s.tabs.some((t) => t.path === d.filePath)) targetPath = d.filePath;
    if (!targetPath && d.fileName) {
      const open = s.tabs.find((t) => t.fileName === d.fileName);
      if (open) targetPath = open.path;
    }
    if (!targetPath && d.fileName) {
      const candidate = s.allFilePaths.find((f) => baseName(f) === d.fileName);
      if (candidate) {
        const tab = await get().openFile(candidate);
        if (tab) targetPath = tab.path;
      }
    }
    if (!targetPath && d.filePath && isExecutableTarget(d.filePath)) {
      const tab = await get().openFile(d.filePath);
      if (tab) targetPath = tab.path;
    }
    if (!targetPath) {
      get().setStatus('info', `Cannot open ${d.fileName ?? d.filePath ?? 'file'} for this diagnostic.`);
      return;
    }
    set({
      activeTabId: targetPath,
      pendingJump: { path: targetPath, line: d.line ?? 1, column: d.column ?? 1, nonce: Date.now() },
    });
  },

  clearDiagnosticsForFile(path: string) {
    set((s) => ({ diagnostics: s.diagnostics.filter((d) => !diagnosticMatchesFile(d, path)) }));
  },

  setCursor(line: number, column: number) {
    set({ cursor: { line, column } });
  },

  setBottomTab(tab: BottomTabId) {
    set({ bottomTab: tab });
  },
  setBottomHeight(h: number) {
    set({ bottomHeight: Math.min(560, Math.max(120, Math.round(h))) });
  },
  setSidebarWidth(w: number) {
    set({ sidebarWidth: Math.min(480, Math.max(180, Math.round(w))) });
  },
  setSettingsOpen(open: boolean) {
    set({ settingsOpen: open });
  },
  setQuickOpenOpen(open: boolean) {
    set({ quickOpenOpen: open });
  },

  updateSettings(patch: Partial<IdeSettings>) {
    set((s) => ({ settings: { ...s.settings, ...patch } }));
  },

  setCompilerFlags(language: LanguageId, flagsText: string) {
    const flags = flagsText.split(/\s+/).map((f) => f.trim()).filter(Boolean);
    set((s) =>
      s.projectConfig
        ? {
            projectConfig: {
              ...s.projectConfig,
              compilerFlags: { ...s.projectConfig.compilerFlags, [language]: flags },
            },
          }
        : {},
    );
    scheduleConfigSave(get);
  },

  updateProjectConfig(patch: Partial<ProjectConfig>) {
    set((s) => (s.projectConfig ? { projectConfig: { ...s.projectConfig, ...patch } } : {}));
    scheduleConfigSave(get);
  },

  setStatus(kind, text) {
    set({ statusMessage: { kind, text, ts: Date.now() } });
  },
  clearStatus() {
    set({ statusMessage: null });
  },
  clearConsole() {
    set({ consoleLines: [], buildLog: [] });
  },
}));

// Persist session-relevant slices (subscribed after creation so it also runs
// for the initial restore inside `init`).
useIdeStore.subscribe((s) => {
  persistSession({
    workspaceRoot: s.workspaceRoot,
    tabs: s.tabs,
    activeTabId: s.activeTabId,
    settings: s.settings,
    sidebarWidth: s.sidebarWidth,
    bottomHeight: s.bottomHeight,
    bottomTab: s.bottomTab,
  });
});
