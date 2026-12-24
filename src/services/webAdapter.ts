/**
 * In-memory `AetherApi` used when the renderer runs in a plain browser
 * (no Electron preload). It implements the identical contract over a demo
 * workspace persisted to localStorage, so the studio UI — tabs, explorer,
 * Problems, Test Lens diff — is fully explorable, while real compilation
 * happens only in the desktop app. See `webSimulator.ts`.
 */

import type {
  AetherApi,
  BuildTask,
  CompileRequest,
  ExecutionResult,
  FileNode,
  ProjectConfig,
  RunRequest,
  RunStreamEvent,
  StartRunRequest,
  TestCaseResult,
  ToolchainReport,
} from '../../shared/types';
import {
  defaultProjectConfig,
  languageForPath,
  makeTestCase,
  normalizeProjectConfig,
  PROJECT_CONFIG_FILE,
} from '../../shared/types';
import { parseDiagnostics } from '../../shared/errorParser';
import { diffLines, outputsMatch } from '../../shared/diff';
import { simulateCompile, simulateRun } from './webSimulator';

export const DEMO_ROOT = '/demo/AetherIDE-Demo';

const DEMO_FILES: Record<string, string> = {
  [`${DEMO_ROOT}/main.cpp`]: `#include <iostream>
using namespace std;

int main() {
    int a = 2, b = 3;
    cout << "Hello, AetherIDE!" << endl;
    cout << "Sum: " << (a + b) << endl;
    return 0;
}
`,
  [`${DEMO_ROOT}/app.py`]: `name = "AetherIDE"
a = 2
b = 3

print(f"Hello, {name}!")
print("Sum:", a + b)
`,
  [`${DEMO_ROOT}/Main.java`]: `public class Main {
    public static void main(String[] args) {
        int a = 2, b = 3;
        System.out.println("Hello, AetherIDE!");
        System.out.println("Sum: " + (a + b));
    }
}
`,
  [`${DEMO_ROOT}/broken.cpp`]: `#include <iostream>
using namespace std;

// Intentionally broken: this cout statement is missing its semicolon.
// Press Build (Ctrl+Shift+B) and watch the Error Lens point at the line.
int main() {
    int a = 2;
    int b = 3;
    cout << "Sum: " << (a + b)
    return 0;
}
`,
  [`${DEMO_ROOT}/hello.c`]: `#include <stdio.h>

int main(void) {
    int a = 2, b = 3;
    printf("Hello, AetherIDE!\\n");
    printf("Sum: %d\\n", a + b);
    return 0;
}
`,
  [`${DEMO_ROOT}/README.txt`]: `Welcome to the AetherIDE web preview.

This is the browser demo: editing, tabs, Problems and the Test Lens work,
but real gcc/g++/javac/python execution happens in the Electron desktop app.
Run the desktop build (npm run dev:electron) for the full toolchain.

Try it:
1. Open broken.cpp and press Build — the error lands in Problems + gutter.
2. Open main.cpp, edit the Expected output in the Test Cases tab, Run Tests.
`,
};

const STORAGE_KEY = 'aether-web-workspace-v1';

function loadDemoFiles(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, string>;
      if (parsed && Object.keys(parsed).length) return { ...DEMO_FILES, ...parsed };
    }
  } catch {
    /* storage unavailable — in-memory only */
  }
  return { ...DEMO_FILES };
}

function persist(files: Record<string, string>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(files));
  } catch {
    /* ignore */
  }
}

function normalized(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
}

function parentOf(p: string): string {
  const n = normalized(p);
  const idx = n.lastIndexOf('/');
  return idx <= 0 ? '/' : n.slice(0, idx);
}

function baseOf(p: string): string {
  const n = normalized(p);
  return n.slice(n.lastIndexOf('/') + 1);
}

function demoProjectConfig(): ProjectConfig {
  const config = defaultProjectConfig('AetherIDE-Demo');
  config.defaultTestCases = [
    makeTestCase(
      { name: 'Hello output', stdin: '', expectedStdout: 'Hello, AetherIDE!\nSum: 5\n', expectedExitCode: 0 },
      0,
    ),
    makeTestCase(
      { name: 'Empty output', stdin: '', expectedStdout: '', expectedExitCode: 0 },
      1,
    ),
  ];
  return config;
}

export function createWebAdapter(): AetherApi {
  let files = loadDemoFiles();
  let config: ProjectConfig = demoProjectConfig();
  const listeners = new Set<(e: RunStreamEvent) => void>();
  const save = () => persist(files);

  const emit = (e: RunStreamEvent) => listeners.forEach((cb) => cb(e));

  function childrenOf(dir: string): FileNode[] {
    const d = normalized(dir);
    const folders = new Set<string>();
    const nodes: FileNode[] = [];
    for (const filePath of Object.keys(files)) {
      if (parentOf(filePath) === d) {
        nodes.push({ name: baseOf(filePath), path: filePath, kind: 'file', language: languageForPath(filePath) });
      } else if (filePath.startsWith(d + '/')) {
        const rest = filePath.slice(d.length + 1);
        const first = rest.split('/')[0] as string;
        if (rest.includes('/')) folders.add(first);
      }
    }
    for (const folder of folders) {
      nodes.push({
        name: folder,
        path: `${d}/${folder}`,
        kind: 'folder',
        loaded: false,
      });
    }
    nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1));
    return nodes;
  }

  async function compileInternal(req: CompileRequest): Promise<BuildTask> {
    const content = files[normalized(req.filePath)] ?? '';
    const startedAt = Date.now();
    const sim = simulateCompile(req.filePath, content);
    const diagnostics = sim.ok
      ? []
      : parseDiagnostics(sim.rawText, languageForPath(req.filePath), req.filePath, req.workspaceRoot);
    void req.flags;
    return {
      id: `build-web-${startedAt}`,
      language: languageForPath(req.filePath),
      command: 'aether-web-preview',
      args: [req.filePath],
      cwd: req.workspaceRoot,
      filePath: req.filePath,
      status: sim.ok ? 'success' : 'failed',
      exitCode: sim.ok ? 0 : 1,
      stdout: sim.ok ? '' : '',
      stderr: sim.rawText,
      diagnostics,
      durationMs: Math.max(1, Date.now() - startedAt),
      startedAt,
      finishedAt: Date.now(),
    };
  }

  async function runInternal(req: RunRequest): Promise<ExecutionResult> {
    const content = files[normalized(req.filePath)] ?? '';
    const startedAt = Date.now();
    const sim = simulateRun(req.filePath, content, req.stdin ?? '');
    return {
      id: `run-web-${startedAt}`,
      language: languageForPath(req.filePath),
      command: 'aether-web-preview',
      args: [req.filePath],
      cwd: req.workspaceRoot,
      filePath: req.filePath,
      stdin: req.stdin ?? '',
      stdout: sim.stdout,
      stderr: sim.stderr,
      exitCode: sim.exitCode,
      signal: null,
      timedOut: false,
      cancelled: false,
      durationMs: Math.max(1, Date.now() - startedAt),
      startedAt,
      finishedAt: Date.now(),
      diagnostics: [],
    };
  }

  const api: AetherApi = {
    platform: 'web',
    demoRoot: DEMO_ROOT,

    async selectFolder() {
      return DEMO_ROOT;
    },
    async readDir(dirPath) {
      return childrenOf(dirPath);
    },
    async listFiles(root) {
      const r = normalized(root);
      return Object.keys(files)
        .filter((p) => p.startsWith(r + '/'))
        .sort();
    },
    async readFile(filePath) {
      const key = normalized(filePath);
      if (key.endsWith(PROJECT_CONFIG_FILE)) {
        return { content: JSON.stringify(config, null, 2), size: JSON.stringify(config).length };
      }
      const content = files[key];
      if (content === undefined) throw new Error(`File not found: ${filePath}`);
      return { content, size: content.length };
    },
    async writeFile(_workspaceRoot, filePath, content) {
      files[normalized(filePath)] = content;
      save();
    },
    async createFile(_workspaceRoot, filePath) {
      const key = normalized(filePath);
      if (files[key] !== undefined) throw new Error(`Already exists: ${filePath}`);
      files[key] = '';
      save();
    },
    async createFolder(_workspaceRoot, dirPath) {
      const key = `${normalized(dirPath)}/.keep`;
      if (!files[key]) files[key] = '';
      save();
    },
    async rename(_workspaceRoot, oldPath, newPath) {
      const from = normalized(oldPath);
      const to = normalized(newPath);
      let changed = false;
      for (const key of Object.keys(files)) {
        if (key === from || key.startsWith(from + '/')) {
          files[to + key.slice(from.length)] = files[key] as string;
          delete files[key];
          changed = true;
        }
      }
      if (!changed) throw new Error(`Not found: ${oldPath}`);
      save();
    },
    async delete(_workspaceRoot, targetPath) {
      const target = normalized(targetPath);
      for (const key of Object.keys(files)) {
        if (key === target || key.startsWith(target + '/')) delete files[key];
      }
      save();
    },
    async loadConfig() {
      return config;
    },
    async saveConfig(_root, next) {
      config = normalizeProjectConfig(next, 'AetherIDE-Demo');
    },
    async detectToolchains(): Promise<ToolchainReport> {
      const note = 'Web preview — install the desktop app for the real toolchain.';
      return {
        c: { language: 'c', command: 'gcc', available: false, note },
        cpp: { language: 'cpp', command: 'g++', available: false, note },
        java: { language: 'java', command: 'javac', available: false, note },
        python: { language: 'python', command: 'python3', available: false, note },
      };
    },
    compile: compileInternal,
    run: runInternal,

    async runTests(req): Promise<TestCaseResult[]> {
      const build = await compileInternal(req);
      if (build.status !== 'success') {
        return req.testCases.map((tc) => ({
          testCaseId: tc.id,
          name: tc.name,
          status: 'error',
          expectedStdout: tc.expectedStdout,
          actualStdout: '',
          expectedExitCode: tc.expectedExitCode ?? 0,
          actualExitCode: build.exitCode,
          durationMs: build.durationMs,
          stdout: build.stdout,
          stderr: build.stderr,
          diagnostics: build.diagnostics,
          diff: diffLines(tc.expectedStdout, ''),
        }));
      }
      const results: TestCaseResult[] = [];
      for (const tc of req.testCases) {
        const exec = await runInternal({ filePath: req.filePath, workspaceRoot: req.workspaceRoot, stdin: tc.stdin ?? '' });
        const expectedExit = tc.expectedExitCode ?? 0;
        results.push({
          testCaseId: tc.id,
          name: tc.name,
          status: outputsMatch(tc.expectedStdout, exec.stdout) && exec.exitCode === expectedExit ? 'passed' : 'failed',
          expectedStdout: tc.expectedStdout,
          actualStdout: exec.stdout,
          expectedExitCode: expectedExit,
          actualExitCode: exec.exitCode,
          durationMs: exec.durationMs,
          stdout: exec.stdout,
          stderr: exec.stderr,
          diagnostics: exec.diagnostics,
          diff: diffLines(tc.expectedStdout, exec.stdout),
        });
      }
      return results;
    },

    async startRun(req: StartRunRequest) {
      const runId = req.runId ?? `run-web-${Date.now()}`;
      const exec = await runInternal(req);
      // Replay output as stream events so the Console feels identical.
      queueMicrotask(() => {
        if (exec.stdout) emit({ runId, type: 'stdout', data: exec.stdout });
        if (exec.stderr) emit({ runId, type: 'stderr', data: exec.stderr });
        emit({ runId, type: 'exit', exitCode: exec.exitCode, durationMs: exec.durationMs });
      });
      return { runId };
    },
    async writeStdin(runId, data) {
      emit({ runId, type: 'stdout', data });
    },
    async killProcess() {
      return false;
    },
    onRunOutput(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };

  // Keep childrenOf referenced by TS for folder placeholder paths.
  void parentOf;
  return api;
}
