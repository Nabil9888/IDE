import {
  Contrast,
  FlaskConical,
  FolderOpen,
  Hammer,
  Moon,
  Play,
  Save,
  SaveAll,
  Settings as SettingsIcon,
  Sun,
  TriangleAlert,
} from 'lucide-react';
import type { IdeTheme } from '../../shared/types';
import { useIdeStore } from '../store/useIdeStore';
import { THEMES } from '../utils/theme';
import { getApi } from '../services/bridge';

const THEME_CYCLE: IdeTheme[] = ['dark', 'light', 'contrast'];

export default function TitleBar() {
  const workspaceName = useIdeStore((s) => s.workspaceName);
  const workspaceRoot = useIdeStore((s) => s.workspaceRoot);
  const activeTab = useIdeStore((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const openFolder = useIdeStore((s) => s.openFolder);
  const saveTab = useIdeStore((s) => s.saveTab);
  const saveAll = useIdeStore((s) => s.saveAll);
  const buildActive = useIdeStore((s) => s.buildActive);
  const runActive = useIdeStore((s) => s.runActive);
  const runTests = useIdeStore((s) => s.runTests);
  const setSettingsOpen = useIdeStore((s) => s.setSettingsOpen);
  const updateSettings = useIdeStore((s) => s.updateSettings);
  const settings = useIdeStore((s) => s.settings);
  const toolchain = useIdeStore((s) => s.toolchain);
  const building = useIdeStore((s) => s.building);
  const running = useIdeStore((s) => s.running);
  const testing = useIdeStore((s) => s.testing);
  const tokens = THEMES[settings.theme];

  const missing = getApi().platform === 'electron' && toolchain
    ? Object.values(toolchain).filter((t) => t && !t.available)
    : [];
  const nextTheme = THEME_CYCLE[(THEME_CYCLE.indexOf(settings.theme) + 1) % THEME_CYCLE.length] as IdeTheme;

  const btn = `inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium ${tokens.hover} ${tokens.text} disabled:opacity-40`;

  return (
    <header className={`flex h-12 shrink-0 items-center gap-2 border-b px-3 ${tokens.border} ${tokens.panelBg}`}>
      <div className="flex items-center gap-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-cyan-500 text-base font-black text-white shadow-md shadow-violet-900/30">
          Æ
        </div>
        <div className="leading-tight">
          <div className={`text-sm font-bold tracking-tight ${tokens.text}`}>AetherIDE</div>
          <div className={`text-[10px] ${tokens.faint}`}>C · C++ · Java · Python</div>
        </div>
      </div>

      {workspaceRoot && (
        <div className={`ml-2 hidden max-w-[220px] items-center gap-1.5 rounded-md border px-2 py-1 text-xs md:flex ${tokens.border} ${tokens.muted}`} title={workspaceRoot}>
          <FolderOpen size={12} />
          <span className="truncate">{workspaceName}</span>
        </div>
      )}

      {missing.length > 0 && (
        <button
          onClick={() => setSettingsOpen(true)}
          title={missing.map((m) => m?.note ?? `${m?.command} missing`).join('\n')}
          className="ml-1 inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25"
        >
          <TriangleAlert size={12} />
          {missing.map((m) => m?.command).join(', ')} not found
        </button>
      )}

      <div className="ml-auto flex items-center gap-1">
        <button className={btn} onClick={() => void openFolder()} title="Open folder">
          <FolderOpen size={15} /> <span className="hidden lg:inline">Open Folder</span>
        </button>
        <button
          className={btn}
          disabled={!activeTab}
          onClick={() => void saveTab()}
          title="Save (Ctrl+S)"
        >
          <Save size={15} /> <span className="hidden lg:inline">Save{activeTab?.dirty ? '*' : ''}</span>
        </button>
        <button className={btn} onClick={() => void saveAll()} title="Save all">
          <SaveAll size={15} />
        </button>
        <span className={`mx-1 h-5 w-px ${tokens.border} border-l`} />
        <button
          className={`${btn} ${building ? 'aether-running' : ''}`}
          disabled={!activeTab || building}
          onClick={() => void buildActive()}
          title="Build active file (Ctrl+Shift+B)"
        >
          <Hammer size={15} className="text-amber-400" /> <span className="hidden lg:inline">Build</span>
        </button>
        <button
          className={`${btn} ${running ? 'aether-running' : ''}`}
          disabled={!activeTab || running}
          onClick={() => void runActive()}
          title="Compile & run active file (Ctrl+Enter)"
        >
          <Play size={15} className="text-emerald-400" /> <span className="hidden lg:inline">Run</span>
        </button>
        <button
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40 ${testing ? 'aether-running bg-cyan-700' : 'bg-cyan-600 hover:bg-cyan-500'}`}
          disabled={!activeTab || testing}
          onClick={() => void runTests()}
          title="Live Execution & Error Lens: run all test cases with Expected vs Actual diff (Ctrl+Shift+T)"
        >
          <FlaskConical size={15} /> <span className="hidden sm:inline">Test Lens</span>
        </button>
        <span className={`mx-1 h-5 w-px ${tokens.border} border-l`} />
        <button
          className={btn}
          onClick={() => updateSettings({ theme: nextTheme })}
          title={`Theme: ${settings.theme} — click for ${nextTheme}`}
        >
          {settings.theme === 'dark' ? <Moon size={15} /> : settings.theme === 'light' ? <Sun size={15} /> : <Contrast size={15} />}
        </button>
        <button className={btn} onClick={() => setSettingsOpen(true)} title="Settings">
          <SettingsIcon size={16} />
        </button>
      </div>
    </header>
  );
}
