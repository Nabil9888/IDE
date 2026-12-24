/**
 * Toolchain detection — probes gcc / g++ / javac / python on PATH at startup
 * so the UI can warn ("g++ not found — install a C++ compiler") instead of
 * failing mysteriously on the first Build.
 */

import { spawn } from 'node:child_process';
import type { LanguageId, ToolchainReport, ToolchainStatus } from '../shared/types';

interface ProbeSpec {
  language: LanguageId;
  candidates: string[];
  versionArgs: string[];
}

const PROBES: ProbeSpec[] = [
  { language: 'c', candidates: ['gcc'], versionArgs: ['--version'] },
  { language: 'cpp', candidates: ['g++'], versionArgs: ['--version'] },
  { language: 'java', candidates: ['javac'], versionArgs: ['-version'] },
  // Python is `python` on Windows and usually `python3` elsewhere; probe both.
  { language: 'python', candidates: process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'], versionArgs: ['--version'] },
];

function probeOne(command: string, versionArgs: string[]): Promise<ToolchainStatus | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: ToolchainStatus | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    let child;
    try {
      child = spawn(command, versionArgs, { shell: false, windowsHide: true });
    } catch {
      finish(null);
      return;
    }
    let out = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* already gone */ }
      finish(null);
    }, 3000);
    child.stdout?.on('data', (d) => { out += String(d); });
    child.stderr?.on('data', (d) => { out += String(d); }); // javac/java print to stderr
    child.on('error', () => {
      clearTimeout(timer);
      finish(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 || out.trim()) {
        finish({
          language: 'c', // overwritten by caller
          command,
          available: true,
          version: out.split(/\r?\n/)[0]?.trim(),
        });
      } else {
        finish(null);
      }
    });
  });
}

const INSTALL_HINTS: Record<LanguageId, string> = {
  c: 'gcc not found on PATH. Install MinGW-w64 (Windows), Xcode CLT (macOS) or build-essential (Linux).',
  cpp: 'g++ not found on PATH. Install MinGW-w64 (Windows), Xcode CLT (macOS) or build-essential (Linux).',
  java: 'javac not found on PATH. Install a JDK (17+) and ensure JAVA_HOME/PATH are set.',
  python: 'Python not found on PATH. Install Python 3.10+ and enable "Add to PATH" (Windows).',
  unknown: '',
};

export async function detectToolchains(): Promise<ToolchainReport> {
  const report: ToolchainReport = {};
  await Promise.all(
    PROBES.map(async (spec) => {
      for (const candidate of spec.candidates) {
        const hit = await probeOne(candidate, spec.versionArgs);
        if (hit) {
          report[spec.language] = { ...hit, language: spec.language };
          return;
        }
      }
      report[spec.language] = {
        language: spec.language,
        command: spec.candidates[0] as string,
        available: false,
        note: INSTALL_HINTS[spec.language],
      };
    }),
  );
  return report;
}

/** Resolve the python executable actually present (cached after first hit). */
let resolvedPython: string | null = null;
export async function resolvePythonCommand(): Promise<string> {
  if (resolvedPython) return resolvedPython;
  const candidates = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'];
  for (const candidate of candidates) {
    const hit = await probeOne(candidate, ['--version']);
    if (hit) {
      resolvedPython = candidate;
      return candidate;
    }
  }
  resolvedPython = candidates[0] as string;
  return resolvedPython;
}
