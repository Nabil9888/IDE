/**
 * In-browser runner for C / C++ / Java.
 *
 * A browser cannot spawn gcc/g++/javac (the desktop app runs those native
 * toolchains from the Electron main process). For the browser build this
 * module extracts `cout << ...` / `printf(...)` / `System.out.println(...)`
 * of literal values and simple integer variables, and performs lightweight
 * compile checks (missing semicolons, unbalanced brackets) whose raw text
 * flows through the same shared error parser as real compiler output.
 * Python in the browser runs on real CPython via Pyodide — see
 * pythonRunner.ts. Desktop builds never use this code path.
 */

import { languageForPath } from '../../shared/types';

type Env = Record<string, string | number>;

function unescapeString(inner: string): string {
  return inner.replace(/\\(n|t|r|\\|'|"|0)/g, (_m, c: string) => {
    switch (c) {
      case 'n': return '\n';
      case 't': return '\t';
      case 'r': return '\r';
      case '0': return '\0';
      default: return c;
    }
  });
}

/** Split on a separator that is not inside quotes or brackets. */
export function splitTopLevel(input: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i] as string;
    if (quote) {
      current += ch;
      if (ch === '\\') {
        current += input[i + 1] ?? '';
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth--;
    if (ch === separator && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

const STRING_RE = /^"((?:[^"\\]|\\.)*)"$/s;
const CHAR_STRING_RE = /^'((?:[^'\\]|\\.)*)'$/s;

function isStringLiteral(expr: string): boolean {
  return STRING_RE.test(expr.trim()) || CHAR_STRING_RE.test(expr.trim());
}

function stringLiteralValue(expr: string): string {
  const t = expr.trim();
  const dq = t.match(STRING_RE);
  if (dq) return unescapeString(dq[1] as string);
  const sq = t.match(CHAR_STRING_RE);
  if (sq) return unescapeString(sq[1] as string);
  // Python single/double quoted with same content checks above; also handle
  // raw prefix-free literals already covered.
  return t;
}

/** Evaluate a purely numeric/identifier expression safely (charset-validated). */
function evalNumeric(expr: string, env: Env): number | null {
  let substituted = expr.replace(/[A-Za-z_]\w*/g, (name) => {
    const v = env[name];
    return typeof v === 'number' ? String(v) : name;
  });
  substituted = substituted.trim();
  if (!/^[0-9+\-*/().%\s]+$/.test(substituted)) return null;
  if (/[A-Za-z_]/.test(substituted)) return null;
  try {
    const value = Function(`"use strict"; return (${substituted});`)() as unknown;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function evalFString(expr: string, env: Env): string | null {
  const m = expr.trim().match(/^[fF]"((?:[^"\\]|\\.)*)"$/s) ?? expr.trim().match(/^[fF]'((?:[^'\\]|\\.)*)'$/s);
  if (!m) return null;
  const inner = m[1] as string;
  return unescapeString(
    inner.replace(/\{([^{}]+)\}/g, (_whole, innerExpr: string) => {
      const v = evalValue(innerExpr, env);
      return v === null ? `{${innerExpr}}` : String(v);
    }),
  );
}

export function evalValue(expr: string, env: Env): string | number | null {
  const t = expr.trim().replace(/;$/, '');
  if (!t) return null;
  const f = evalFString(t, env);
  if (f !== null) return f;
  if (isStringLiteral(t)) return stringLiteralValue(t);
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
  if (t in env) return env[t] as string | number;
  const num = evalNumeric(t.replace(/\s+/g, ' '), env);
  if (num !== null) return num;
  return null;
}

/** Java-style string concatenation: "Sum: " + (a + b) */
function evalConcat(expr: string, env: Env): string {
  const parts = splitTopLevel(expr, '+');
  if (parts.length === 1) {
    const v = evalValue(expr, env);
    return v === null ? '' : String(v);
  }
  return parts
    .map((part) => {
      const v = evalValue(part, env);
      return v === null ? '' : String(v);
    })
    .join('');
}

function collectIntAssignments(content: string, env: Env, stdinNumbers: number[]): void {
  // Line-based declarations: int a = 2, b = 3; / int a, b; (also long/double…)
  // Line-based (not a global [^;]+ scan) so `int main() {` cannot swallow the
  // first real declaration inside the function body.
  for (const rawLine of content.split(/\r?\n/)) {
    const decl = rawLine.match(/^\s*(?:int|long|short|double|float)\s+([^;{]+);?\s*$/);
    if (!decl) continue;
    for (const piece of splitTopLevel(decl[1] as string, ',')) {
      const assign = piece.trim().match(/^([A-Za-z_]\w*)\s*(?:=\s*(.+))?$/s);
      if (!assign) continue;
      const name = assign[1] as string;
      const rhs = assign[2];
      if (rhs) {
        const v = evalNumeric(rhs, env);
        if (v !== null) env[name] = v;
      } else if (stdinNumbers.length) {
        env[name] = stdinNumbers.shift() as number;
      }
    }
  }
  // Python: name = 2 / name = "text" / name = int(input())
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    const assign = line.match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/);
    if (!assign || line.startsWith('print')) continue;
    const name = assign[1] as string;
    const rhs = (assign[2] as string).trim();
    if (/input\s*\(/.test(rhs)) {
      if (stdinNumbers.length) env[name] = stdinNumbers.shift() as number;
      continue;
    }
    const v = evalValue(rhs, env);
    if (v !== null) env[name] = v;
  }
}

// ---------------------------------------------------------------------------
// Per-language literal-output simulation
// ---------------------------------------------------------------------------

function simulateCppLike(content: string, stdin: string): string {
  const stdinNumbers = (stdin.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const env: Env = {};
  collectIntAssignments(content, env, stdinNumbers);

  let out = '';
  // printf("format %d\n", expr);
  const printfCall = /printf\s*\((.*?)\)\s*;/gs;
  const printfValues: { index: number; text: string }[] = [];
  let pm: RegExpExecArray | null;
  let guard = 0;
  while ((pm = printfCall.exec(content)) !== null && guard++ < 50) {
    const args = splitTopLevel(pm[1] as string, ',');
    const fmt = args[0] ? evalValue(args[0], env) : null;
    if (typeof fmt !== 'string') continue;
    let text = fmt;
    for (const arg of args.slice(1)) {
      const v = evalValue(arg, env);
      text = text.replace(/%[-+0-9.]*[diuf%]|%s/, (token) =>
        token === '%%' ? '%' : v === null ? token : String(v),
      );
    }
    printfValues.push({ index: pm.index, text });
  }

  const coutRe = /cout\s*((?:\s*<<[^;]*?)+);/gs;
  const pieces: { index: number; text: string }[] = printfValues;
  let cm: RegExpExecArray | null;
  guard = 0;
  while ((cm = coutRe.exec(content)) !== null && guard++ < 100) {
    const chain = cm[1] as string;
    const segments = chain.split('<<').slice(1);
    let text = '';
    for (const segRaw of segments) {
      const seg = segRaw.trim();
      if (/^(std::)?endl$/.test(seg)) {
        text += '\n';
      } else {
        const v = evalValue(seg, env);
        if (v !== null) text += String(v);
      }
    }
    pieces.push({ index: cm.index, text });
  }
  pieces.sort((a, b) => a.index - b.index);
  out = pieces.map((p) => p.text).join('');
  return out;
}

function simulateJava(content: string, stdin: string): string {
  const stdinNumbers = (stdin.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const env: Env = {};
  collectIntAssignments(content, env, stdinNumbers);
  let out = '';
  const re = /System\.out\.(println|print)\s*\((.*?)\)\s*;/gs;
  let m: RegExpExecArray | null;
  let guard = 0;
  while ((m = re.exec(content)) !== null && guard++ < 100) {
    const arg = (m[2] ?? '').trim();
    out += arg ? evalConcat(arg, env) : '';
    if (m[1] === 'println') out += '\n';
  }
  return out;
}

function simulatePython(content: string, stdin: string): string {
  const stdinNumbers = (stdin.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const env: Env = {};
  collectIntAssignments(content, env, stdinNumbers);
  let out = '';
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    const writeMatch = line.match(/^(?:sys\.)?stdout\.write\((.*)\)$/);
    if (writeMatch) {
      const v = evalValue(writeMatch[1] as string, env);
      if (v !== null) out += String(v);
      continue;
    }
    const printMatch = line.match(/^print\((.*)\)\s*(?:#.*)?$/);
    if (printMatch) {
      const args = splitTopLevel(printMatch[1] as string, ',').filter((a) => a.trim() !== '');
      const rendered = args.map((arg) => {
        // strip trailing kwarg-looking pieces (sep=, end=)
        if (/^(sep|end|file|flush)\s*=/.test(arg.trim())) return null;
        const v = evalValue(arg, env);
        return v === null ? '' : String(v);
      }).filter((v) => v !== null);
      const endKw = args.find((a) => /^\s*end\s*=/.test(a));
      const endVal = endKw ? evalValue(endKw.slice(endKw.indexOf('=') + 1), env) : null;
      out += rendered.join(' ') + (endVal === null ? '\n' : String(endVal));
    }
  }
  return out;
}

export interface SimulatedRun {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export function simulateRun(filePath: string, content: string, stdin: string): SimulatedRun {
  const lang = languageForPath(filePath);
  try {
    const stdout =
      lang === 'python'
        ? simulatePython(content, stdin)
        : lang === 'java'
          ? simulateJava(content, stdin)
          : simulateCppLike(content, stdin);
    return { stdout, stderr: '', exitCode: 0 };
  } catch {
    return { stdout: '', stderr: '', exitCode: 0 };
  }
}

// ---------------------------------------------------------------------------
// Lightweight compile checks for the preview (real checks run in Electron)
// ---------------------------------------------------------------------------

export interface SimulatedDiagnosticLine {
  line: number;
  column: number;
  severity: 'error';
  message: string;
}

function stripStringsAndComments(content: string): string {
  return content
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/\/\/.*$/gm, '')
    .replace(/#.*$/gm, '');
}

export function findMissingSemicolon(content: string, language: string): SimulatedDiagnosticLine | null {
  if (language === 'python') return null;
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] as string;
    const line = raw.trim();
    if (!line || line.startsWith('//') || line.startsWith('*')) continue;
    const looksLikeStatement =
      /^cout\b/.test(line) ||
      /^std::cout\b/.test(line) ||
      /^System\.out\.print/.test(line) ||
      /^return\b/.test(line);
    if (!looksLikeStatement) continue;
    if (/[;{}]$/.test(line) || /<<\s*$/.test(line) || /\+\s*$/.test(line) || /\(\s*$/.test(line)) continue;
    const next = lines.slice(i + 1).find((l) => l.trim() !== '');
    if (!next) continue;
    const prev = lines[i - 1]?.trim().endsWith('+') || lines[i - 1]?.trim().endsWith('<<');
    if (prev) continue;
    return {
      line: i + 1,
      column: (raw.match(/^\s*/)?.[0].length ?? 0) + 1,
      severity: 'error',
      message: language === 'java' ? "';' expected" : "expected ';' before next statement",
    };
  }
  return null;
}

export function findUnbalancedParen(content: string): SimulatedDiagnosticLine | null {
  const stripped = stripStringsAndComments(content);
  const stack: { ch: string; line: number }[] = [];
  const matching: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const lines = stripped.split(/\r?\n/);
  for (let li = 0; li < lines.length; li++) {
    for (const ch of lines[li] as string) {
      if ('([{'.includes(ch)) stack.push({ ch, line: li + 1 });
      else if (')]}'.includes(ch)) {
        const top = stack.pop();
        if (!top || top.ch !== matching[ch]) {
          return { line: li + 1, column: 1, severity: 'error', message: `SyntaxError: unmatched '${ch}'` };
        }
      }
    }
  }
  if (stack.length) {
    const open = stack[stack.length - 1] as { ch: string; line: number };
    return { line: open.line, column: 1, severity: 'error', message: `SyntaxError: '${open.ch}' was never closed` };
  }
  return null;
}

export interface SimulatedCompile {
  ok: boolean;
  /** Raw compiler-style text (fed through the real error parser). */
  rawText: string;
}

export function simulateCompile(filePath: string, content: string): SimulatedCompile {
  const lang = languageForPath(filePath);
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath;

  if (lang === 'python') {
    const bad = findUnbalancedParen(content);
    if (bad) {
      const lineText = content.split(/\r?\n/)[bad.line - 1] ?? '';
      return {
        ok: false,
        rawText: [
          'Traceback (most recent call last):',
          `  File "${fileName}", line ${bad.line}, in <module>`,
          `    ${lineText.trim()}`,
          bad.message,
        ].join('\n'),
      };
    }
    return { ok: true, rawText: '' };
  }

  const semi = findMissingSemicolon(content, lang);
  if (semi) {
    const prefix = lang === 'java' ? 'error' : 'error';
    return { ok: false, rawText: `${fileName}:${semi.line}:${semi.column}: ${prefix}: ${semi.message}` };
  }
  const paren = findUnbalancedParen(content);
  if (paren) {
    return { ok: false, rawText: `${fileName}:${paren.line}:${paren.column}: error: ${paren.message.replace(/^SyntaxError:\s*/, '')}` };
  }
  return { ok: true, rawText: '' };
}
