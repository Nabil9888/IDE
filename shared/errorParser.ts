/**
 * AetherIDE — Regex Error Parser Engine.
 *
 * Converts raw, human-oriented compiler/runtime output into structured
 * `Diagnostic` objects that drive the Problems panel and Monaco squigglies.
 *
 * Pure module (no Node/DOM imports): used by the Electron main process after
 * every compile/run, by the browser-preview adapter, and unit-tested directly.
 *
 * Handled formats
 * ---------------
 * gcc / g++   main.cpp:14:5: error: 'x' was not declared in this scope [-fpermissive]
 *             main.cpp:14: error: ...
 *             /usr/bin/ld: /tmp/ccAb12.o: in function `main': undefined reference to `foo'
 * javac       Main.java:10: error: cannot find symbol
 *             Main.java:10: warning: [deprecation] ...
 *             error: class Foo is public, should be declared in a file named Foo.java
 * Python      Traceback (most recent call last):
 *               File "app.py", line 7, in <module>
 *                 print(1/0)
 *             ZeroDivisionError: division by zero
 *             SyntaxError blocks with a caret line underneath the bad code.
 */

import type {
  Diagnostic,
  DiagnosticSeverity,
  DiagnosticSource,
  LanguageId,
} from './types';

function makeId(file: string, line?: number, column?: number, message = ''): string {
  return `${file}:${line ?? 0}:${column ?? 0}:${message}`;
}

function normalizeSeverity(raw: string | undefined, fallback: DiagnosticSeverity): DiagnosticSeverity {
  if (!raw) return fallback;
  const s = raw.toLowerCase();
  if (s.includes('fatal')) return 'error';
  if (s.includes('error')) return 'error';
  if (s.includes('warning')) return 'warning';
  if (s.includes('note')) return 'info';
  if (s.includes('info')) return 'info';
  if (s.includes('hint')) return 'hint';
  return fallback;
}

/** Basename that still resolves against open editor tabs. */
function baseName(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function dedupe(diagnostics: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const out: Diagnostic[] = [];
  for (const d of diagnostics) {
    const key = `${d.filePath ?? d.fileName ?? ''}:${d.line ?? ''}:${d.column ?? ''}:${d.message.trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

// ---------------------------------------------------------------------------
// gcc / g++
// ---------------------------------------------------------------------------

// main.cpp:14:5: error: message   |   main.cpp:14: error: message
const GCC_LINE =
  /^(.+?):(\d+)(?::(\d+))?:\s*(fatal error|error|warning|note|info)?\s*:?\s+(.+)$/;

const GCC_CODE_SUFFIX = /\s*\[(-W[^\]]+|-f[^\]]+)\]\s*$/;

export function parseGccLike(
  text: string,
  source: DiagnosticSource,
  fallbackFile?: string,
  workspaceRoot?: string,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const m = line.match(GCC_LINE);
    // Require an explicit severity word so prose containing "file:12:" (make
    // output, logs) is not mistaken for a compiler diagnostic.
    if (m && m[4]) {
      const fileRef = m[1].trim();
      // Location-less linker lines and `collect2:` noise are handled below.
      if (/^(collect2|ld|as)$/.test(fileRef)) continue;
      let message = m[5].trim();
      let code: string | undefined;
      const codeMatch = message.match(GCC_CODE_SUFFIX);
      if (codeMatch) {
        code = codeMatch[1];
        message = message.replace(GCC_CODE_SUFFIX, '').trim();
      }
      const lineNo = parseInt(m[2], 10);
      const colNo = m[3] ? parseInt(m[3], 10) : undefined;
      const filePath =
        workspaceRoot && !/^[a-zA-Z]:[\\/]/.test(fileRef) && !fileRef.startsWith('/')
          ? `${workspaceRoot.replace(/[\\/]+$/, '')}/${fileRef.replace(/^\.\//, '')}`
          : fileRef;
      diagnostics.push({
        id: makeId(filePath, lineNo, colNo, message),
        filePath,
        fileName: baseName(fileRef),
        line: lineNo,
        column: colNo,
        endColumn: colNo ? colNo + 1 : undefined,
        severity: normalizeSeverity(m[4], 'error'),
        message,
        source,
        code,
        raw: rawLine,
      });
      continue;
    }

    // Linker errors have no source location, e.g.
    //   /usr/bin/ld: main.o: in function `main': undefined reference to `helper'
    if (/undefined reference to/.test(line) || /cannot find -l/.test(line)) {
      const ref = line.match(/undefined reference to [`']([^']+)/)?.[1];
      diagnostics.push({
        id: makeId(fallbackFile ?? '', undefined, undefined, line),
        filePath: fallbackFile,
        fileName: fallbackFile ? baseName(fallbackFile) : undefined,
        line: 1,
        column: 1,
        severity: 'error',
        message: ref ? `Undefined reference to '${ref}' (linker error)` : line,
        source: 'gcc',
        raw: rawLine,
      });
    }
  }

  return dedupe(diagnostics);
}

// ---------------------------------------------------------------------------
// javac
// ---------------------------------------------------------------------------

// Main.java:10: error: cannot find symbol
// Main.java:10: warning: [deprecation] old() in X has been deprecated
const JAVAC_LINE = /^(.+?\.java):(\d+)(?::(\d+))?:\s*(error|warning|note|info)\s*:\s*(.+)$/;

export function parseJavac(
  text: string,
  fallbackFile?: string,
  workspaceRoot?: string,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    // Caret pointer lines ("    ^") belong to the previous diagnostic.
    if (/^\^+$/.test(line)) continue;

    const m = line.match(JAVAC_LINE);
    if (m) {
      const fileRef = m[1].trim();
      const lineNo = parseInt(m[2], 10);
      const colNo = m[3] ? parseInt(m[3], 10) : undefined;
      const filePath =
        workspaceRoot && !fileRef.startsWith('/') && !/^[a-zA-Z]:[\\/]/.test(fileRef)
          ? `${workspaceRoot.replace(/[\\/]+$/, '')}/${fileRef}`
          : fileRef;
      diagnostics.push({
        id: makeId(filePath, lineNo, colNo, m[5].trim()),
        filePath,
        fileName: baseName(fileRef),
        line: lineNo,
        column: colNo,
        endColumn: colNo ? colNo + 1 : undefined,
        severity: normalizeSeverity(m[4], 'error'),
        message: m[5].trim(),
        source: 'javac',
        raw: rawLine,
      });
      continue;
    }

    // Location-less javac errors, e.g.
    //   error: class Foo is public, should be declared in a file named Foo.java
    if (/^error\s*:/.test(line) || /^warning\s*:/.test(line)) {
      diagnostics.push({
        id: makeId(fallbackFile ?? '', 1, 1, line),
        filePath: fallbackFile,
        fileName: fallbackFile ? baseName(fallbackFile) : undefined,
        line: 1,
        column: 1,
        severity: normalizeSeverity(line.split(':')[0], 'error'),
        message: line.replace(/^(error|warning)\s*:\s*/, ''),
        source: 'javac',
        raw: rawLine,
      });
    }
  }

  return dedupe(diagnostics);
}

// ---------------------------------------------------------------------------
// Python tracebacks
// ---------------------------------------------------------------------------

//   File "app.py", line 7, in <module>
const PY_FRAME = /File "([^"]+)", line (\d+)(?:, in (.+))?/;
// ValueError: invalid literal for int() ...
const PY_EXCEPTION = /^([A-Za-z_][\w.]*?(?:Error|Exception|Warning|Interrupt|Exit|Failure|Timeout|NotFound|KeyError|IndexError|AssertionError))\s*:\s*(.*)$/;
const PY_PLAIN_EXCEPTION = /^([A-Z][A-Za-z]*(?:Error|Exception|Warning))\b\s*(?::\s*(.*))?$/;

export function parsePython(
  text: string,
  fallbackFile?: string,
  workspaceRoot?: string,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const lines = text.split(/\r?\n/);

  let frameFile: string | undefined;
  let frameLine: number | undefined;

  const frames: { file: string; line: number }[] = [];

  for (let i = 0; i < lines.length; i++) {
    const frameMatch = lines[i].match(PY_FRAME);
    if (frameMatch) {
      frameFile = frameMatch[1];
      frameLine = parseInt(frameMatch[2], 10);
      frames.push({ file: frameFile, line: frameLine });
      continue;
    }

    const trimmed = lines[i].trim();
    const exceptionMatch = trimmed.match(PY_EXCEPTION) ?? trimmed.match(PY_PLAIN_EXCEPTION);
    if (exceptionMatch && (frameFile || fallbackFile)) {
      const excName = exceptionMatch[1];
      const detail = (exceptionMatch[2] ?? '').trim();
      const message = detail ? `${excName}: ${detail}` : excName;
      const fileRef = frameFile ?? fallbackFile ?? '';
      const filePath =
        workspaceRoot && !fileRef.startsWith('/') && !/^[a-zA-Z]:[\\/]/.test(fileRef)
          ? `${workspaceRoot.replace(/[\\/]+$/, '')}/${fileRef.replace(/^\.\//, '')}`
          : fileRef;

      // Prefer the deepest frame that belongs to user code (last frame whose
      // file is not a stdlib path); fall back to the final frame recorded.
      const userFrame = [...frames]
        .reverse()
        .find((f) => !/site-packages|lib\/python|dist-packages/.test(f.file.replace(/\\/g, '/')));
      const targetLine = userFrame?.line ?? frameLine ?? 1;
      const targetFile = userFrame?.file ?? fileRef;

      diagnostics.push({
        id: makeId(targetFile, targetLine, undefined, message),
        filePath:
          workspaceRoot && !targetFile.startsWith('/') && !/^[a-zA-Z]:[\\/]/.test(targetFile)
            ? `${workspaceRoot.replace(/[\\/]+$/, '')}/${targetFile.replace(/^\.\//, '')}`
            : targetFile,
        fileName: baseName(targetFile),
        line: targetLine,
        column: 1,
        endColumn: 2,
        severity: /Warning/.test(excName) ? 'warning' : 'error',
        message,
        source: 'python',
        raw: lines.slice(Math.max(0, i - 2), i + 1).join('\n'),
      });

      // A traceback exception terminates one chain; reset for the next.
      frameFile = undefined;
      frameLine = undefined;
      frames.length = 0;
    }
  }

  // Lone `file.py:line: message` style lines (e.g. from logging / pytest -q).
  if (diagnostics.length === 0) {
    for (const rawLine of lines) {
      const m = rawLine.trim().match(/^(.+?\.py):(\d+):\s*(.+)$/);
      if (m) {
        diagnostics.push({
          id: makeId(m[1], parseInt(m[2], 10), undefined, m[3]),
          filePath: workspaceRoot ? `${workspaceRoot.replace(/[\\/]+$/, '')}/${m[1]}` : m[1],
          fileName: baseName(m[1]),
          line: parseInt(m[2], 10),
          column: 1,
          severity: 'error',
          message: m[3].trim(),
          source: 'python',
          raw: rawLine,
        });
      }
    }
  }

  return dedupe(diagnostics);
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

export function parseDiagnostics(
  text: string,
  language: LanguageId,
  fallbackFile?: string,
  workspaceRoot?: string,
): Diagnostic[] {
  if (!text.trim()) return [];
  switch (language) {
    case 'c':
      return parseGccLike(text, 'gcc', fallbackFile, workspaceRoot);
    case 'cpp':
      return parseGccLike(text, 'g++', fallbackFile, workspaceRoot);
    case 'java':
      return parseJavac(text, fallbackFile, workspaceRoot);
    case 'python':
      return parsePython(text, fallbackFile, workspaceRoot);
    default:
      // Unknown language: try gcc shape, then javac, then python.
      return [
        ...parseGccLike(text, 'gcc', fallbackFile, workspaceRoot),
        ...parseJavac(text, fallbackFile, workspaceRoot),
        ...parsePython(text, fallbackFile, workspaceRoot),
      ];
  }
}
