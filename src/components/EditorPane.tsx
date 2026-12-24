import { useCallback, useEffect, useRef } from 'react';
import { Editor, loader, type OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import { FolderOpen, Keyboard } from 'lucide-react';
import { monacoLanguageFor, type Diagnostic } from '../../shared/types';
import { useIdeStore, baseName } from '../store/useIdeStore';
import { monacoThemeFor, THEMES } from '../utils/theme';
import { getApi } from '../services/bridge';

// Bundle the locally-imported Monaco build instead of loading from a CDN.
loader.config({ monaco });

const MARKER_OWNER = 'aether';

function severityToMonaco(severity: Diagnostic['severity']): number {
  switch (severity) {
    case 'error': return monaco.MarkerSeverity.Error;
    case 'warning': return monaco.MarkerSeverity.Warning;
    case 'hint': return monaco.MarkerSeverity.Hint;
    default: return monaco.MarkerSeverity.Info;
  }
}

function defineThemes(instance: typeof monaco): void {
  instance.editor.defineTheme('aether-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#0d1117',
      'editor.lineHighlightBackground': '#161c29',
      'editorLineNumber.foreground': '#4b5568',
      'editorLineNumber.activeForeground': '#c9d1e0',
      'editorIndentGuide.background1': '#1c2436',
      'editorWidget.background': '#161c29',
      'editorHoverWidget.background': '#161c29',
      'minimap.background': '#0d1117',
    },
  });
  instance.editor.defineTheme('aether-contrast', {
    base: 'hc-black',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#000000',
      'editor.lineHighlightBackground': '#27272a',
      'editorLineNumber.foreground': '#fde68a',
      'editorLineNumber.activeForeground': '#facc15',
    },
  });
}

export default function EditorPane() {
  const tabs = useIdeStore((s) => s.tabs);
  const activeTabId = useIdeStore((s) => s.activeTabId);
  const settings = useIdeStore((s) => s.settings);
  const diagnostics = useIdeStore((s) => s.diagnostics);
  const pendingJump = useIdeStore((s) => s.pendingJump);
  const updateTabContent = useIdeStore((s) => s.updateTabContent);
  const openFolder = useIdeStore((s) => s.openFolder);
  const workspaceRoot = useIdeStore((s) => s.workspaceRoot);

  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const decorationsRef = useRef<string[]>([]);

  const tab = tabs.find((t) => t.id === activeTabId) ?? null;

  const applyJump = useCallback((editor: monaco.editor.IStandaloneCodeEditor) => {
    const jump = useIdeStore.getState().pendingJump;
    const current = useIdeStore.getState().tabs.find((t) => t.id === useIdeStore.getState().activeTabId);
    if (!jump || !current || jump.path !== current.path) return;
    const line = Math.max(1, jump.line);
    editor.revealLineInCenter(line);
    editor.setPosition({ lineNumber: line, column: Math.max(1, jump.column ?? 1) });
    editor.focus();
  }, []);

  const handleMount: OnMount = useCallback(
    (editor, monacoInstance) => {
      editorRef.current = editor;
      // Ctrl+S save, Ctrl+Shift+B build, Ctrl+Enter run — bound in the editor
      // so they win over browser/Electron defaults while typing.
      editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => {
        void useIdeStore.getState().saveTab();
      });
      editor.addCommand(
        monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyMod.Shift | monacoInstance.KeyCode.KeyB,
        () => {
          void useIdeStore.getState().buildActive();
        },
      );
      editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.Enter, () => {
        void useIdeStore.getState().runActive();
      });
      editor.onDidChangeCursorPosition((e) => {
        useIdeStore.getState().setCursor(e.position.lineNumber, e.position.column);
      });
      applyJump(editor);
    },
    [applyJump],
  );

  // Diagnostics -> Monaco markers (squigglies + hover) and gutter glyphs.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !tab) return;
    const model = editor.getModel();
    if (!model) return;

    const own = diagnostics.filter(
      (d) => d.filePath === tab.path || (d.fileName !== undefined && d.fileName === tab.fileName),
    );

    monaco.editor.setModelMarkers(
      model,
      MARKER_OWNER,
      own.map((d) => ({
        severity: severityToMonaco(d.severity),
        startLineNumber: d.line ?? 1,
        startColumn: d.column ?? 1,
        endLineNumber: d.endLine ?? d.line ?? 1,
        endColumn: d.endColumn ?? (d.column ?? 1) + 1,
        message: d.message,
        source: `${d.source}${d.code ? ` (${d.code})` : ''}`,
      })),
    );

    const byLine = new Map<number, Diagnostic>();
    for (const d of own) {
      const line = d.line ?? 1;
      const existing = byLine.get(line);
      if (!existing || (existing.severity !== 'error' && d.severity === 'error')) byLine.set(line, d);
    }
    decorationsRef.current = editor.deltaDecorations(
      decorationsRef.current,
      [...byLine.entries()].map(([line, d]) => ({
        range: new monaco.Range(line, 1, line, 1),
        options: {
          glyphMarginClassName: d.severity === 'error' ? 'aether-error-glyph' : 'aether-warning-glyph',
          glyphMarginHoverMessage: {
            value: `**${d.severity}** — ${d.message}\n\n_${d.source}_ · line ${line}. See the Problems panel.`,
          },
          linesDecorationsClassName:
            d.severity === 'error' ? 'aether-error-line' : 'aether-warning-line',
        },
      })),
    );
  }, [diagnostics, tab, editorRef.current]);

  // Jump-to-line (Problems panel click / Error Lens).
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !pendingJump || !tab || pendingJump.path !== tab.path) return;
    applyJump(editor);
  }, [pendingJump, tab, applyJump]);

  const tokens = THEMES[settings.theme];

  if (!tab) {
    return (
      <div className={`flex h-full flex-col items-center justify-center gap-4 ${tokens.editorBg} ${tokens.text}`}>
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-cyan-500 text-3xl font-black text-white shadow-lg shadow-violet-900/40">
          Æ
        </div>
        <div className="text-center">
          <h1 className="text-2xl font-bold tracking-tight">AetherIDE</h1>
          <p className={`mt-1 max-w-md text-sm ${tokens.muted}`}>
            A lightweight IDE for C, C++, Java and Python — with a Live Execution &amp; Error Lens
            that runs your file against test cases and diffs the result beside your code.
          </p>
        </div>
        {!workspaceRoot ? (
          <button
            onClick={() => void openFolder()}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium ${tokens.accent}`}
          >
            <FolderOpen size={16} /> Open Folder
          </button>
        ) : (
          <p className={`text-sm ${tokens.muted}`}>Select a file in the explorer to start editing.</p>
        )}
        <div className={`mt-2 flex items-start gap-2 text-xs ${tokens.faint}`}>
          <Keyboard size={14} className="mt-0.5 shrink-0" />
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono">
            <span>Ctrl+P</span><span>Quick Open</span>
            <span>Ctrl+S</span><span>Save</span>
            <span>Ctrl+Shift+B</span><span>Build</span>
            <span>Ctrl+Enter</span><span>Run</span>
            <span>Ctrl+W</span><span>Close tab</span>
          </div>
        </div>
        {getApi().platform === 'web' && (
          <p className={`text-xs ${tokens.faint}`}>
            Web preview: open <span className="font-mono">{baseName('/demo/AetherIDE-Demo')}</span> sources on the left — try <span className="font-mono">broken.cpp</span>.
          </p>
        )}
      </div>
    );
  }

  return (
    <Editor
      height="100%"
      path={tab.path}
      language={monacoLanguageFor(tab.language)}
      value={tab.content}
      theme={monacoThemeFor(settings.theme)}
      beforeMount={defineThemes}
      onMount={handleMount}
      onChange={(value) => updateTabContent(tab.id, value ?? '')}
      loading={
        <div className={`flex h-full items-center justify-center text-sm ${tokens.muted}`}>
          Loading editor…
        </div>
      }
      options={{
        fontSize: settings.fontSize,
        fontFamily: settings.fontFamily,
        fontLigatures: true,
        tabSize: settings.tabSize,
        insertSpaces: true,
        minimap: { enabled: settings.minimap },
        wordWrap: settings.wordWrap ? 'on' : 'off',
        automaticLayout: true,
        glyphMargin: true,
        folding: true,
        autoIndent: 'full',
        formatOnType: false,
        scrollBeyondLastLine: false,
        padding: { top: 8 },
        renderLineHighlight: 'all',
        smoothScrolling: true,
      }}
    />
  );
}
