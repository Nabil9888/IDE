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


export type DiagnosticSeverity = 'error' | 'warning' | 'info' | 'hint';

export type DiagnosticSource = 'gcc' | 'g++' | 'javac' | 'python' | 'aether';

export interface Diagnostic {
  id: string;
  filePath?: string;
  fileName?: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  severity: DiagnosticSeverity;
  message: string;
  source: DiagnosticSource;
  code?: string;
  raw: string;
}


export interface FileNode {
  name: string;
  path: string;
  kind: 'file' | 'folder';
  language?: LanguageId;
  children?: FileNode[];
  loaded?: boolean;
}

export interface EditorTab {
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
  activeLanguage?: LanguageId;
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

export interface RunStreamEvent {
  runId: string;
  type: 'stdout' | 'stderr' | 'exit' | 'error';
  data?: string;
  exitCode?: number | null;
  signal?: string | null;
  timedOut?: boolean;
  durationMs?: number;
}


export type DiffLineType = 'equal' | 'delete' | 'insert';

export interface DiffLine {
  type: DiffLineType;
  text: string;
  expectedLine?: number;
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


export interface ToolchainStatus {
  language: LanguageId;
  command: string;
  available: boolean;
  version?: string;
  note?: string;
}

export type ToolchainReport = Partial<Record<LanguageId, ToolchainStatus>>;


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
  runId?: string;
}

export interface TestRunRequest {
  filePath: string;
  workspaceRoot: string;
  testCases: TestCase[];
  flags?: string[];
  timeoutMs?: number;
}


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


export interface AetherApi {
  platform: 'electron' | 'web';
  selectFolder(): Promise<string | null>;
  defaultWorkspaceRoot?: string;
  readDir(dirPath: string): Promise<FileNode[]>;
  listFiles(root: string): Promise<string[]>;
  readFile(filePath: string): Promise<ReadFileResult>;
  writeFile(workspaceRoot: string, filePath: string, content: string): Promise<void>;
  createFile(workspaceRoot: string, filePath: string): Promise<void>;
  createFolder(workspaceRoot: string, dirPath: string): Promise<void>;
  rename(workspaceRoot: string, oldPath: string, newPath: string): Promise<void>;
  delete(workspaceRoot: string, targetPath: string): Promise<void>;
  loadConfig(workspaceRoot: string): Promise<ProjectConfig>;
  saveConfig(workspaceRoot: string, config: ProjectConfig): Promise<void>;
  detectToolchains(): Promise<ToolchainReport>;
  compile(req: CompileRequest): Promise<BuildTask>;
  run(req: RunRequest): Promise<ExecutionResult>;
  runTests(req: TestRunRequest): Promise<TestCaseResult[]>;
  startRun(req: StartRunRequest): Promise<{ runId: string }>;
  writeStdin(runId: string, data: string): Promise<void>;
  killProcess(runId: string): Promise<boolean>;
  onRunOutput(cb: (event: RunStreamEvent) => void): () => void;
}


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
