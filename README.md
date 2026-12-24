# AetherIDE

A lightweight, high-performance desktop IDE for **C, C++, Java and Python**, built from scratch on
**Electron + React 18 + TypeScript + Vite + Monaco + Zustand**, with one genuinely novel workflow:

> ### ⚡ Live Execution & Error Lens
> One click compiles the active file **once**, runs it against your saved stdin/stdout test cases,
> and shows — right beside your code — **execution time (ms)**, **exit codes**, and a side-by-side
> **Expected vs Actual diff**. Compiler/runtime errors are parsed into structured diagnostics that
> appear as red squigglies + gutter dots in Monaco, in a clickable Problems panel, and can jump
> the editor straight to the offending line.

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for the system diagram, repository layout, core
TypeScript interfaces, and the phased roadmap (Phases 1–3 are implemented in this repo; Phase 4
LSP/DAP seams are typed and packaging is configured).

Alternative names considered for the project: *LumenIDE*, *NorthStar IDE* — **AetherIDE** was chosen.

---

## Quick start

### Desktop app (the real IDE — runs your real compilers)

Prerequisites: [Node.js 20+](https://nodejs.org), and at least one toolchain on your `PATH`:

| Language | Tool | Windows | macOS | Linux |
|---|---|---|---|---|
| C | `gcc` | MinGW-w64 / MSYS2 | Xcode Command Line Tools | `sudo apt install build-essential` |
| C++ | `g++` | (same MinGW/MSYS2 install) | (same) | (same) |
| Java | `javac` (JDK 17+) | Temurin/Oracle JDK installer | `brew install --cask temurin` | `sudo apt install default-jdk` |
| Python | `python`/`python3` (3.10+) | python.org installer (**tick “Add to PATH”**) | python.org / `brew install python` | `python3` (usually preinstalled) |

```bash
npm install
npm run dev:electron   # Vite (renderer) + Electron window, with hot reload
```

Then click **Open Folder** and open the bundled **`example-project/`** folder in this repo.
`main.cpp` opens automatically. Try:

1. **Test Lens** (title bar) → the “Hello output” case passes with a green diff in ~ms.
2. Open **`broken.cpp`** → **Build** (`Ctrl+Shift+B`) → the missing `;` lands in **Problems**,
   a squiggle + red gutter dot appears in the editor, and clicking the problem jumps to the line.
3. Open **`app.py`**, break it (`print(1/0)`), **Run** → the traceback is parsed to the exact line.

Production build & packaging:

```bash
npm run build          # renderer dist/ + main dist-electron/
npm run start:electron # run the production build
npm run dist           # electron-builder: Windows NSIS · macOS DMG · Linux AppImage → release/
```

### Single-file Windows exe (one file)

`release/AetherIDE.exe` (~13 MB) is the whole app in one file — double-click it on Windows 10/11
(x64). The first run needs internet once: it downloads the official Electron runtime (~110 MB)
into `%LOCALAPPDATA%\Programs\AetherIDE` and launches. After that it starts instantly, and
**updating = replacing the one .exe file**. The exe is unsigned, so SmartScreen may warn —
choose *More info → Run anyway*. Rebuild it with:

```bash
bash scripts/build-single-exe.sh   # → release/AetherIDE.exe
```

(The script cross-compiles the launcher in `scripts/windows-launcher.c` with Zig and appends the
packaged app; `npm run dist` above remains the standard electron-builder installer path.)

### Web preview (no install of compilers needed)

```bash
npm run dev            # http://localhost:5173
```

The same renderer runs in the browser against a persistent workspace (files saved to
`localStorage`). **Python executes on a real CPython in the tab** (Pyodide/WASM — downloads
once, then cached). A browser cannot spawn native compilers, so C/C++/Java use a built-in
literal-output runner there, while the desktop app drives the real `gcc`/`g++`/`javac`.
This is also how the app can be hosted anywhere static (`npm run build` → deploy `dist/`).

---

## Features

- **Editor** — Monaco with syntax highlighting, folding, bracket matching, full auto-indent,
  font ligatures, minimap, word wrap; full UTF-8/Unicode in editor *and* console.
- **Tabs** — multi-tab with dirty `*` indicator, close-with-confirmation, relative paths on hover.
- **Explorer** — lazy-loaded tree (heavy folders like `node_modules`/`.git` excluded), inline
  create file/folder, rename (double-click or ✎), delete with confirmation.
- **Quick Open** — `Ctrl+P` fuzzy file switcher over the whole workspace.
- **Build pipeline** — async `spawn` (never blocks the UI), streamed UTF-8 output, stdin piping,
  platform-correct artefacts (`.exe` + `\` paths on Windows, POSIX binaries elsewhere,
  `java -cp .aether/build <Class>`).
- **Error Parser Engine** — regexes turn `main.cpp:14:5: error: …`, `Main.java:10: error: …`,
  linker “undefined reference”, and Python `File "app.py", line 7` tracebacks (deepest user frame;
  `SyntaxError` included) into structured diagnostics driving Problems + Monaco markers.
- **Interactive Console** — run with a live stdin line you can type into mid-execution; **Stop**
  kills the process tree. One-shot **Run** collects output with timing + exit code.
- **Timeout guard** — runaway programs are SIGTERM→SIGKILLed as a whole process group
  (`taskkill /T` on Windows): no orphaned infinite loops.
- **Test Lens** — per-case name/stdin/expected-stdout/expected-exit, persisted to
  `.aetherconfig.json`; per-case time, exit codes, status, and Expected-vs-Actual diff columns.
- **Settings** — Dark / Light / High-Contrast themes, font size, tab size, auto-save,
  minimap/wrap toggles, per-language compiler flags, run/build timeouts, toolchain report.
- **Session persistence** — last folder, open tabs, sidebar/panel sizes survive restarts.
- **Safety** — `contextIsolation: true`, `nodeIntegration: false`, sandboxed preload exposing only
  a typed API; binary files and files > 2 MB are refused with an explanation; mutations cannot
  escape the workspace root; external links open in the OS browser.
- **Toolchain detection** — `gcc`/`g++`/`javac`/`python` probed at startup; missing tools show an
  amber warning + status-bar chips with install hints (instead of a cryptic first-build failure).

### Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+P` | Quick Open files |
| `Ctrl+S` | Save active file |
| `Ctrl+W` | Close active tab (asks if unsaved) |
| `Ctrl+Shift+B` | Build active file |
| `Ctrl+Enter` | Run active file |
| `Ctrl+Shift+T` | Run Test Lens (all test cases) |
| `Esc` | Close Quick Open / Settings |

(macOS: `Cmd` works wherever `Ctrl` does.)

### Project config — `.aetherconfig.json`

Created with defaults the first time a folder is opened; edit it (or via Settings / Test Cases):

```json
{
  "version": 1,
  "name": "my-project",
  "entryFile": "main.cpp",
  "compilerFlags": {
    "c": ["-std=c11", "-Wall", "-Wextra"],
    "cpp": ["-std=c++17", "-Wall", "-Wextra"],
    "java": [],
    "python": []
  },
  "defaultTestCases": [
    { "id": "tc1", "name": "Hello output", "stdin": "", "expectedStdout": "Hello, AetherIDE!\nSum: 5\n", "expectedExitCode": 0 }
  ],
  "runTimeoutMs": 5000,
  "buildTimeoutMs": 30000
}
```

Compiled artefacts land in `<workspace>/.aether/build/` (git-ignored). Builds always save the
dirty tab first — compilers read from disk, never from a stale buffer.

---

## Scripts

```bash
npm run dev            # renderer in the browser on :5173
npm run dev:electron   # renderer + Electron desktop window
npm run build          # production build (renderer + main)
npm run typecheck      # tsc --noEmit for renderer AND electron (strict)
npm test               # Vitest: error parser, diff, browser-runner parity
npm run build:electron && npm run smoke   # real g++/gcc/python integration smoke test
npm run dist           # package installers via electron-builder
```

## How it fits together

```
Renderer (React/Monaco/Zustand) ──window.aether (contextBridge)──► Preload ──IPC──► Main (Node)
        ▲                                                                          │
        └──────────── Problems · markers · console stream · test diffs ◄──────────┤
                                                                                   ▼
                                            fileSystem · toolchain · processRunner (spawn)
                                                                                   │
                                                                                   ▼
                                                              gcc/g++/javac+java/python3
```

The renderer has **no** Node, filesystem or IPC access — only the typed `AetherApi`
(`shared/types.ts`) implemented by the preload bridge in Electron and by an persistent browser-workspace adapter.
The error parser and the line-diff are pure modules in `shared/`, used by all
three processes and unit-tested without launching anything.

## Troubleshooting

- **“gcc/g++ not found”** — install a toolchain (table above), then restart AetherIDE so the
  startup probe re-runs. On Windows, ensure the toolchain's `bin` folder is on `PATH`
  (MSYS2/MinGW users: open the UCRT64 shell or add `C:\msys64\ucrt64\bin` to `PATH`).
- **Java: “javac not found” / wrong class** — a JRE alone is not enough; install a JDK and check
  `javac -version` in a terminal. Java entry class = file stem (e.g. `Main.java` → `Main`).
- **Python runs the wrong interpreter** — AetherIDE probes `python3` then `python`
  (reversed on Windows); `python --version` in your terminal should show 3.10+.
- **Build says “no changes”** — builds compile the file **on disk**; an unsaved tab is saved
  automatically before building. Check the tab has no `*`.
- **Electron window is blank in dev** — make sure Vite is running (`npm run dev:electron`
  starts both); the window loads `http://127.0.0.1:5173` in development.

## Status & roadmap

Phases **1 (MVP shell)**, **2 (DX: explorer/themes/clickable diagnostics)** and
**3 (Live Execution & Error Lens)** are implemented in this codebase. **Phase 4** is in place
as far as typed seams and packaging config go (`LspServerHandle`/`DebugSession` in
`shared/types.ts`, `electron-builder.yml`); LSP (`clangd`/`jdtls`/`pyright`) and DAP
(`gdb`/`debugpy`/…) runtimes plug in behind those interfaces next. Details in
[ARCHITECTURE.md](ARCHITECTURE.md#4-phased-implementation-roadmap).
