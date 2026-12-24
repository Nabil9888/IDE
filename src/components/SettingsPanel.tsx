import { useEffect, useState } from 'react';
import { Contrast, Moon, Sun, X } from 'lucide-react';
import type { IdeTheme, LanguageId } from '../../shared/types';
import { useIdeStore } from '../store/useIdeStore';
import { THEMES } from '../utils/theme';
import { getApi } from '../services/bridge';

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const settings = useIdeStore((s) => s.settings);
  const tokens = THEMES[settings.theme];
  return (
    <label className="flex cursor-pointer items-center gap-3 py-1">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? 'bg-violet-600' : 'bg-zinc-600'}`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`}
        />
      </button>
      <span>
        <span className={`block text-sm ${tokens.text}`}>{label}</span>
        {hint && <span className={`block text-[11px] ${tokens.faint}`}>{hint}</span>}
      </span>
    </label>
  );
}

function FlagInput({ language, label }: { language: LanguageId; label: string }) {
  const configFlags = useIdeStore((s) => s.projectConfig?.compilerFlags?.[language] ?? []);
  const setCompilerFlags = useIdeStore((s) => s.setCompilerFlags);
  const settings = useIdeStore((s) => s.settings);
  const settingsOpen = useIdeStore((s) => s.settingsOpen);
  const tokens = THEMES[settings.theme];
  const joined = configFlags.join(' ');
  const [text, setText] = useState(joined);

  // Re-sync when the panel (re)opens or flags change elsewhere.
  useEffect(() => {
    if (settingsOpen) setText(joined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen]);

  return (
    <div className="py-1">
      <label className={`mb-1 block text-xs font-medium ${tokens.muted}`}>{label}</label>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => setCompilerFlags(language, text)}
        onKeyDown={(e) => { if (e.key === 'Enter') setCompilerFlags(language, text); }}
        placeholder={language === 'cpp' ? '-std=c++17 -Wall -O2' : language === 'c' ? '-std=c11 -Wall' : '(none)'}
        className={`w-full rounded border px-2 py-1.5 font-mono text-xs outline-none ${tokens.border} ${tokens.inputBg} ${tokens.text}`}
      />
      <p className={`mt-0.5 text-[10px] ${tokens.faint}`}>Space-separated; saved to .aetherconfig.json on blur/Enter.</p>
    </div>
  );
}

export default function SettingsPanel() {
  const settings = useIdeStore((s) => s.settings);
  const updateSettings = useIdeStore((s) => s.updateSettings);
  const projectConfig = useIdeStore((s) => s.projectConfig);
  const updateProjectConfig = useIdeStore((s) => s.updateProjectConfig);
  const setSettingsOpen = useIdeStore((s) => s.setSettingsOpen);
  const toolchain = useIdeStore((s) => s.toolchain);
  const tokens = THEMES[settings.theme];

  const themes: { id: IdeTheme; label: string; icon: React.ReactNode }[] = [
    { id: 'dark', label: 'Dark', icon: <Moon size={15} /> },
    { id: 'light', label: 'Light', icon: <Sun size={15} /> },
    { id: 'contrast', label: 'High Contrast', icon: <Contrast size={15} /> },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={() => setSettingsOpen(false)}>
      <div
        className={`aether-overlay max-h-[90vh] w-[min(620px,94vw)] overflow-y-auto rounded-2xl border shadow-2xl ${tokens.border} ${tokens.panelBg}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={`sticky top-0 flex items-center gap-2 border-b px-4 py-3 ${tokens.border} ${tokens.panelBg}`}>
          <h2 className={`text-sm font-semibold ${tokens.text}`}>AetherIDE Settings</h2>
          <span className={`text-[11px] ${tokens.faint}`}>editor settings persist locally; compiler flags persist per-project</span>
          <button className={`ml-auto rounded p-1 ${tokens.hover}`} onClick={() => setSettingsOpen(false)}>
            <X size={16} />
          </button>
        </div>

        <div className="space-y-5 px-4 py-4">
          <section>
            <h3 className={`mb-2 text-[11px] font-semibold tracking-wider uppercase ${tokens.muted}`}>Theme</h3>
            <div className="flex gap-2">
              {themes.map((t) => (
                <button
                  key={t.id}
                  onClick={() => updateSettings({ theme: t.id })}
                  className={`flex flex-1 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                    settings.theme === t.id
                      ? `border-violet-500 bg-violet-500/15 ${tokens.text}`
                      : `${tokens.border} ${tokens.muted} ${tokens.hover}`
                  }`}
                >
                  {t.icon} {t.label}
                </button>
              ))}
            </div>
          </section>

          <section>
            <h3 className={`mb-2 text-[11px] font-semibold tracking-wider uppercase ${tokens.muted}`}>Editor</h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              <label className="block">
                <span className={`mb-1 block text-xs ${tokens.muted}`}>Font size · {settings.fontSize}px</span>
                <input
                  type="range"
                  min={10}
                  max={22}
                  value={settings.fontSize}
                  onChange={(e) => updateSettings({ fontSize: Number(e.target.value) })}
                  className="w-full accent-violet-500"
                />
              </label>
              <label className="block">
                <span className={`mb-1 block text-xs ${tokens.muted}`}>Tab size</span>
                <select
                  value={settings.tabSize}
                  onChange={(e) => updateSettings({ tabSize: Number(e.target.value) })}
                  className={`w-full rounded border px-2 py-1.5 text-xs outline-none ${tokens.border} ${tokens.inputBg} ${tokens.text}`}
                >
                  {[2, 4, 8].map((n) => <option key={n} value={n}>{n} spaces</option>)}
                </select>
              </label>
            </div>
            <div className="mt-2 grid grid-cols-1 sm:grid-cols-2">
              <Toggle label="Auto-save" hint="Save on edit (debounced)" checked={settings.autoSave} onChange={(v) => updateSettings({ autoSave: v })} />
              <Toggle label="Minimap" checked={settings.minimap} onChange={(v) => updateSettings({ minimap: v })} />
              <Toggle label="Word wrap" checked={settings.wordWrap} onChange={(v) => updateSettings({ wordWrap: v })} />
            </div>
            <p className={`text-[11px] ${tokens.faint}`}>Font ligatures are always on; UTF-8/Unicode renders natively in editor and console.</p>
          </section>

          <section>
            <h3 className={`mb-1 text-[11px] font-semibold tracking-wider uppercase ${tokens.muted}`}>Compiler flags &amp; timeouts</h3>
            {projectConfig ? (
              <>
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                  <FlagInput language="c" label="C (gcc)" />
                  <FlagInput language="cpp" label="C++ (g++)" />
                  <FlagInput language="java" label="Java (javac)" />
                  <FlagInput language="python" label="Python" />
                </div>
                <div className="mt-2 grid grid-cols-2 gap-4">
                  <label className="block">
                    <span className={`mb-1 block text-xs ${tokens.muted}`}>Run timeout · ms</span>
                    <input
                      type="number"
                      min={500}
                      step={500}
                      value={projectConfig.runTimeoutMs}
                      onChange={(e) => updateProjectConfig({ runTimeoutMs: Math.max(100, Number(e.target.value) || 5000) })}
                      className={`w-full rounded border px-2 py-1.5 font-mono text-xs outline-none ${tokens.border} ${tokens.inputBg} ${tokens.text}`}
                    />
                  </label>
                  <label className="block">
                    <span className={`mb-1 block text-xs ${tokens.muted}`}>Build timeout · ms</span>
                    <input
                      type="number"
                      min={1000}
                      step={1000}
                      value={projectConfig.buildTimeoutMs}
                      onChange={(e) => updateProjectConfig({ buildTimeoutMs: Math.max(1000, Number(e.target.value) || 30000) })}
                      className={`w-full rounded border px-2 py-1.5 font-mono text-xs outline-none ${tokens.border} ${tokens.inputBg} ${tokens.text}`}
                    />
                  </label>
                </div>
                <p className={`mt-1 text-[11px] ${tokens.faint}`}>Timeouts kill the whole process tree (SIGTERM → SIGKILL), so infinite loops never orphan.</p>
              </>
            ) : (
              <p className={`text-xs ${tokens.muted}`}>Open a folder to edit per-project compiler flags (.aetherconfig.json).</p>
            )}
          </section>

          <section>
            <h3 className={`mb-2 text-[11px] font-semibold tracking-wider uppercase ${tokens.muted}`}>Toolchain</h3>
            {getApi().platform === 'web' ? (
              <p className={`text-xs leading-relaxed ${tokens.muted}`}>
                Python runs here on a real CPython in your browser (Pyodide — loads on first use).
                C, C++ and Java need a native toolchain: the AetherIDE desktop app runs
                <span className="font-mono"> gcc · g++ · javac </span> from your PATH for those.
              </p>
            ) : toolchain ? (
              <ul className="space-y-1">
                {(Object.entries(toolchain) as [string, { command: string; available: boolean; version?: string; note?: string }][]).map(([lang, st]) => (
                  <li key={lang} className="flex items-start gap-2 text-xs">
                    <span className={st.available ? 'text-emerald-400' : 'text-red-400'}>{st.available ? '✓' : '✗'}</span>
                    <span className={`font-mono ${tokens.text}`}>{st.command}</span>
                    <span className={tokens.muted}>{st.available ? st.version : st.note}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={`text-xs ${tokens.muted}`}>Probing PATH…</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
