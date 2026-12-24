import { useEffect, useRef, useState } from 'react';
import { Info, TriangleAlert, X, XCircle } from 'lucide-react';
import { useIdeStore } from './store/useIdeStore';
import { getApi } from './services/bridge';
import { THEMES } from './utils/theme';
import TitleBar from './components/TitleBar';
import FileExplorer from './components/FileExplorer';
import TabBar from './components/TabBar';
import EditorPane from './components/EditorPane';
import BottomPanel from './components/BottomPanel';
import StatusBar from './components/StatusBar';
import QuickOpen from './components/QuickOpen';
import SettingsPanel from './components/SettingsPanel';

function useSidebarResize(): (e: React.MouseEvent) => void {
  const setSidebarWidth = useIdeStore((s) => s.setSidebarWidth);
  return (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = useIdeStore.getState().sidebarWidth;
    const onMove = (ev: MouseEvent) => setSidebarWidth(startW + (ev.clientX - startX));
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };
}

export default function App() {
  const init = useIdeStore((s) => s.init);
  const workspaceRoot = useIdeStore((s) => s.workspaceRoot);
  const sidebarWidth = useIdeStore((s) => s.sidebarWidth);
  const settings = useIdeStore((s) => s.settings);
  const quickOpenOpen = useIdeStore((s) => s.quickOpenOpen);
  const settingsOpen = useIdeStore((s) => s.settingsOpen);
  const statusMessage = useIdeStore((s) => s.statusMessage);
  const clearStatus = useIdeStore((s) => s.clearStatus);
  const tokens = THEMES[settings.theme];
  const startSidebarDrag = useSidebarResize();

  const initialized = useRef(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const isWeb = getApi().platform === 'web';

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    void init();
  }, [init]);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);

  // Auto-dismiss toast after 6s.
  useEffect(() => {
    if (!statusMessage) return;
    const t = setTimeout(clearStatus, 6000);
    return () => clearTimeout(t);
  }, [statusMessage, clearStatus]);

  // Global shortcuts. Capture phase so Ctrl+P wins over Monaco's own
  // quick-open; events originating inside Monaco are left to the editor's
  // own command bindings (save/build/run) to avoid double-execution.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const state = useIdeStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      const inEditor = (e.target as HTMLElement | null)?.closest?.('.monaco-editor');
      if (e.key === 'Escape') {
        if (state.quickOpenOpen) state.setQuickOpenOpen(false);
        else if (state.settingsOpen) state.setSettingsOpen(false);
        return;
      }
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'p') {
        e.preventDefault();
        e.stopPropagation();
        state.setQuickOpenOpen(true);
      } else if (key === 's' && !inEditor) {
        e.preventDefault();
        void state.saveTab();
      } else if (key === 'w' && !inEditor) {
        e.preventDefault();
        const tab = state.tabs.find((t) => t.id === state.activeTabId);
        if (tab) {
          if (tab.dirty && !window.confirm(`"${tab.fileName}" has unsaved changes. Close without saving?`)) return;
          state.closeTab(tab.id);
        }
      } else if (key === 'b' && e.shiftKey && !inEditor) {
        e.preventDefault();
        void state.buildActive();
      } else if (key === 't' && e.shiftKey && !inEditor) {
        e.preventDefault();
        void state.runTests();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  return (
    <div className={`flex h-screen flex-col overflow-hidden ${tokens.appBg} ${tokens.text}`}>
      {isWeb && !bannerDismissed && (
        <div className="flex shrink-0 items-center gap-2 bg-cyan-950 px-3 py-1.5 text-xs text-cyan-200">
          <Info size={13} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            Web preview of AetherIDE — demo workspace with a literal-output simulator. The Electron desktop app
            runs real <span className="font-mono">gcc · g++ · javac · python</span> via secure IPC.
          </span>
          <button onClick={() => setBannerDismissed(true)} className="shrink-0 rounded p-0.5 hover:bg-cyan-800" title="Dismiss">
            <X size={13} />
          </button>
        </div>
      )}

      <TitleBar />

      <div className="flex min-h-0 flex-1">
        {workspaceRoot && (
          <>
            <aside className={`shrink-0 overflow-hidden border-r ${tokens.border}`} style={{ width: sidebarWidth }}>
              <FileExplorer />
            </aside>
            <div
              className={`w-1 shrink-0 cursor-col-resize ${tokens.hover}`}
              onMouseDown={startSidebarDrag}
              title="Drag to resize explorer"
            />
          </>
        )}

        <main className="flex min-w-0 flex-1 flex-col">
          <TabBar />
          <div className={`relative min-h-0 flex-1 ${tokens.editorBg}`}>
            <EditorPane />
          </div>
          {workspaceRoot && <BottomPanel />}
        </main>
      </div>

      <StatusBar />

      {quickOpenOpen && <QuickOpen />}
      {settingsOpen && <SettingsPanel />}

      {statusMessage && (
        <button
          key={statusMessage.ts}
          onClick={clearStatus}
          className={`aether-overlay fixed bottom-10 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm shadow-2xl ${
            statusMessage.kind === 'error'
              ? 'border-red-500/40 bg-red-950 text-red-200'
              : statusMessage.kind === 'success'
                ? 'border-emerald-500/40 bg-emerald-950 text-emerald-200'
                : `${tokens.border} ${tokens.panelAltBg} ${tokens.text}`
          }`}
          title="Dismiss"
        >
          {statusMessage.kind === 'error' ? (
            <XCircle size={16} className="shrink-0 text-red-400" />
          ) : (
            <TriangleAlert size={16} className="shrink-0 text-amber-400" />
          )}
          <span className="truncate">{statusMessage.text}</span>
        </button>
      )}
    </div>
  );
}
