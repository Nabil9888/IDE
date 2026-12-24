import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eraser,
  FlaskConical,
  Hammer,
  Info,
  Loader2,
  Play,
  Send,
  Square,
  Terminal,
  XCircle,
  GripHorizontal,
} from 'lucide-react';
import type { BottomTabId, ConsoleLine } from '../store/useIdeStore';
import { useIdeStore } from '../store/useIdeStore';
import { THEMES } from '../utils/theme';
import { getApi } from '../services/bridge';
import TestLens from './TestLens';

function useDragResize(): (e: React.MouseEvent) => void {
  const setBottomHeight = useIdeStore((s) => s.setBottomHeight);
  return (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = useIdeStore.getState().bottomHeight;
    const onMove = (ev: MouseEvent) => setBottomHeight(startH + (startY - ev.clientY));
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };
}

function ProblemsPanel() {
  const diagnostics = useIdeStore((s) => s.diagnostics);
  const buildTask = useIdeStore((s) => s.buildTask);
  const jumpToDiagnostic = useIdeStore((s) => s.jumpToDiagnostic);
  const settings = useIdeStore((s) => s.settings);
  const tokens = THEMES[settings.theme];

  if (!diagnostics.length) {
    return (
      <div className={`flex h-full items-center justify-center gap-2 text-sm ${tokens.muted}`}>
        <CheckCircle2 size={16} className="text-emerald-400" />
        No problems detected
        <span className={tokens.faint}>— press Ctrl+Shift+B to build</span>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto py-1">
      {buildTask && (
        <div className={`px-3 py-1 font-mono text-[11px] ${tokens.faint}`}>
          from last build: {buildTask.command} (exit {buildTask.exitCode ?? '?'}, {buildTask.durationMs} ms)
        </div>
      )}
      {diagnostics.map((d) => (
        <button
          key={d.id}
          onClick={() => void jumpToDiagnostic(d)}
          className={`flex w-full items-start gap-2 px-3 py-1 text-left ${tokens.hover}`}
          title="Open file at this line"
        >
          {d.severity === 'error' ? (
            <XCircle size={14} className="mt-0.5 shrink-0 text-red-400" />
          ) : d.severity === 'warning' ? (
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-400" />
          ) : (
            <Info size={14} className="mt-0.5 shrink-0 text-sky-400" />
          )}
          <span className={`min-w-0 flex-1 truncate text-xs ${tokens.text}`}>{d.message}</span>
          <span className={`shrink-0 font-mono text-[11px] ${tokens.muted}`}>
            {d.fileName ?? d.filePath ?? ''}{d.line ? `:${d.line}` : ''}{d.column ? `:${d.column}` : ''}
          </span>
          <span className={`shrink-0 rounded px-1.5 py-px font-mono text-[10px] ${tokens.panelAltBg} ${tokens.muted}`}>{d.source}</span>
        </button>
      ))}
    </div>
  );
}

function BuildOutputPanel() {
  const buildTask = useIdeStore((s) => s.buildTask);
  const buildLog = useIdeStore((s) => s.buildLog);
  const building = useIdeStore((s) => s.building);
  const settings = useIdeStore((s) => s.settings);
  const tokens = THEMES[settings.theme];
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight });
  }, [buildLog.length, building]);

  if (!buildTask && !building) {
    return (
      <div className={`flex h-full items-center justify-center gap-2 text-sm ${tokens.muted}`}>
        <Hammer size={15} className={tokens.faint} /> No build yet — Ctrl+Shift+B compiles the active file with its language toolchain.
      </div>
    );
  }

  return (
    <div ref={ref} className="h-full overflow-y-auto px-3 py-2 font-mono text-xs leading-relaxed">
      {building && <div className={`flex items-center gap-2 ${tokens.muted}`}><Loader2 size={13} className="animate-spin" /> Building…</div>}
      {buildTask && (
        <div className={`${tokens.faint}`}>
          $ {buildTask.command} {buildTask.args.join(' ')}
        </div>
      )}
      {buildTask?.stdout ? <pre className={`whitespace-pre-wrap break-words ${tokens.text}`}>{buildTask.stdout}</pre> : null}
      {buildTask?.stderr ? <pre className="whitespace-pre-wrap break-words text-red-300">{buildTask.stderr}</pre> : null}
      {buildLog.filter((l) => l.stream === 'system').map((l) => (
        <div key={l.id} className={l.text.startsWith('✓') ? 'text-emerald-400' : l.text.startsWith('✗') || l.text.startsWith('⏱') ? 'text-red-400' : tokens.muted}>
          {l.text}
        </div>
      ))}
    </div>
  );
}

function lineClass(line: ConsoleLine): string {
  switch (line.stream) {
    case 'stderr': return 'text-red-300';
    case 'stdin': return 'text-cyan-300';
    case 'system': return 'text-zinc-500 italic';
    default: return '';
  }
}

function ConsolePanel() {
  const consoleLines = useIdeStore((s) => s.consoleLines);
  const running = useIdeStore((s) => s.running);
  const interactiveRunId = useIdeStore((s) => s.interactiveRunId);
  const activeTab = useIdeStore((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const runActive = useIdeStore((s) => s.runActive);
  const startInteractive = useIdeStore((s) => s.startInteractive);
  const stopRun = useIdeStore((s) => s.stopRun);
  const writeStdin = useIdeStore((s) => s.writeStdin);
  const settings = useIdeStore((s) => s.settings);
  const tokens = THEMES[settings.theme];

  const [stdinText, setStdinText] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [consoleLines.length]);

  const send = () => {
    if (!stdinText) return;
    void writeStdin(stdinText);
    setStdinText('');
  };

  return (
    <div className="flex h-full flex-col">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-xs leading-relaxed">
        {!consoleLines.length && (
          <div className={tokens.faint}>
            {getApi().platform === 'web'
              ? 'Console ready (web preview simulator).'
              : 'Console ready — Run (Ctrl+Enter) executes the active file; Interactive keeps stdin open.'}
          </div>
        )}
        {consoleLines.map((line) => (
          <div key={line.id} className={`whitespace-pre-wrap break-words ${lineClass(line)} ${line.stream === 'stdout' ? tokens.text : ''}`}>
            {line.stream === 'stdin' ? <span className="text-cyan-500">&gt; </span> : null}
            {line.text}
          </div>
        ))}
        {running && !interactiveRunId && (
          <div className={`flex items-center gap-2 ${tokens.muted}`}><Loader2 size={12} className="animate-spin" /> Running…</div>
        )}
      </div>
      <div className={`flex items-center gap-2 border-t px-2 py-1.5 ${tokens.border}`}>
        {running ? (
          <>
            <input
              value={stdinText}
              disabled={!interactiveRunId}
              onChange={(e) => setStdinText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') send(); }}
              placeholder={interactiveRunId ? 'Type stdin + Enter to send to the running program…' : 'Program is running (one-shot mode has no live stdin — use Interactive)'}
              className={`min-w-0 flex-1 rounded border px-2 py-1 font-mono text-xs outline-none ${tokens.border} ${tokens.inputBg} ${tokens.text} disabled:opacity-50`}
            />
            <button disabled={!interactiveRunId} onClick={send} className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium ${tokens.accent} disabled:opacity-50`}>
              <Send size={12} /> Send
            </button>
            <button onClick={() => void stopRun()} className="inline-flex items-center gap-1 rounded bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-500">
              <Square size={12} /> Stop
            </button>
          </>
        ) : (
          <>
            <button
              disabled={!activeTab}
              onClick={() => void runActive()}
              title="Compile (if needed) and run with empty stdin, collecting output (Ctrl+Enter)"
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium ${activeTab ? tokens.accent : `${tokens.muted} cursor-not-allowed`}`}
            >
              <Play size={13} /> Run {activeTab ? activeTab.fileName : ''}
            </button>
            <button
              disabled={!activeTab}
              onClick={() => void startInteractive()}
              title="Compile and run with a live stdin/console you can type into"
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium ${tokens.border} ${tokens.text} ${tokens.hover} disabled:opacity-50`}
            >
              <Terminal size={13} /> Interactive Console
            </button>
            <span className={`text-[11px] ${tokens.faint}`}>Timeout guard kills infinite loops automatically.</span>
          </>
        )}
      </div>
    </div>
  );
}

export default function BottomPanel() {
  const bottomTab = useIdeStore((s) => s.bottomTab);
  const bottomHeight = useIdeStore((s) => s.bottomHeight);
  const setBottomTab = useIdeStore((s) => s.setBottomTab);
  const diagnostics = useIdeStore((s) => s.diagnostics);
  const testResults = useIdeStore((s) => s.testResults);
  const clearConsole = useIdeStore((s) => s.clearConsole);
  const settings = useIdeStore((s) => s.settings);
  const tokens = THEMES[settings.theme];
  const startDrag = useDragResize();

  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.filter((d) => d.severity === 'warning').length;
  const passed = testResults.filter((r) => r.status === 'passed').length;

  const tabs: { id: BottomTabId; label: string; icon: React.ReactNode; badge?: string; badgeClass?: string }[] = [
    {
      id: 'problems',
      label: 'Problems',
      icon: <AlertTriangle size={13} />,
      badge: diagnostics.length ? (errors ? `${errors} error${errors > 1 ? 's' : ''}` : `${warnings} warning${warnings > 1 ? 's' : ''}`) : undefined,
      badgeClass: errors ? 'bg-red-500/20 text-red-300' : 'bg-amber-500/20 text-amber-300',
    },
    { id: 'output', label: 'Build Output', icon: <Hammer size={13} /> },
    { id: 'console', label: 'Console', icon: <Terminal size={13} /> },
    {
      id: 'tests',
      label: 'Test Cases · Error Lens',
      icon: <FlaskConical size={13} />,
      badge: testResults.length ? `${passed}/${testResults.length} passed` : undefined,
      badgeClass: passed === testResults.length ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300',
    },
  ];

  return (
    <section className={`flex shrink-0 flex-col border-t ${tokens.border} ${tokens.panelBg}`} style={{ height: bottomHeight }}>
      <div
        className={`flex h-1.5 cursor-row-resize items-center justify-center ${tokens.hover}`}
        onMouseDown={startDrag}
        title="Drag to resize panel"
      >
        <GripHorizontal size={14} className={tokens.faint} />
      </div>
      <div className={`flex items-center gap-1 border-b px-2 ${tokens.border}`}>
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setBottomTab(t.id)}
            className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-xs font-medium ${
              bottomTab === t.id ? `border-cyan-400 ${tokens.text}` : `border-transparent ${tokens.muted} ${tokens.hover}`
            }`}
          >
            {t.icon}
            {t.label}
            {t.badge && <span className={`rounded-full px-1.5 py-px text-[10px] font-semibold ${t.badgeClass}`}>{t.badge}</span>}
          </button>
        ))}
        <button
          title="Clear console & build output"
          onClick={clearConsole}
          className={`ml-auto rounded p-1 ${tokens.hover} ${tokens.muted}`}
        >
          <Eraser size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1">
        {bottomTab === 'problems' && <ProblemsPanel />}
        {bottomTab === 'output' && <BuildOutputPanel />}
        {bottomTab === 'console' && <ConsolePanel />}
        {bottomTab === 'tests' && <TestLens />}
      </div>
    </section>
  );
}
