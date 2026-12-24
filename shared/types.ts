/**
 * AetherIDE — core shared contract.
 *
 * This module is the single source of truth shared by all three processes:
 *   Renderer (React/Monaco/Zustand)  <->  Preload bridge  <->  Main (Node)
 *
 * It contains ONLY types, constants and pure factories — no Node or DOM APIs —
 * so it can be imported safely from every process.
 */

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------

export type LanguageId = 'c' | 'cpp' | 'java' | 'python' | 'unknown';

export const SUPPORTED_LANGUAGES: LanguageId[] = ['c', 'cpp', 'java', 'python'];

export function languageForPath(filePath: string): LanguageId {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.c')) return 'c';
  if (/\.(cpp|cc|cxx|c\+\+|hpp|hh|hxx)$/.test(lower)) return 'cpp';
  if (lower.endsWith('.h')) return 'cpp';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.py')) return 'python';
  return 'unknown';
}

/** Monaco editor language identifiers. */
export function monacoLanguageFor(lang: LanguageId): string {
  switch (lang) {
    case 'c':
      return 'c';
    case 'cpp':
      return 'cpp';
    case 'java':
      return 'java';
    case 'python':
      return 'python';
    default:
      return 'plaintext';
  }
}

export function isExecutableTarget(filePath: string): boolean {
  return SUPPORTED_LANGUAGES.includes(languageForPath(filePath));
}

// ---------------------------------------------------------------------------
// Diagnostics (structured compiler / runtime errors)
// ---------------------------------------------------------------------------

export type DiagnosticSeverity = 'error' | 'warning' | 'info' | 'hint';

export type DiagnosticSource = 'gcc' | 'g++' | 'javac' | 'python' | 'aether';

export interface Diagnostic {
  /** Stable id: `${filePath}:${line}:${column}:${message}` hash-ish string. */
  id: string;
  /** Absolute path when known; may be just a file name from compiler output. */
  filePath?: string;
  fileName?: string;
  /** 1-based line, when known. */
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  severity: DiagnosticSeverity;
  message: string;
  source: DiagnosticSource;
  /** Compiler diagnostic code, e.g. javac gives none, gcc `-fdiagnostics-show-option` may. */
  code?: string;
  /** The exact raw output line this diagnostic was parsed from. */
  raw: string;
}

// ---------------------------------------------------------------------------
// Files & tabs
// ---------------------------------------------------------------------------

export interface FileNode {
  name: string;
  /** Absolute path (Electron) or POSIX-style virtual path (web adapter). */
  path: string;
  kind: 'file' | 'folder';
  language?: LanguageId;
  /** Present only after a lazy `readDir` of this folder. */
  children?: FileNode[];
  loaded?: boolean;
}

export interface EditorTab {
  /** Unique id == file path. */
  id: string;
  path: string;
  fileName: string;
  language: LanguageId;
  content: string;
  savedContent: string;
  dirty: boolean;
}

export interface ReadFileResult {
  content: string;
  size: number;
}

// ---------------------------------------------------------------------------
// Project configuration (.aetherconfig.json)
// ---------------------------------------------------------------------------

export interface TestCase {
  id: string;
  name: string;
  stdin: string;
  expectedStdout: string;
  expectedExitCode?: number;
}

export interface ProjectConfig {
  version: 1;
  name: string;
  /** Currently selected language profile for "Run active file" helpers. */
  activeLanguage?: LanguageId;
  /** Extra flags per language, e.g. ["-std=c++17", "-O2"]. */
  compilerFlags: Partial<Record<LanguageId, string[]>>;
  entryFile?: string;
  defaultTestCases: TestCase[];
  runTimeoutMs: number;
  buildTimeoutMs: number;
}

export const PROJECT_CONFIG_FILE = '.aetherconfig.json';

export function makeTestCase(partial: Partial<TestCase> = {}, index = 0): TestCase {
  return {
    id: `tc-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 7)}`,
    name: partial.name ?? `Test ${index + 1}`,
    stdin: partial.stdin ?? '',
    expectedStdout: partial.expectedStdout ?? '',
    expectedExitCode: partial.expectedExitCode ?? 0,
  };
}

export function defaultProjectConfig(name: string): ProjectConfig {
  return {
    version: 1,
    name,
    compilerFlags: {
      c: ['-std=c11', '-Wall', '-Wextra'],
      cpp: ['-std=c++17', '-Wall', '-Wextra'],
      java: [],
      python: [],
    },
    defaultTestCases: [
      makeTestCase({ name: 'Sample', stdin: '', expectedStdout: '' }, 0),
    ],
    runTimeoutMs: 5000,
    buildTimeoutMs: 30000,
  };
}

export function normalizeProjectConfig(raw: unknown, folderName: string): ProjectConfig {
  const fallback = defaultProjectConfig(folderName);
  if (!raw || typeof raw !== 'object') return fallback;
  const r = raw as Partial<ProjectConfig>;
  return {
    version: 1,
    name: typeof r.name === 'string' && r.name ? r.name : folderName,
    activeLanguage: r.activeLanguage,
    compilerFlags: { ...fallback.compilerFlags, ...(r.compilerFlags ?? {}) },
    entryFile: r.entryFile,
    defaultTestCases: Array.isArray(r.defaultTestCases) && r.defaultTestCases.length
      ? r.defaultTestCases.map((t, i) => makeTestCase(t, i))
      : fallback.defaultTestCases,
    runTimeoutMs: typeof r.runTimeoutMs === 'number' ? r.runTimeoutMs : fallback.runTimeoutMs,
    buildTimeoutMs:
      typeof r.buildTimeoutMs === 'number' ? r.buildTimeoutMs : fallback.buildTimeoutMs,
  };
}

// ---------------------------------------------------------------------------
// Build & execution
// ---------------------------------------------------------------------------

export type TaskStatus = 'running' | 'success' | 'failed' | 'timeout' | 'cancelled';

export interface BuildTask {
  id: string;
  language: LanguageId;
  command: string;
  args: string[];
  cwd: string;
  filePath: string;
  status: TaskStatus;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  diagnostics: Diagnostic[];
  durationMs: number;
  startedAt: number;
  finishedAt?: number;
  /** Compiled artefact path (native binary / class dir), when applicable. */
  outputPath?: string;
}

export interface ExecutionResult {
  id: string;
  language: LanguageId;
  command: string;
  args: string[];
  cwd: string;
  filePath: string;
  stdin?: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal?: string | null;
  timedOut: boolean;
  cancelled: boolean;
  durationMs: number;
  startedAt: number;
  finishedAt?: number;
  diagnostics: Diagnostic[];
}

/** Streaming event for interactive runs (Main -> Renderer). */
export interface RunStreamEvent {
  runId: string;
  type: 'stdout' | 'stderr' | 'exit' | 'error';
  data?: string;
  exitCode?: number | null;
  signal?: string | null;
  timedOut?: boolean;
  durationMs?: number;
}

// ---------------------------------------------------------------------------
// Test-case diff (the Live Execution differentiator)
// ---------------------------------------------------------------------------

export type DiffLineType = 'equal' | 'delete' | 'insert';

export interface DiffLine {
  type: DiffLineType;
  text: string;
  /** 1-based line number in the expected output (delete/equal only). */
  expectedLine?: number;
  /** 1-based line number in the actual output (insert/equal only). */
  actualLine?: number;
}

export type TestCaseStatus = 'passed' | 'failed' | 'error' | 'timeout';

export interface TestCaseResult {
  testCaseId: string;
  name: string;
  status: TestCaseStatus;
  expectedStdout: string;
  actualStdout: string;
  expectedExitCode: number;
  actualExitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  diagnostics: Diagnostic[];
  diff: DiffLine[];
}

// ---------------------------------------------------------------------------
// Toolchain detection
// ---------------------------------------------------------------------------

export interface ToolchainStatus {
  language: LanguageId;
  /** Binary we probed, e.g. "gcc". */
  command: string;
  available: boolean;
  version?: string;
  /** Human-readable explanation when unavailable (or in web preview mode). */
  note?: string;
}

export type ToolchainReport = Partial<Record<LanguageId, ToolchainStatus>>;

// ---------------------------------------------------------------------------
// Requests crossing the IPC boundary
// ---------------------------------------------------------------------------

export interface CompileRequest {
  filePath: string;
  workspaceRoot: string;
  flags?: string[];
  timeoutMs?: number;
}

export interface RunRequest {
  filePath: string;
  workspaceRoot: string;
  stdin?: string;
  args?: string[];
  timeoutMs?: number;
}

export interface StartRunRequest extends RunRequest {
  /** Optional run id chosen by the caller; generated by Main when omitted. */
  runId?: string;
}

export interface TestRunRequest {
  filePath: string;
  workspaceRoot: string;
  testCases: TestCase[];
  flags?: string[];
  timeoutMs?: number;
}

// ---------------------------------------------------------------------------
// Settings (renderer-side, persisted in localStorage)
// ---------------------------------------------------------------------------

export type IdeTheme = 'dark' | 'light' | 'contrast';

export interface IdeSettings {
  theme: IdeTheme;
  fontSize: number;
  tabSize: number;
  autoSave: boolean;
  autoSaveDelayMs: number;
  wordWrap: boolean;
  minimap: boolean;
  fontFamily: string;
}

export const DEFAULT_SETTINGS: IdeSettings = {
  theme: 'dark',
  fontSize: 14,
  tabSize: 4,
  autoSave: false,
  autoSaveDelayMs: 800,
  wordWrap: false,
  minimap: true,
  fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
};

// ---------------------------------------------------------------------------
// The bridge surface (implemented by preload in Electron, by an in-memory
// adapter in the browser preview). This is the ONLY API the renderer uses.
// ---------------------------------------------------------------------------

export interface AetherApi {
  platform: 'electron' | 'web';
  /** Open a folder dialog (Electron) or activate the demo workspace (web). */
  selectFolder(): Promise<string | null>;
  /** Workspace root used by the browser adapter. */
  defaultWorkspaceRoot?: string;
  readDir(dirPath: string): Promise<FileNode[]>;
  /** Flat recursive listing for the Quick-Open switcher. Ignores heavy dirs. */
  listFiles(root: string): Promise<string[]>;
  readFile(filePath: string): Promise<ReadFileResult>;
  /** Workspace root lets Main enforce its path-traversal guard on writes. */
  writeFile(workspaceRoot: string, filePath: string, content: string): Promise<void>;
  createFile(workspaceRoot: string, filePath: string): Promise<void>;
  createFolder(workspaceRoot: string, dirPath: string): Promise<void>;
  rename(workspaceRoot: string, oldPath: string, newPath: string): Promise<void>;
  delete(workspaceRoot: string, targetPath: string): Promise<void>;
  loadConfig(workspaceRoot: string): Promise<ProjectConfig>;
  saveConfig(workspaceRoot: string, config: ProjectConfig): Promise<void>;
  detectToolchains(): Promise<ToolchainReport>;
  compile(req: CompileRequest): Promise<BuildTask>;
  /** One-shot run: compile dependencies handled by caller for check-then-run. */
  run(req: RunRequest): Promise<ExecutionResult>;
  /** Compile once, then run every test case sequentially. */
  runTests(req: TestRunRequest): Promise<TestCaseResult[]>;
  /** Interactive run with streaming stdout/stderr + live stdin. */
  startRun(req: StartRunRequest): Promise<{ runId: string }>;
  writeStdin(runId: string, data: string): Promise<void>;
  killProcess(runId: string): Promise<boolean>;
  onRunOutput(cb: (event: RunStreamEvent) => void): () => void;
}

// ---------------------------------------------------------------------------
// Extensibility hooks (Phase 4) — typed seams, intentionally behaviour-free.
// LSP diagnostics and DAP debugging plug in behind these interfaces without
// touching the store, editor or process runner.
// ---------------------------------------------------------------------------

export interface LspServerHandle {
  language: LanguageId;
  rootUri: string;
  requestDiagnostics(filePath: string): Promise<Diagnostic[]>;
  shutdown(): Promise<void>;
}

export interface DapBreakpoint {
  filePath: string;
  line: number;
  condition?: string;
  verified?: boolean;
}

export interface DebugSession {
  id: string;
  language: LanguageId;
  start(): Promise<void>;
  setBreakpoints(breakpoints: DapBreakpoint[]): Promise<void>;
  continue_(): Promise<void>;
  pause(): Promise<void>;
  next(): Promise<void>;
  stop(): Promise<void>;
}
