/**
 * Integration smoke test for the Electron main-process pipeline.
 *
 * Requires `npm run build:electron` first. Uses the real system compilers
 * (gcc/g++/python3 when present) to prove: compile -> run -> test-case diff
 * -> structured diagnostics, end to end, without launching Electron.
 *
 *   npm run build:electron && npm run smoke
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const runner = await import(path.join(root, 'dist-electron/electron/processRunner.js'));
const parser = await import(path.join(root, 'dist-electron/shared/errorParser.js'));
const types = await import(path.join(root, 'dist-electron/shared/types.js'));

let failures = 0;
function check(label, cond, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
}

const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'aether-smoke-'));
try {
  // --- C++ happy path + test lens -------------------------------------------
  const cppPath = path.join(ws, 'main.cpp');
  await fs.writeFile(cppPath, [
    '#include <iostream>',
    'using namespace std;',
    'int main() {',
    '    int a = 2, b = 3;',
    '    cout << "Hello, AetherIDE!" << endl;',
    '    cout << "Sum: " << (a + b) << endl;',
    '    return 0;',
    '}',
    '',
  ].join('\n'));

  const build = await runner.compileFile({ filePath: cppPath, workspaceRoot: ws, flags: ['-std=c++17'] });
  check('g++ compiles main.cpp', build.status === 'success', `${build.command} exit=${build.exitCode} ${build.stderr.trim()}`);

  const run = await runner.runFile({ filePath: cppPath, workspaceRoot: ws, stdin: '' });
  check(
    'compiled binary runs with UTF-8 stdout',
    run.stdout === 'Hello, AetherIDE!\nSum: 5\n',
    JSON.stringify(run.stdout),
  );
  check('execution is timed (durationMs > 0)', run.durationMs > 0, `${run.durationMs} ms`);

  const results = await runner.runAgainstTestCases(cppPath, ws, [
    types.makeTestCase({ name: 'match', expectedStdout: 'Hello, AetherIDE!\nSum: 5\n' }, 0),
    types.makeTestCase({ name: 'mismatch', expectedStdout: 'Hello, AetherIDE!\nSum: 6\n' }, 1),
  ], ['-std=c++17']);
  check('test lens passes the matching case', results[0].status === 'passed', results[0].status);
  check('test lens fails the mismatched case', results[1].status === 'failed', results[1].status);
  check(
    'test lens diff marks the wrong line',
    results[1].diff.some((l) => l.type === 'delete') && results[1].diff.some((l) => l.type === 'insert'),
  );

  // --- C++ broken path -> structured diagnostics ----------------------------
  const brokenPath = path.join(ws, 'broken.cpp');
  await fs.writeFile(brokenPath, [
    '#include <iostream>',
    'using namespace std;',
    'int main() {',
    '    int a = 2;',
    '    cout << a',
    '    return 0;',
    '}',
    '',
  ].join('\n'));
  const badBuild = await runner.compileFile({ filePath: brokenPath, workspaceRoot: ws, flags: ['-std=c++17'] });
  check('broken.cpp fails to build', badBuild.status === 'failed');
  check(
    'error line parsed from gcc output',
    badBuild.diagnostics.some((d) => d.fileName === 'broken.cpp' && d.line === 5 && d.severity === 'error'),
    badBuild.diagnostics.map((d) => `${d.fileName}:${d.line}:${d.column} ${d.message}`).join(' | '),
  );

  // --- Python runtime error -> traceback diagnostics ------------------------
  const pyPath = path.join(ws, 'app.py');
  await fs.writeFile(pyPath, 'print("start")\nprint(1 / 0)\n');
  const pyRun = await runner.runFile({ filePath: pyPath, workspaceRoot: ws, stdin: '' });
  check('python runtime error exits non-zero', pyRun.exitCode !== 0 && pyRun.exitCode !== null, `exit=${pyRun.exitCode}`);
  check(
    'traceback parsed to app.py:2',
    pyRun.diagnostics.some((d) => d.fileName === 'app.py' && d.line === 2 && d.message.startsWith('ZeroDivisionError')),
    pyRun.diagnostics.map((d) => d.message).join(' | '),
  );

  // --- stdin piping ----------------------------------------------------------
  const echoPath = path.join(ws, 'echo.py');
  await fs.writeFile(echoPath, 'a = int(input())\nb = int(input())\nprint(a + b)\n');
  const echoRun = await runner.runFile({ filePath: echoPath, workspaceRoot: ws, stdin: '40\n2\n' });
  check('stdin is piped to the program', echoRun.stdout.trim() === '42', JSON.stringify(echoRun.stdout));

  // --- parser unit spot-check via built module ------------------------------
  const parsed = parser.parseDiagnostics('Main.java:10: error: cannot find symbol', 'java', '/ws/Main.java');
  check('javac line parsed by built module', parsed.length === 1 && parsed[0].line === 10);
} finally {
  await fs.rm(ws, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} smoke check(s) FAILED` : '\nAll smoke checks passed.');
process.exit(failures ? 1 : 0);
