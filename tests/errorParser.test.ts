import { describe, expect, it } from 'vitest';
import {
  parseDiagnostics,
  parseGccLike,
  parseJavac,
  parsePython,
} from '../shared/errorParser';
import { diffLines, outputsMatch } from '../shared/diff';

describe('gcc/g++ parser', () => {
  it('parses file:line:col severity message', () => {
    const out = [
      "main.cpp:14:5: error: 'x' was not declared in this scope",
      'main.cpp:20:1: warning: unused variable [-Wunused-variable]',
      'main.cpp:3: note: candidate is: void f()',
    ].join('\n');
    const diags = parseGccLike(out, 'g++', '/ws/main.cpp', '/ws');
    expect(diags).toHaveLength(3);
    expect(diags[0]).toMatchObject({
      line: 14,
      column: 5,
      severity: 'error',
      fileName: 'main.cpp',
      source: 'g++',
    });
    expect(diags[0]?.message).toContain('was not declared');
    expect(diags[1]).toMatchObject({ severity: 'warning', code: '-Wunused-variable' });
    expect(diags[2]).toMatchObject({ severity: 'info' });
    expect(diags[0]?.filePath).toBe('/ws/main.cpp');
  });

  it('parses diagnostics without a column', () => {
    const diags = parseGccLike('app.c:7: error: expected declaration', 'gcc');
    expect(diags[0]).toMatchObject({ line: 7, severity: 'error' });
  });

  it('maps undefined-reference linker errors onto the fallback file', () => {
    const out = "/usr/bin/ld: main.o: in function `main': undefined reference to `helper'";
    const diags = parseGccLike(out, 'gcc', '/ws/main.c');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe('error');
    expect(diags[0]?.message).toContain('helper');
    expect(diags[0]?.fileName).toBe('main.c');
  });

  it('ignores prose without a severity word', () => {
    expect(parseGccLike('make: Leaving directory "/ws"', 'gcc')).toHaveLength(0);
  });
});

describe('javac parser', () => {
  it('parses file:line errors and skips caret lines', () => {
    const out = [
      'Main.java:10: error: cannot find symbol',
      '  symbol:   variable x',
      '  location: class Main',
      '    ^',
      'Main.java:12: warning: [deprecation] old() has been deprecated',
      '1 error',
      '1 warning',
    ].join('\n');
    const diags = parseJavac(out, '/ws/Main.java', '/ws');
    expect(diags).toHaveLength(2);
    expect(diags[0]).toMatchObject({ line: 10, severity: 'error', source: 'javac' });
    expect(diags[1]).toMatchObject({ line: 12, severity: 'warning' });
  });

  it('parses location-less errors against the fallback file', () => {
    const out = 'error: class Foo is public, should be declared in a file named Foo.java';
    const diags = parseJavac(out, '/ws/Foo.java');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('should be declared');
    expect(diags[0]?.fileName).toBe('Foo.java');
  });
});

describe('python parser', () => {
  it('parses a ZeroDivisionError traceback to the user frame', () => {
    const out = [
      'Traceback (most recent call last):',
      '  File "app.py", line 7, in <module>',
      '    print(1/0)',
      'ZeroDivisionError: division by zero',
    ].join('\n');
    const diags = parsePython(out, '/ws/app.py', '/ws');
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({
      line: 7,
      severity: 'error',
      source: 'python',
      fileName: 'app.py',
    });
    expect(diags[0]?.message).toBe('ZeroDivisionError: division by zero');
  });

  it('parses SyntaxError tracebacks', () => {
    const out = [
      'Traceback (most recent call last):',
      '  File "bad.py", line 3',
      '    print(',
      'SyntaxError: "(" was never closed',
    ].join('\n');
    const diags = parsePython(out, '/ws/bad.py');
    expect(diags[0]).toMatchObject({ line: 3, severity: 'error' });
    expect(diags[0]?.message).toContain('SyntaxError');
  });

  it('prefers the last user-code frame over stdlib frames', () => {
    const out = [
      'Traceback (most recent call last):',
      '  File "/usr/lib/python3.11/json/__init__.py", line 100, in loads',
      '  File "app.py", line 12, in <module>',
      '    data = json.loads(x)',
      "JSONDecodeError: Expecting value: line 1 column 1 (char 0)",
    ].join('\n');
    const diags = parsePython(out, '/ws/app.py');
    expect(diags[0]?.line).toBe(12);
    expect(diags[0]?.fileName).toBe('app.py');
  });
});

describe('dispatcher', () => {
  it('routes by language and returns [] for empty output', () => {
    expect(parseDiagnostics('', 'cpp')).toEqual([]);
    expect(parseDiagnostics('Main.java:1: error: boom', 'java')).toHaveLength(1);
    expect(parseDiagnostics('x.c:2:3: warning: hmm', 'c')[0]?.source).toBe('gcc');
  });

  it('deduplicates identical diagnostics', () => {
    const line = 'a.cpp:1:1: error: dup';
    expect(parseGccLike(`${line}\n${line}`, 'g++')).toHaveLength(1);
  });
});

describe('line diff', () => {
  it('produces equal/delete/insert lines', () => {
    const diff = diffLines('a\nb\nc\n', 'a\nx\nc\n');
    expect(diff.map((l) => l.type)).toEqual(['equal', 'delete', 'insert', 'equal']);
    expect(diff[1]).toMatchObject({ type: 'delete', text: 'b', expectedLine: 2 });
    expect(diff[2]).toMatchObject({ type: 'insert', text: 'x', actualLine: 2 });
    expect(outputsMatch('a\nb\n', 'a\nb')).toBe(true);
    expect(outputsMatch('a\n', 'b\n')).toBe(false);
  });

  it('ignores trailing whitespace and CRLF differences', () => {
    expect(outputsMatch('hello  \r\nworld\t\r\n', 'hello\nworld\n')).toBe(true);
  });
});
