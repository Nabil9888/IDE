import { useEffect, useMemo, useRef, useState } from 'react';
import { FileCode2, Search } from 'lucide-react';
import { useIdeStore, baseName } from '../store/useIdeStore';
import { THEMES } from '../utils/theme';

/** Fuzzy subsequence score: case-insensitive, basename hits weighted higher. */
function fuzzyScore(query: string, candidate: string): number | null {
  const q = query.toLowerCase();
  const c = candidate.toLowerCase();
  if (!q) return 0;
  let score = 0;
  let qi = 0;
  let lastMatch = -2;
  for (let i = 0; i < c.length && qi < q.length; i++) {
    if (c[i] === q[qi]) {
      score += i === lastMatch + 1 ? 3 : 1;
      if (i === 0 || c[i - 1] === '/' || c[i - 1] === '\\') score += 2;
      lastMatch = i;
      qi++;
    }
  }
  if (qi !== q.length) return null;
  if (c.includes('/' + q) || c.endsWith(q)) score += 5;
  return score;
}

export default function QuickOpen() {
  const allFilePaths = useIdeStore((s) => s.allFilePaths);
  const workspaceRoot = useIdeStore((s) => s.workspaceRoot);
  const openFile = useIdeStore((s) => s.openFile);
  const setQuickOpenOpen = useIdeStore((s) => s.setQuickOpenOpen);
  const settings = useIdeStore((s) => s.settings);
  const tokens = THEMES[settings.theme];

  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const scored = allFilePaths
      .map((path) => ({
        path,
        score: fuzzyScore(query, path) ?? -1,
      }))
      .filter((r) => r.score >= 0)
      .sort((a, b) => b.score - a.score || a.path.length - b.path.length)
      .slice(0, 14);
    return scored.map((r) => r.path);
  }, [query, allFilePaths]);

  useEffect(() => {
    inputRef.current?.focus();
    setSelected(0);
  }, [query]);

  const relative = (p: string) =>
    workspaceRoot && p.startsWith(workspaceRoot)
      ? p.slice(workspaceRoot.length).replace(/^[\\/]+/, '')
      : p;

  const choose = (path: string) => {
    setQuickOpenOpen(false);
    void openFile(path);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-[12vh]"
      onMouseDown={() => setQuickOpenOpen(false)}
    >
      <div
        className={`aether-overlay w-[min(640px,92vw)] overflow-hidden rounded-xl border shadow-2xl ${tokens.border} ${tokens.panelBg}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={`flex items-center gap-2 border-b px-3 ${tokens.border}`}>
          <Search size={16} className={tokens.faint} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelected((s) => Math.min(results.length - 1, s + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelected((s) => Math.max(0, s - 1));
              } else if (e.key === 'Enter') {
                const path = results[selected];
                if (path) choose(path);
              } else if (e.key === 'Escape') {
                setQuickOpenOpen(false);
              }
            }}
            placeholder="Type a file name (fuzzy) — ↑↓ navigate, Enter open, Esc close"
            className={`w-full bg-transparent py-2.5 text-sm outline-none ${tokens.text}`}
          />
        </div>
        <div ref={listRef} className="max-h-[46vh] overflow-y-auto py-1">
          {results.map((path, i) => (
            <button
              key={path}
              onMouseEnter={() => setSelected(i)}
              onClick={() => choose(path)}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] ${
                i === selected ? tokens.activeTab : `${tokens.text} ${tokens.hover}`
              }`}
            >
              <FileCode2 size={14} className="shrink-0 text-violet-400" />
              <span className="shrink-0 font-medium">{baseName(path)}</span>
              <span className={`min-w-0 flex-1 truncate ${tokens.faint}`}>{relative(path)}</span>
            </button>
          ))}
          {!results.length && (
            <div className={`px-3 py-6 text-center text-sm ${tokens.muted}`}>
              No files match “{query}”
            </div>
          )}
        </div>
        <div className={`border-t px-3 py-1.5 text-[11px] ${tokens.border} ${tokens.faint}`}>
          {allFilePaths.length} files in workspace · heavy folders (node_modules, .git, dist) are excluded
        </div>
      </div>
    </div>
  );
}
