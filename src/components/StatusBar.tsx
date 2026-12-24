import { Check, FlaskConical, GitBranch, X } from 'lucide-react';
import { useIdeStore } from '../store/useIdeStore';
import { THEMES } from '../utils/theme';
import { getApi } from '../services/bridge';

const LANG_LABEL: Record<string, string> = {
  c: 'C',
  cpp: 'C++',
  java: 'Java',
  python: 'Python',
  unknown: 'Plain Text',
};

export default function StatusBar() {
  const workspaceName = useIdeStore((s) => s.workspaceName);
  const activeTab = useIdeStore((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const diagnostics = useIdeStore((s) => s.diagnostics);
  const cursor = useIdeStore((s) => s.cursor);
  const toolchain = useIdeStore((s) => s.toolchain);
  const testResults = useIdeStore((s) => s.testResults);
  const lastExecution = useIdeStore((s) => s.lastExecution);
  const running = useIdeStore((s) => s.running);
  const setBottomTab = useIdeStore((s) => s.setBottomTab);
  const settings = useIdeStore((s) => s.settings);
  const tokens = THEMES[settings.theme];

  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.filter((d) => d.severity === 'warning').length;
  const passed = testResults.filter((r) => r.status === 'passed').length;
  const isWeb = getApi().platform === 'web';

  return (
    <footer className={`flex h-7 shrink-0 items-center gap-3 overflow-x-auto border-t px-3 font-mono text-[11px] whitespace-nowrap ${tokens.border} ${tokens.panelBg} ${tokens.muted}`}>
      <span className="inline-flex items-center gap-1">
        <GitBranch size={11} /> {workspaceName || 'no workspace'}
      </span>
      {running && <span className="aether-running text-emerald-400">▶ running…</span>}
      <button
        className={errors ? 'text-red-400' : tokens.muted}
        onClick={() => setBottomTab('problems')}
        title="Open Problems panel"
      >
        ✗ {errors}
      </button>
      <button
        className={warnings ? 'text-amber-400' : tokens.muted}
        onClick={() => setBottomTab('problems')}
        title="Open Problems panel"
      >
        ⚠ {warnings}
      </button>
      {testResults.length > 0 && (
        <button
          className={`inline-flex items-center gap-1 ${passed === testResults.length ? 'text-emerald-400' : 'text-red-400'}`}
          onClick={() => setBottomTab('tests')}
          title="Open Test Lens"
        >
          <FlaskConical size={11} /> {passed}/{testResults.length}
        </button>
      )}
      {lastExecution && (
        <span title={`${lastExecution.command} ${lastExecution.args.join(' ')}`}>
          exit {lastExecution.exitCode ?? 'null'} · {lastExecution.durationMs} ms
        </span>
      )}
      <div className="ml-auto flex items-center gap-3">
        {isWeb ? (
          <span className="text-cyan-400" title="Python runs in-browser via Pyodide; the desktop app adds gcc/g++/javac">
            browser workspace · CPython (Pyodide)
          </span>
        ) : toolchain ? (
          <span className="flex items-center gap-2">
            {(['c', 'cpp', 'java', 'python'] as const).map((lang) => {
              const st = toolchain[lang];
              const label = lang === 'cpp' ? 'g++' : lang === 'python' ? 'python' : st?.command ?? lang;
              return (
                <span
                  key={lang}
                  title={st?.available ? `${label}: ${st.version ?? 'available'}` : st?.note ?? `${label} not found`}
                  className={st?.available ? 'inline-flex items-center gap-0.5 text-emerald-400' : 'inline-flex items-center gap-0.5 text-red-400'}
                >
                  {st?.available ? <Check size={11} /> : <X size={11} />} {label}
                </span>
              );
            })}
          </span>
        ) : null}
        <span>{LANG_LABEL[activeTab?.language ?? 'unknown']}</span>
        <span title="File encoding">UTF-8</span>
        <span>Ln {cursor.line}, Col {cursor.column}</span>
        <span className="capitalize">{settings.theme}</span>
      </div>
    </footer>
  );
}
