import { FileCode2, FlaskConical, X } from 'lucide-react';
import { useIdeStore } from '../store/useIdeStore';
import { THEMES } from '../utils/theme';
import { getApi } from '../services/bridge';

export default function TabBar() {
  const tabs = useIdeStore((s) => s.tabs);
  const activeTabId = useIdeStore((s) => s.activeTabId);
  const activateTab = useIdeStore((s) => s.activateTab);
  const closeTab = useIdeStore((s) => s.closeTab);
  const runTests = useIdeStore((s) => s.runTests);
  const testing = useIdeStore((s) => s.testing);
  const settings = useIdeStore((s) => s.settings);
  const workspaceRoot = useIdeStore((s) => s.workspaceRoot);
  const tokens = THEMES[settings.theme];

  if (!tabs.length) return null;

  const relative = (p: string) =>
    workspaceRoot && p.startsWith(workspaceRoot)
      ? p.slice(workspaceRoot.length).replace(/^[\\/]+/, '')
      : p;

  return (
    <div className={`flex items-stretch gap-1 overflow-x-auto border-b ${tokens.border} ${tokens.panelBg} px-2 pt-1.5`}>
      {tabs.map((tab) => {
        const active = tab.id === activeTabId;
        return (
          <div
            key={tab.id}
            title={tab.path}
            onClick={() => activateTab(tab.id)}
            className={`group flex max-w-[240px] shrink-0 cursor-pointer items-center gap-2 rounded-t-lg border border-b-0 px-3 py-1.5 text-xs ${
              active
                ? `${tokens.activeTab} ${tokens.border}`
                : `${tokens.muted} border-transparent ${tokens.hover}`
            }`}
          >
            <FileCode2 size={13} className={tokens.accentText} />
            <span className="truncate">
              {tab.fileName}
              <span className={`ml-1.5 hidden xl:inline ${tokens.faint}`}>{relative(tab.path)}</span>
            </span>
            {tab.dirty ? (
              <span title="Unsaved changes" className="font-bold text-amber-400">*</span>
            ) : null}
            <button
              title={tab.dirty ? 'Close tab (unsaved changes!)' : 'Close tab (Ctrl+W)'}
              className={`ml-1 rounded p-0.5 ${tokens.hover} ${tab.dirty ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
              onClick={(e) => {
                e.stopPropagation();
                if (tab.dirty && !window.confirm(`"${tab.fileName}" has unsaved changes. Close without saving?`)) return;
                closeTab(tab.id);
              }}
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
      <div className="ml-auto flex shrink-0 items-center pb-1.5 pl-3">
        <button
          title="Run the active file against every test case and open the diff Lens (Ctrl+Shift+T)"
          disabled={testing}
          onClick={() => void runTests()}
          className="inline-flex items-center gap-1.5 rounded-md bg-cyan-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
        >
          <FlaskConical size={13} className={testing ? 'aether-running' : ''} />
          {getApi().platform === 'web' ? 'Run Tests (preview)' : 'Run Tests'}
        </button>
      </div>
    </div>
  );
}
