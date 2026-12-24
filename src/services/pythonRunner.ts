/**
 * Real CPython execution in the browser via Pyodide (WASM).
 *
 * Used only by the browser adapter when there is no Electron main process to
 * spawn a local `python3`. The first Python run downloads the Pyodide
 * runtime from the jsDelivr CDN (~10 MB, then cached by the browser); every
 * failure path returns `null` so the caller can fall back gracefully.
 *
 * User code runs under a small harness that redirects stdin/stdout/stderr
 * in Python itself — no reliance on Pyodide's stdin host API — and formats
 * tracebacks with the standard `traceback` module, which the shared error
 * parser already understands.
 */

const PYODIDE_VERSION = 'v0.26.4';
const PYODIDE_INDEX_URL = `https://cdn.jsdelivr.net/pyodide/${PYODIDE_VERSION}/full/`;

type PyodideInstance = {
  globals: { set: (name: string, value: unknown) => void; get: (name: string) => unknown };
  runPython: (code: string) => unknown;
  runPythonAsync?: (code: string) => Promise<unknown>;
};

let instancePromise: Promise<PyodideInstance | null> | null = null;

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${url}`));
    document.head.appendChild(script);
  });
}

export function loadPyodideRuntime(): Promise<PyodideInstance | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (!instancePromise) {
    instancePromise = (async () => {
      try {
        const w = window as unknown as { loadPyodide?: (opts: { indexURL: string }) => Promise<PyodideInstance> };
        if (!w.loadPyodide) {
          await loadScript(`${PYODIDE_INDEX_URL}pyodide.js`);
        }
        if (!w.loadPyodide) return null;
        return await w.loadPyodide({ indexURL: PYODIDE_INDEX_URL });
      } catch {
        instancePromise = null; // allow a later retry
        return null;
      }
    })();
  }
  return instancePromise;
}

const RUN_HARNESS = `
import sys, io, traceback
_out = io.StringIO()
_err = io.StringIO()
_old_out, _old_err, _old_in = sys.stdout, sys.stderr, sys.stdin
sys.stdout, sys.stderr, sys.stdin = _out, _err, io.StringIO(__aether_stdin)
__aether_exit = 0
try:
    exec(compile(__aether_code, __aether_file, 'exec'), {'__name__': '__main__', '__file__': __aether_file})
except SystemExit as _e:
    __aether_exit = _e.code if isinstance(_e.code, int) else (0 if _e.code is None else 1)
except BaseException:
    traceback.print_exc(file=_err)
    __aether_exit = 1
finally:
    sys.stdout, sys.stderr, sys.stdin = _old_out, _old_err, _old_in
__aether_out = _out.getvalue()
__aether_err = _err.getvalue()
`;

const CHECK_HARNESS = `
import traceback
try:
    compile(__aether_code, __aether_file, 'exec')
    __aether_ok = True
    __aether_err = ''
except BaseException:
    __aether_ok = False
    __aether_err = traceback.format_exc()
`;

export interface PythonRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/** Execute Python source with piped stdin. Returns null when Pyodide is unavailable. */
export async function runPythonInBrowser(
  content: string,
  stdin: string,
  fileName: string,
): Promise<PythonRunResult | null> {
  const py = await loadPyodideRuntime();
  if (!py) return null;
  try {
    py.globals.set('__aether_code', content);
    py.globals.set('__aether_stdin', stdin);
    py.globals.set('__aether_file', fileName);
    if (py.runPythonAsync) await py.runPythonAsync(RUN_HARNESS);
    else py.runPython(RUN_HARNESS);
    return {
      stdout: String(py.globals.get('__aether_out') ?? ''),
      stderr: String(py.globals.get('__aether_err') ?? ''),
      exitCode: Number(py.globals.get('__aether_exit') ?? 0),
    };
  } catch {
    return null;
  }
}

/** Real `compile()` syntax check. Returns {ok, rawText} or null when unavailable. */
export async function checkPythonSyntaxInBrowser(
  content: string,
  fileName: string,
): Promise<{ ok: boolean; rawText: string } | null> {
  const py = await loadPyodideRuntime();
  if (!py) return null;
  try {
    py.globals.set('__aether_code', content);
    py.globals.set('__aether_file', fileName);
    if (py.runPythonAsync) await py.runPythonAsync(CHECK_HARNESS);
    else py.runPython(CHECK_HARNESS);
    return {
      ok: Boolean(py.globals.get('__aether_ok')),
      rawText: String(py.globals.get('__aether_err') ?? ''),
    };
  } catch {
    return null;
  }
}
