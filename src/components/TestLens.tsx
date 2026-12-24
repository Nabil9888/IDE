import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FlaskConical,
  Loader2,
  Play,
  Plus,
  Timer,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { TestCaseResult } from '../../shared/types';
import { diffLines } from '../../shared/diff';
import { useIdeStore } from '../store/useIdeStore';
import { THEMES } from '../utils/theme';
import { getApi } from '../services/bridge';

/**
 * Side-by-side Expected vs Actual diff for one test result.
 * Rows come from the shared LCS diff: equal lines align, deletions only
 * exist on the Expected side, insertions only on the Actual side.
 */
function DiffView({ result }: { result: TestCaseResult }) {
  const settings = useIdeStore((s) => s.settings);
  const tokens = THEMES[settings.theme];
  const lines = useMemo(
    () =>
      result.diff?.length
        ? result.diff
        : diffLines(result.expectedStdout, result.actualStdout),
    [result],
  );

  if (!lines.length) {
    return (
      <div className={`px-3 py-2 font-mono text-xs ${tokens.faint}`}>
        (no output lines — expected and actual are both empty, or compilation failed; see diagnostics above if any)
      </div>
    );
  }

  return (
    <div className={`overflow-auto border-t ${tokens.border}`}>
      <div className="grid min-w-[520px] grid-cols-2 font-mono text-xs">
        <div className={`sticky top-0 border-b px-3 py-1 font-semibold ${tokens.border} bg-red-500/10 text-red-400`}>
          Expected {result.expectedExitCode !== 0 ? `(exit ${result.expectedExitCode})` : ''}
        </div>
        <div className={`sticky top-0 border-b border-l px-3 py-1 font-semibold ${tokens.border} bg-emerald-500/10 text-emerald-400`}>
          Actual {result.actualExitCode !== null && result.actualExitCode !== 0 ? `(exit ${result.actualExitCode})` : ''}
        </div>
        {lines.map((line, i) => {
          const expText = line.type === 'insert' ? '' : line.text;
          const actText = line.type === 'delete' ? '' : line.text;
          const expBg = line.type === 'delete' ? 'bg-red-500/15 text-red-300' : '';
          const actBg = line.type === 'insert' ? 'bg-emerald-500/15 text-emerald-300' : '';
          const emptyBg = tokens.panelAltBg;
          return (
            <div key={i} className="contents">
              <div className={`flex gap-2 px-2 py-px whitespace-pre-wrap break-all ${line.type === 'insert' ? emptyBg : expBg}`}>
                <span className={`w-7 shrink-0 text-right select-none ${tokens.faint}`}>
                  {line.expectedLine ?? '·'}
                </span>
                <span>{expText || ' '}</span>
              </div>
              <div className={`flex gap-2 border-l px-2 py-px whitespace-pre-wrap break-all ${tokens.border} ${line.type === 'delete' ? emptyBg : actBg}`}>
                <span className={`w-7 shrink-0 text-right select-none ${tokens.faint}`}>
                  {line.actualLine ?? '·'}
                </span>
                <span>{actText || ' '}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function statusChip(result: TestCaseResult) {
  switch (result.status) {
    case 'passed':
      return <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-400"><CheckCircle2 size={12} /> Passed</span>;
    case 'timeout':
      return <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-400"><Timer size={12} /> Timeout</span>;
    case 'error':
      return <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-red-400"><XCircle size={12} /> Error</span>;
    default:
      return <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-red-400"><CircleAlert size={12} /> Failed</span>;
  }
}

export default function TestLens() {
  const testCases = useIdeStore((s) => s.testCases);
  const testResults = useIdeStore((s) => s.testResults);
  const selectedTestId = useIdeStore((s) => s.selectedTestId);
  const testing = useIdeStore((s) => s.testing);
  const activeTab = useIdeStore((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const addTestCase = useIdeStore((s) => s.addTestCase);
  const updateTestCase = useIdeStore((s) => s.updateTestCase);
  const removeTestCase = useIdeStore((s) => s.removeTestCase);
  const setSelectedTestId = useIdeStore((s) => s.setSelectedTestId);
  const runTests = useIdeStore((s) => s.runTests);
  const jumpToDiagnostic = useIdeStore((s) => s.jumpToDiagnostic);
  const settings = useIdeStore((s) => s.settings);
  const tokens = THEMES[settings.theme];

  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const passedCount = testResults.filter((r) => r.status === 'passed').length;

  const toggle = (id: string) =>
    setExpanded((prev) => ({ ...prev, [id]: !(prev[id] ?? id === selectedTestId) }));

  const inputCls = `w-full rounded border px-2 py-1 font-mono text-xs outline-none ${tokens.border} ${tokens.inputBg} ${tokens.text}`;

  return (
    <div className="flex h-full min-h-0">
      {/* Left: editable test cases (persisted to .aetherconfig.json) */}
      <div className={`flex w-[340px] shrink-0 flex-col border-r ${tokens.border}`}>
        <div className={`flex items-center gap-2 border-b px-3 py-1.5 ${tokens.border}`}>
          <FlaskConical size={14} className="text-cyan-400" />
          <span className={`text-xs font-semibold ${tokens.text}`}>Test Cases</span>
          <span className={`text-[11px] ${tokens.faint}`}>saved to .aetherconfig.json</span>
          <button
            title="Add test case"
            onClick={addTestCase}
            className={`ml-auto rounded p-1 ${tokens.hover}`}
          >
            <Plus size={14} />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
          {testCases.map((tc, idx) => (
            <div key={tc.id} className={`rounded-lg border p-2 ${tokens.border} ${tokens.panelAltBg}`}>
              <div className="mb-1.5 flex items-center gap-1.5">
                <input
                  value={tc.name}
                  onChange={(e) => updateTestCase(tc.id, { name: e.target.value })}
                  className={`min-w-0 flex-1 rounded border px-1.5 py-0.5 text-xs font-medium outline-none ${tokens.border} ${tokens.inputBg} ${tokens.text}`}
                  aria-label={`Test ${idx + 1} name`}
                />
                <label className={`flex items-center gap-1 text-[10px] ${tokens.muted}`}>
                  exit
                  <input
                    type="number"
                    value={tc.expectedExitCode ?? 0}
                    onChange={(e) => updateTestCase(tc.id, { expectedExitCode: Number(e.target.value) })}
                    className={`w-12 rounded border px-1 py-0.5 text-center outline-none ${tokens.border} ${tokens.inputBg} ${tokens.text}`}
                  />
                </label>
                <button
                  title="Delete test case"
                  className={`rounded p-1 hover:bg-red-500/20 ${tokens.danger}`}
                  onClick={() => removeTestCase(tc.id)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <label className={`mb-0.5 block text-[10px] font-medium tracking-wide uppercase ${tokens.faint}`}>stdin</label>
              <textarea
                rows={2}
                value={tc.stdin}
                onChange={(e) => updateTestCase(tc.id, { stdin: e.target.value })}
                placeholder="(empty stdin)"
                className={`${inputCls} resize-y`}
              />
              <label className={`mt-1.5 mb-0.5 block text-[10px] font-medium tracking-wide uppercase ${tokens.faint}`}>expected stdout</label>
              <textarea
                rows={3}
                value={tc.expectedStdout}
                onChange={(e) => updateTestCase(tc.id, { expectedStdout: e.target.value })}
                placeholder={"Hello, AetherIDE!\\nSum: 5\\n"}
                className={`${inputCls} resize-y`}
              />
            </div>
          ))}
          {!testCases.length && (
            <p className={`px-1 py-3 text-center text-xs ${tokens.faint}`}>No test cases yet — add one above.</p>
          )}
        </div>
        <div className={`border-t p-2 ${tokens.border}`}>
          <button
            disabled={testing || !activeTab || !testCases.length}
            onClick={() => void runTests()}
            title={activeTab ? `Compile ${activeTab.fileName} once, then run every case` : 'Open a source file first'}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {testing ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            {testing ? 'Running test cases…' : `Run Tests${activeTab ? ` — ${activeTab.fileName}` : ''}`}
          </button>
          {getApi().platform === 'web' && (
            <p className={`mt-1.5 text-center text-[10px] leading-snug ${tokens.faint}`}>
              Python runs on a real CPython in your browser (Pyodide, loads on first run). C/C++/Java compile natively in the desktop app.
            </p>
          )}
        </div>
      </div>

      {/* Right: results + Expected vs Actual diff */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className={`flex items-center gap-2 border-b px-3 py-1.5 ${tokens.border}`}>
          <span className={`text-xs font-semibold ${tokens.text}`}>Live Execution Results</span>
          {testResults.length > 0 && (
            <span className={`text-xs ${passedCount === testResults.length ? tokens.success : tokens.warning}`}>
              {passedCount}/{testResults.length} passed
              {testResults.length ? ` · ${Math.round(testResults.reduce((a, r) => a + r.durationMs, 0) / testResults.length)} ms avg` : ''}
            </span>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!testResults.length ? (
            <div className={`flex h-full flex-col items-center justify-center gap-2 px-6 text-center ${tokens.faint}`}>
              <FlaskConical size={28} />
              <p className="max-w-sm text-xs leading-relaxed">
                Press <strong>Run Tests</strong> to compile the active file once and execute it against
                every case above. Timing, exit code and a side-by-side Expected vs Actual diff appear here —
                beside your code, not in a separate tool.
              </p>
            </div>
          ) : (
            testResults.map((result) => {
              const open = expanded[result.testCaseId] ?? result.testCaseId === selectedTestId;
              return (
                <div key={result.testCaseId} className={`border-b ${tokens.border}`}>
                  <button
                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left ${tokens.hover}`}
                    onClick={() => {
                      setSelectedTestId(result.testCaseId);
                      toggle(result.testCaseId);
                    }}
                  >
                    {open ? <ChevronDown size={14} className={tokens.faint} /> : <ChevronRight size={14} className={tokens.faint} />}
                    {statusChip(result)}
                    <span className={`text-xs font-medium ${tokens.text}`}>{result.name}</span>
                    <span className={`ml-auto flex items-center gap-3 font-mono text-[11px] ${tokens.muted}`}>
                      <span title="Execution time"><Timer size={11} className="mr-1 inline" />{result.durationMs} ms</span>
                      <span>exit {result.actualExitCode ?? 'null'} / expected {result.expectedExitCode}</span>
                    </span>
                  </button>
                  {open && (
                    <div>
                      {result.diagnostics.length > 0 && (
                        <div className="space-y-1 px-3 py-2">
                          {result.diagnostics.map((d) => (
                            <button
                              key={d.id}
                              onClick={() => void jumpToDiagnostic(d)}
                              className={`block w-full rounded px-2 py-1 text-left font-mono text-[11px] hover:bg-red-500/10 ${d.severity === 'error' ? 'text-red-400' : 'text-amber-400'}`}
                            >
                              {d.fileName ?? ''}:{d.line ?? '?'}:{d.column ?? '?'} — {d.message} <span className={tokens.faint}>(click to jump)</span>
                            </button>
                          ))}
                        </div>
                      )}
                      <DiffView result={result} />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
