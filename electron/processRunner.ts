import { spawn, type ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type {
  CompileRequest,
  ExecutionResult,
  RunRequest,
  RunStreamEvent,
  TestCase,
  TestCaseResult,
  BuildTask,
  LanguageId,
} from '../shared/types';
import { languageForPath } from '../shared/types';
import { diffLines } from '../shared/diff';
import { parseDiagnostics } from './errorParser';
import { resolvePythonCommand } from './toolchain';

export const DEFAULT_BUILD_TIMEOUT_MS = 30000;
export const DEFAULT_RUN_TIMEOUT_MS = 5000;
const KILL_GRACE_MS = 600;

const IS_WIN = process.platform === 'win32';

export function exeSuffix(): string {
  return IS_WIN ? '.exe' : '';
}

export function stemOf(filePath: string): string {
  return path.basename(filePath).replace(/\.[^.]+$/, '');
}

export function buildDirFor(workspaceRoot: string): string {
  return path.join(workspaceRoot, '.aether', 'build');
}

export interface CommandSpec {
  command: string;
  args: string[];
  cwd: string;
  outputPath?: string;
  className?: string;
}

export async function compileCommandFor(
  filePath: string,
  workspaceRoot: string,
  flags: string[] = [],
): Promise<CommandSpec> {
  const language = languageForPath(filePath);
  const outDir = buildDirFor(workspaceRoot);
  switch (language) {
    case 'c': {
      const out = path.join(outDir, stemOf(filePath) + exeSuffix());
      return { command: 'gcc', args: [...flags, '-g', '-O2', filePath, '-o', out], cwd: workspaceRoot, outputPath: out };
    }
    case 'cpp': {
      const out = path.join(outDir, stemOf(filePath) + exeSuffix());
      return { command: 'g++', args: [...flags, '-g', '-O2', filePath, '-o', out], cwd: workspaceRoot, outputPath: out };
    }
    case 'java': {
      return {
        command: 'javac',
        args: [...flags, '-encoding', 'UTF-8', '-d', outDir, filePath],
        cwd: workspaceRoot,
        outputPath: outDir,
        className: stemOf(filePath),
      };
    }
    case 'python': {
      const python = await resolvePythonCommand();
      return { command: python, args: ['-m', 'py_compile', filePath], cwd: workspaceRoot };
    }
    default:
      throw new Error(`Unsupported source file: ${path.basename(filePath)} (expected .c, .cpp, .java or .py)`);
  }
}

export async function runCommandFor(
  filePath: string,
  workspaceRoot: string,
  args: string[] = [],
): Promise<CommandSpec> {
  const language = languageForPath(filePath);
  switch (language) {
    case 'c':
    case 'cpp': {
      const binary = path.join(buildDirFor(workspaceRoot), stemOf(filePath) + exeSuffix());
      return { command: binary, args, cwd: workspaceRoot };
    }
    case 'java': {
      return {
        command: 'java',
        args: ['-cp', buildDirFor(workspaceRoot), ...(args.length ? args : [stemOf(filePath)])],
        cwd: workspaceRoot,
      };
    }
    case 'python': {
      const python = await resolvePythonCommand();
      return { command: python, args: [filePath, ...args], cwd: workspaceRoot };
    }
    default:
      throw new Error(`Unsupported source file: ${path.basename(filePath)} (expected .c, .cpp, .java or .py)`);
  }
}


export interface RawRun {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  durationMs: number;
}

interface SpawnOptions {
  stdin?: string;
  timeoutMs: number;
  onData?: (stream: 'stdout' | 'stderr', chunk: string) => void;
}

export function killChildTree(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid) {
    try { child.kill(); } catch {  }
    return;
  }
  if (IS_WIN) {
    try {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }).unref();
    } catch {
      try { child.kill(); } catch {  }
    }
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
    setTimeout(() => {
      try { process.kill(-pid, 'SIGKILL'); } catch {  }
    }, KILL_GRACE_MS).unref?.();
  } catch {
    try { child.kill('SIGTERM'); } catch {  }
  }
}

export function spawnCollecting(spec: CommandSpec, opts: SpawnOptions): Promise<RawRun> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: process.env,
      windowsHide: true,
      shell: false,
      detached: !IS_WIN,
    });

    const finish = (exitCode: number | null, signal: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        stdout,
        stderr,
        exitCode,
        signal,
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killChildTree(child);
    }, Math.max(1, opts.timeoutMs));

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
      opts.onData?.('stdout', chunk);
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
      opts.onData?.('stderr', chunk);
    });
    child.on('error', (err) => {
      stderr += `\nFailed to start "${spec.command}": ${err.message}`;
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));

    if (opts.stdin !== undefined) {
      try {
        child.stdin?.end(opts.stdin, 'utf8');
      } catch {
      }
    }
  });
}


let taskCounter = 0;

export async function compileFile(req: CompileRequest): Promise<BuildTask> {
  const language: LanguageId = languageForPath(req.filePath);
  const flags = req.flags ?? [];
  const startedAt = Date.now();
  const task: BuildTask = {
    id: `build-${++taskCounter}-${startedAt}`,
    language,
    command: '',
    args: [],
    cwd: req.workspaceRoot,
    filePath: req.filePath,
    status: 'running',
    exitCode: null,
    stdout: '',
    stderr: '',
    diagnostics: [],
    durationMs: 0,
    startedAt,
  };

  let spec: CommandSpec;
  try {
    spec = await compileCommandFor(req.filePath, req.workspaceRoot, flags);
  } catch (err) {
    task.status = 'failed';
    task.stderr = err instanceof Error ? err.message : String(err);
    task.diagnostics = parseDiagnostics(task.stderr, language, req.filePath, req.workspaceRoot);
    task.durationMs = Date.now() - startedAt;
    task.finishedAt = Date.now();
    return task;
  }

  task.command = spec.command;
  task.args = spec.args;
  task.outputPath = spec.outputPath;
  await fs.mkdir(buildDirFor(req.workspaceRoot), { recursive: true }).catch(() => undefined);

  const raw = await spawnCollecting(spec, {
    timeoutMs: req.timeoutMs ?? DEFAULT_BUILD_TIMEOUT_MS,
  });
  task.stdout = raw.stdout;
  task.stderr = raw.stderr;
  task.exitCode = raw.exitCode;
  task.durationMs = raw.durationMs;
  task.finishedAt = Date.now();
  task.status = raw.timedOut ? 'timeout' : raw.exitCode === 0 ? 'success' : 'failed';
  task.diagnostics = parseDiagnostics(
    `${raw.stdout}\n${raw.stderr}`,
    language,
    req.filePath,
    req.workspaceRoot,
  );
  if (raw.timedOut) {
    task.diagnostics.push({
      id: `timeout:${startedAt}`,
      filePath: req.filePath,
      fileName: path.basename(req.filePath),
      line: 1,
      column: 1,
      severity: 'error',
      message: `Compilation timed out after ${req.timeoutMs ?? DEFAULT_BUILD_TIMEOUT_MS} ms`,
      source: 'aether',
      raw: '',
    });
  }
  return task;
}


export async function runFile(req: RunRequest): Promise<ExecutionResult> {
  const language = languageForPath(req.filePath);
  const spec = await runCommandFor(req.filePath, req.workspaceRoot, req.args ?? []);
  const startedAt = Date.now();
  const raw = await spawnCollecting(spec, {
    stdin: req.stdin ?? '',
    timeoutMs: req.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS,
  });
  return {
    id: `run-${startedAt}-${Math.random().toString(36).slice(2, 7)}`,
    language,
    command: spec.command,
    args: spec.args,
    cwd: spec.cwd,
    filePath: req.filePath,
    stdin: req.stdin ?? '',
    stdout: raw.stdout,
    stderr: raw.stderr,
    exitCode: raw.exitCode,
    signal: raw.signal,
    timedOut: raw.timedOut,
    cancelled: false,
    durationMs: raw.durationMs,
    startedAt,
    finishedAt: Date.now(),
    diagnostics: parseDiagnostics(`${raw.stderr}`, language, req.filePath, req.workspaceRoot),
  };
}


function comparableOutput(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n$/, '');
}

export async function runAgainstTestCases(
  filePath: string,
  workspaceRoot: string,
  testCases: TestCase[],
  flags: string[] = [],
  timeoutMs = DEFAULT_RUN_TIMEOUT_MS,
): Promise<TestCaseResult[]> {
  const build = await compileFile({ filePath, workspaceRoot, flags, timeoutMs: DEFAULT_BUILD_TIMEOUT_MS });
  if (build.status !== 'success') {
    return testCases.map((tc) => ({
      testCaseId: tc.id,
      name: tc.name,
      status: build.status === 'timeout' ? 'timeout' : 'error',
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
  for (const tc of testCases) {
    const exec = await runFile({ filePath, workspaceRoot, stdin: tc.stdin ?? '', timeoutMs });
    const expectedExit = tc.expectedExitCode ?? 0;
    const outputOk = comparableOutput(exec.stdout) === comparableOutput(tc.expectedStdout);
    const exitOk = exec.exitCode === expectedExit;
    const status: TestCaseResult['status'] = exec.timedOut
      ? 'timeout'
      : outputOk && exitOk
        ? 'passed'
        : exec.exitCode !== null && exec.exitCode !== expectedExit
          ? 'error'
          : 'failed';
    results.push({
      testCaseId: tc.id,
      name: tc.name,
      status,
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
}


interface InteractiveEntry {
  child: ChildProcess;
  startedAt: number;
  timeoutTimer: NodeJS.Timeout;
  send: (event: RunStreamEvent) => void;
  done: boolean;
}

const interactive = new Map<string, InteractiveEntry>();

export async function startInteractiveRun(
  runId: string,
  req: RunRequest,
  send: (event: RunStreamEvent) => void,
): Promise<void> {
  const spec = await runCommandFor(req.filePath, req.workspaceRoot, req.args ?? []);
  const startedAt = Date.now();
  const child = spawn(spec.command, spec.args, {
    cwd: spec.cwd,
    env: process.env,
    windowsHide: true,
    shell: false,
    detached: !IS_WIN,
  });

  const entry: InteractiveEntry = {
    child,
    startedAt,
    send,
    done: false,
    timeoutTimer: setTimeout(() => {
      if (!entry.done) {
        send({ runId, type: 'error', data: `\n⏱ Timed out after ${req.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS} ms — process killed.\n`, timedOut: true });
        killChildTree(child);
      }
    }, Math.max(1, req.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS)),
  };
  interactive.set(runId, entry);

  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => send({ runId, type: 'stdout', data: chunk }));
  child.stderr?.on('data', (chunk: string) => send({ runId, type: 'stderr', data: chunk }));
  child.on('error', (err) => {
    send({ runId, type: 'error', data: `Failed to start "${spec.command}": ${err.message}\n` });
  });
  child.on('close', (code, signal) => {
    entry.done = true;
    clearTimeout(entry.timeoutTimer);
    interactive.delete(runId);
    send({
      runId,
      type: 'exit',
      exitCode: code,
      signal,
      durationMs: Date.now() - startedAt,
      timedOut: false,
    });
  });

  if (req.stdin) {
    try { child.stdin?.write(req.stdin, 'utf8'); } catch {  }
  }
}

export function writeToInteractiveRun(runId: string, data: string): boolean {
  const entry = interactive.get(runId);
  if (!entry || entry.done) return false;
  try {
    entry.child.stdin?.write(data, 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function killInteractiveRun(runId: string): boolean {
  const entry = interactive.get(runId);
  if (!entry) return false;
  killChildTree(entry.child);
  return true;
}

export function killAllInteractiveRuns(): void {
  for (const entry of interactive.values()) {
    clearTimeout(entry.timeoutTimer);
    killChildTree(entry.child);
  }
  interactive.clear();
}
