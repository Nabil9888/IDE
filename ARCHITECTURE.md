# AetherIDE — System Architecture

> **Name:** AetherIDE (chosen). Alternatives considered: **LumenIDE** (light-first branding) and
> **NorthStar IDE** (navigation/guidance branding). Aether was kept for its connotation of a fast,
> invisible medium — the toolchain should feel like it isn't there until it helps.
>
> **Stack:** Electron + React 18 + TypeScript + Vite + Tailwind CSS (renderer) · Monaco Editor ·
> Zustand · Node `child_process` in the main process behind a `contextBridge` preload.

This document is ordered as specified: (1) architecture diagram, (2) repository structure,
(3) core TypeScript interfaces, (4) phased roadmap, (5) where the working Phase 1 + Error Parser +
Error Lens code lives. The runnable implementation is in this repository — see `README.md` to run it.

---

## 1. System Architecture Diagram

Strict three-process separation. The renderer can do *nothing* except render and call the typed
`window.aether` bridge; all file-system and process power lives in the main process.

```
┌─────────────────────────────────────────────────────────────────────────────────────┐
│ RENDERER PROCESS  (Chromium — no Node, no fs, no IPC primitives)                      │
│                                                                                       │
│  React 18 UI                     Monaco Editor                Zustand store           │
│  ┌──────────────────┐            ┌──────────────────┐        ┌──────────────────────┐ │
│  │ TitleBar         │            │ EditorPane       │        │ useIdeStore          │ │
│  │ FileExplorer     │◄──────────►│ squiggly markers │◄──────►│ tabs · diagnostics   │ │
│  │ TabBar           │  subscribe │ gutter glyphs    │        │ test cases/results   │ │
│  │ BottomPanel      │            │ jump-to-line     │        │ settings · layout    │ │
│  │  ├ Problems      │            └──────────────────┘        │ build/run state      │ │
│  │  ├ Build Output  │                                        └──────────┬───────────┘ │
│  │  ├ Console       │                                                   │             │
│  │  └ TestLens      │◄── Expected vs Actual diff (LCS)                  │             │
│  │ QuickOpen Ctrl+P │                                                   │             │
│  └────────┬─────────┘                                                   │             │
└───────────│─────────────────────────────────────────────────────────────│─────────────┘
            │  window.aether  (typed AetherApi — the ONLY surface)        │
            │  invoke(Request) ───────────────────────►  onRunOutput ◄── │ stream events
┌───────────▼─────────────────────────────────────────────────────────────▼─────────────┐
│ PRELOAD BRIDGE  (sandboxed preload.js — contextBridge.exposeInMainWorld)              │
│  ipcRenderer.invoke(channel, args)  ·  ipcRenderer.on('run:stream') → unsubscribe fn  │
└───────────┬───────────────────────────────────────────────────────────────────────────┘
            │  ipcMain.handle(channel)        (contextIsolation: true,
            │                                 nodeIntegration: false, sandbox: true)
┌───────────▼───────────────────────────────────────────────────────────────────────────┐
│ MAIN PROCESS  (Node — all I/O here, UI thread never blocked)                          │
│                                                                                       │
│  electron/main.ts  ── window lifecycle + handler registration                         │
│        │                                                                                │
│        ├─► fileSystem.ts   readDirLazy · listFilesRecursive · read/write (atomic)     │
│        │                 create/rename/delete · .aetherconfig.json load/save           │
│        │                 guards: 2 MB max, binary sniffing, stays-in-workspace         │
│        │                                                                                │
│        ├─► toolchain.ts    probe PATH: gcc --version · g++ · javac -version · python   │
│        │                                                                                │
│        ├─► processRunner.ts  async spawn, UTF-8 streaming, stdin piping               │
│        │     compileFile   gcc/g++ (-g -O2 -o .aether/build/<stem>)                   │
│        │                 javac -d .aether/build · python -m py_compile                 │
│        │     runFile       binary / java -cp … Main / python file.py                   │
│        │     runAgainstTestCases  compile ONCE → run each case → fill diff             │
│        │     interactive   registry runId→child, live stdin, stream events             │
│        │     timeout       SIGTERM → SIGKILL (process-group / taskkill /T)             │
│        │                                                                                │
│        └─► errorParser.ts  (shared/errorParser.ts — pure, unit-tested)                │
│              gcc/g++  main.cpp:14:5: error: …   javac  Main.java:10: error: …          │
│              python   File "app.py", line 7 … ZeroDivisionError: …                     │
│              ──► structured Diagnostic[] ──► Problems panel + Monaco markers           │
└───────────┬───────────────────────────────────────────────────────────────────────────┘
            │  child_process.spawn (shell: false, streaming stdout/stderr)
┌───────────▼───────────────────────────────────────────────────────────────────────────┐
│ OS TOOLCHAINS  (on the user's PATH — detected at startup, warned about if missing)   │
│   gcc / g++  →  .aether/build/<stem>[.exe]      javac → .aether/build/*.class          │
│   java -cp .aether/build <Class>                python3/python <file>.py               │
└─────────────────────────────────────────────────────────────────────────────────────┘

shared/  (types.ts · errorParser.ts · diff.ts) — pure modules imported by ALL THREE
processes, so the contract, the parser and the diff can never drift apart.
Browser preview (no Electron): src/services/bridge.ts swaps window.aether for a persistent browser adapter (webAdapter.ts + pythonRunner.ts for real CPython via Pyodide) implementing the same AetherApi.
```

**Data flow, one Build press:** store saves the dirty tab (compilers read from disk) →
`api.compile(req)` → preload `invoke` → main `compileFile` spawns gcc asynchronously →
stdout/stderr collected → `parseDiagnostics` structures → `BuildTask.diagnostics` returns →
store replaces that file's diagnostics → Problems panel + Monaco squiggles/gutter dots update.

**Data flow, Test Lens:** store `runTests()` → main compiles once, then per case spawns the
program with the case's stdin, times it, compares (trailing-whitespace-insensitive) → fills
`TestCaseResult.diff` with the shared LCS diff → renderer draws Expected-vs-Actual columns.

## 2. Repository Directory Structure

```
IDE/
├── ARCHITECTURE.md            ← this document (diagram, interfaces, roadmap)
├── README.md                  ← run instructions, shortcuts, troubleshooting
├── package.json               ← scripts: dev, dev:electron, build, test, smoke, dist
├── electron-builder.yml       ← packaging: Windows NSIS · macOS DMG · Linux AppImage
├── vite.config.ts  tsconfig.json  tsconfig.electron.json  tailwind.config.js  postcss.config.js
├── index.html
│
├── shared/                    ← pure contract layer (all three processes)
│   ├── types.ts               ← ProjectConfig, EditorTab, FileNode, Diagnostic, BuildTask,
│   │                            ExecutionResult, TestCaseResult, AetherApi, LSP/DAP seams
│   ├── errorParser.ts         ← regex parser engine: gcc/g++ · javac · Python tracebacks
│   └── diff.ts                ← LCS line diff for the Error Lens (Expected vs Actual)
│
├── electron/                  ← MAIN + PRELOAD (compiled to dist-electron/)
│   ├── main.ts                ← BrowserWindow (secure prefs) + ipcMain handlers
│   ├── preload.ts             ← contextBridge: exposes typed window.aether only
│   ├── ipcChannels.ts         ← channel-name constants shared by main/preload
│   ├── fileSystem.ts          ← lazy tree, CRUD, atomic writes, config, size/binary guards
│   ├── processRunner.ts       ← async compile/run/test-cases/interactive + timeout kill
│   ├── toolchain.ts           ← PATH probing for gcc/g++/javac/python (+ install hints)
│   └── errorParser.ts         ← re-export of shared/errorParser.ts
│
├── src/                       ← RENDERER (React + Zustand + Monaco)
│   ├── main.tsx               ← Monaco workers bundled locally (works offline + file://)
│   ├── App.tsx                ← layout shell, global shortcuts, resize drag handles, toasts
│   ├── index.css              ← Tailwind + Error-Lens gutter glyph styles
│   ├── store/useIdeStore.ts   ← Zustand: tabs, diagnostics, build/run, tests, settings, session
│   ├── services/
│   │   ├── bridge.ts          ← getApi(): Electron preload OR browser adapter
│   │   ├── webAdapter.ts      ← persistent browser-workspace AetherApi (localStorage)
│   │   ├── pythonRunner.ts    ← real CPython in-browser via Pyodide (WASM)
│   │   └── browserRunner.ts   ← in-browser C/C++/Java literal-output runner
│   ├── utils/  (theme.ts · diff.ts)
│   └── components/
│       ├── TitleBar.tsx       ← open/save/build/run/Test Lens/theme/settings + missing-tool warns
│       ├── FileExplorer.tsx   ← lazy tree, inline create/rename, delete confirm
│       ├── TabBar.tsx         ← tabs, dirty `*`, close confirm, Run Tests button
│       ├── EditorPane.tsx     ← Monaco: markers, gutter glyphs, jump-to-line, editor shortcuts
│       ├── BottomPanel.tsx    ← Problems · Build Output · Interactive Console (+ stdin row)
│       ├── TestLens.tsx       ← editable cases + results + Expected-vs-Actual diff columns
│       ├── QuickOpen.tsx      ← Ctrl+P fuzzy file switcher
│       ├── SettingsPanel.tsx  ← themes, font/tab/wrap/minimap/auto-save, flags, timeouts
│       └── StatusBar.tsx      ← diagnostics counts, toolchain chips, cursor, encoding
│
├── example-project/              ← open THIS folder in the desktop app:
│   ├── main.cpp  hello.c  app.py  Main.java  broken.cpp (intentional error)
│   └── .aetherconfig.json     ← flags + the default "Hello output" test case
│
├── tests/                     ← Vitest: errorParser.test.ts · browserRunner.test.ts
└── scripts/smoke.mjs          ← real-compiler integration check (no Electron needed)
```

Generated (git-ignored): `dist/` renderer bundle, `dist-electron/` main bundle, and inside any
opened workspace `.aether/build/` for compiled artefacts.

## 3. Core TypeScript Interfaces

Canonical definitions live in **`shared/types.ts`** (imported by renderer, preload and main).
The contract-critical shapes:

```ts
export type LanguageId = 'c' | 'cpp' | 'java' | 'python' | 'unknown';

export interface Diagnostic {            // output of the regex Error Parser Engine
  id: string;
  filePath?: string; fileName?: string;
  line?: number; column?: number; endLine?: number; endColumn?: number;   // 1-based
  severity: 'error' | 'warning' | 'info' | 'hint';
  message: string;
  source: 'gcc' | 'g++' | 'javac' | 'python' | 'aether';
  code?: string;                          // e.g. -Wunused-variable
  raw: string;                            // exact compiler line it came from
}

export interface FileNode {              // lazy explorer tree
  name: string; path: string;
  kind: 'file' | 'folder';
  language?: LanguageId;
  children?: FileNode[];                  // present only after lazy readDir
  loaded?: boolean;
}

export interface EditorTab {
  id: string;                             // == path
  path: string; fileName: string; language: LanguageId;
  content: string; savedContent: string; dirty: boolean;
}

export interface TestCase {
  id: string; name: string;
  stdin: string; expectedStdout: string; expectedExitCode?: number;
}

export interface ProjectConfig {         // .aetherconfig.json
  version: 1; name: string;
  activeLanguage?: LanguageId;
  compilerFlags: Partial<Record<LanguageId, string[]>>;
  entryFile?: string;
  defaultTestCases: TestCase[];
  runTimeoutMs: number; buildTimeoutMs: number;
}

export interface BuildTask {
  id: string; language: LanguageId;
  command: string; args: string[]; cwd: string; filePath: string;
  status: 'running' | 'success' | 'failed' | 'timeout' | 'cancelled';
  exitCode: number | null; stdout: string; stderr: string;
  diagnostics: Diagnostic[]; durationMs: number;
  startedAt: number; finishedAt?: number; outputPath?: string;
}

export interface ExecutionResult {
  id: string; language: LanguageId;
  command: string; args: string[]; cwd: string; filePath: string;
  stdin?: string; stdout: string; stderr: string;
  exitCode: number | null; signal?: string | null;
  timedOut: boolean; cancelled: boolean;
  durationMs: number; startedAt: number; finishedAt?: number;
  diagnostics: Diagnostic[];
}

export interface DiffLine {
  type: 'equal' | 'delete' | 'insert'; text: string;
  expectedLine?: number; actualLine?: number;
}

export interface TestCaseResult {        // the Error Lens payload
  testCaseId: string; name: string;
  status: 'passed' | 'failed' | 'error' | 'timeout';
  expectedStdout: string; actualStdout: string;
  expectedExitCode: number; actualExitCode: number | null;
  durationMs: number; stdout: string; stderr: string;
  diagnostics: Diagnostic[]; diff: DiffLine[];
}

/** The entire renderer↔main contract. Electron implements it over IPC; the
 *  browser preview implements it in memory. Nothing else crosses processes. */
export interface AetherApi {
  platform: 'electron' | 'web';
  selectFolder(): Promise<string | null>;
  readDir(dirPath: string): Promise<FileNode[]>;
  listFiles(root: string): Promise<string[]>;
  readFile(filePath: string): Promise<{ content: string; size: number }>;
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
```

Phase-4 seams are already typed in the same file — `LspServerHandle`
(`requestDiagnostics(filePath)`) and `DebugSession` / `DapBreakpoint`
(`setBreakpoints`, `continue_`, `pause`, `next`, `stop`) — so LSP/DAP plug in
behind the store/editor without touching the process runner.

## 4. Phased Implementation Roadmap

### Phase 1 — MVP ✅ implemented in this codebase
- [x] Electron + React + Monaco shell (`electron/main.ts`, `src/main.tsx`, workers bundled locally)
- [x] Open folder / open file / save (atomic writes), multi-tab bar with dirty `*`
- [x] Compile & run C/C++/Java/Python via async `spawn` in the main process
- [x] Basic console (one-shot collected output + streaming interactive mode)

### Phase 2 — Developer Experience ✅ implemented
- [x] Lazy file explorer with create/rename/delete, `.aetherconfig.json` (flags, timeouts, test cases)
- [x] Ctrl+P fuzzy Quick-Open; Ctrl+S / Ctrl+W / Ctrl+Shift+B / Ctrl+Enter / Ctrl+Shift+T shortcuts
- [x] Themes (Dark / Light / High Contrast), font size, tab size, word wrap, minimap, auto-save
- [x] Session persistence (last folder, open tabs, panel sizes) in localStorage
- [x] **Clickable error parser**: gcc/g++/javac/Python → `Diagnostic[]` → Problems panel (click = jump-to-line)
      and Monaco squigglies + gutter glyphs with hover explanations
- [x] Toolchain detection at startup (`gcc`/`g++`/`javac`/`python` on PATH) with install hints
- [x] Binary-file and >2 MB file guards; workspace path-traversal guard on mutations

### Phase 3 — Unique feature: Live Execution & Error Lens ✅ implemented
- [x] "Test Lens" split view in the bottom panel: editable stdin / expected-stdout / expected-exit cases,
      persisted into `.aetherconfig.json`
- [x] One click compiles **once**, then runs every case sequentially; shows **execution time (ms)**,
      **exit code (actual vs expected)** and pass/fail/error/timeout status per case
- [x] Side-by-side **Expected vs Actual** diff (shared LCS line diff, trailing-whitespace-insensitive)
- [x] Compile/runtime error lines highlight in the Monaco gutter with hover text; Problems entries and
      per-test diagnostics are clickable and jump the editor to the exact line

### Phase 4 — Pro features ◐ seams + packaging in place, runtime next
- [x] `electron-builder` packaging config (Windows NSIS, macOS DMG, Linux AppImage) — `npm run dist`
- [x] Typed LSP/DAP interfaces (`LspServerHandle`, `DebugSession`, `DapBreakpoint` in `shared/types.ts`)
- [ ] LSP runtime: spawn `clangd` / `jdtls` / `pyright` in main, forward diagnostics into the same
      `Diagnostic[]` pipeline (zero renderer changes — that's the point of the seam)
- [ ] DAP runtime: `gdb`/`lldb`/`java-debug`/`debugpy` adapters, breakpoint gutter toggles in Monaco,
      stepping via `DebugSession`
- [ ] Split-editor layouts, integrated Git panel, settings sync

## 5. Working starter code — where it lives

Phase 1 + Error Parser + Error Lens hook are complete, runnable code in this repo (no placeholders):

| Concern | File(s) | Notes |
|---|---|---|
| Secure IPC + window | `electron/main.ts`, `electron/preload.ts`, `electron/ipcChannels.ts` | `contextIsolation`, `nodeIntegration:false`, `sandbox:true`; external links go to the OS browser |
| File system | `electron/fileSystem.ts` | async I/O, atomic writes, lazy dirs, guards (size/binary/traversal) |
| Compile/run engine | `electron/processRunner.ts` | spawn w/ UTF-8 streaming, stdin piping, test-case runner, interactive registry, timeout→SIGTERM→SIGKILL process-group kill |
| Toolchain probe | `electron/toolchain.ts` | `--version` probes incl. `python3`↔`python` fallback |
| **Error Parser** | `shared/errorParser.ts` (+ `electron/errorParser.ts` re-export) | pure + unit-tested; gcc/g++ (incl. column-less + linker), javac (+caret lines), Python tracebacks (deepest user frame, SyntaxError) |
| **Error Lens diff** | `shared/diff.ts` | LCS line diff shared by main (fills `TestCaseResult.diff`) and renderer |
| Zustand store | `src/store/useIdeStore.ts` | tabs/dirty/autosave, diagnostics merge-per-file, build→run orchestration, interactive stream subscription, session persistence, config save debounce |
| Monaco editor | `src/components/EditorPane.tsx` | custom dark/contrast themes, markers + glyph decorations, `revealLineInCenter` jumps, Ctrl+S / Ctrl+Shift+B / Ctrl+Enter commands, ligatures, UTF-8 |
| Bottom panel | `src/components/BottomPanel.tsx`, `src/components/TestLens.tsx` | Problems / Build Output / Console(+live stdin) / Test Cases with diff columns |
| Browser workspace | `src/services/bridge.ts`, `webAdapter.ts`, `pythonRunner.ts`, `browserRunner.ts` | same `AetherApi` over localStorage; real CPython via Pyodide; C/C++/Java literal-output runner in-browser (native toolchains in desktop) |

### Verification performed on this codebase
- `npm run typecheck` — renderer + electron both clean under `strict`.
- `npm test` — 18 Vitest tests: parser formats (gcc/javac/Python, dedupe, linker), diff semantics,
  and browser-runner parity with the starter project.
- `npm run build` — full production build (renderer `dist/` + `dist-electron/`).
- `npm run smoke` — real-compiler integration: g++ build/run, Test-Lens pass+fail with diff,
  gcc error → `broken.cpp:5` diagnostic, Python traceback → `app.py:2` diagnostic, stdin piping.
  (Run it after `npm run build:electron`; needs `gcc`/`g++`/`python3` on PATH.)

### Non-functional notes
- **Never blocks the UI:** every fs/process operation is async in main; renderer work is
  store updates and Monaco marker sets only.
- **Unicode-safe end to end:** files read/written as UTF-8, child streams `setEncoding('utf8')`,
  `javac -encoding UTF-8`; Bengali and other non-ASCII text round-trips through editor, compilers and console.
- **Timeouts leave no orphans:** POSIX children spawn in their own process group and are killed
  as a group (SIGTERM, then SIGKILL after 600 ms); Windows uses `taskkill /T /F`.
- **Missing toolchains degrade loudly, not mysteriously:** probed at startup, shown as chips in
  the status bar, warnings in the title bar, and install hints in Settings → Toolchain.
