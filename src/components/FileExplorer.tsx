import { useState } from 'react';
import {
  ChevronRight,
  File,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { FileNode } from '../../shared/types';
import { useIdeStore } from '../store/useIdeStore';
import { THEMES } from '../utils/theme';

function langColor(language: FileNode['language']): string {
  switch (language) {
    case 'c': return 'text-sky-400';
    case 'cpp': return 'text-violet-400';
    case 'java': return 'text-orange-400';
    case 'python': return 'text-emerald-400';
    default: return 'text-zinc-500';
  }
}

type CreatingState = { kind: 'file' | 'folder'; parent: string } | null;

interface TreeNodeProps {
  node: FileNode;
  depth: number;
  creating: CreatingState;
  setCreating: (c: CreatingState) => void;
  renaming: string | null;
  setRenaming: (p: string | null) => void;
}

function CreateInput({
  parent,
  kind,
  depth,
  onDone,
}: {
  parent: string;
  kind: 'file' | 'folder';
  depth: number;
  onDone: () => void;
}) {
  const createFileIn = useIdeStore((s) => s.createFileIn);
  const createFolderIn = useIdeStore((s) => s.createFolderIn);
  const setStatus = useIdeStore((s) => s.setStatus);
  const [name, setName] = useState(kind === 'file' ? 'untitled' : 'new-folder');
  const [busy, setBusy] = useState(false);
  const tokens = THEMES[useIdeStore((s) => s.settings.theme)];

  const commit = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) { onDone(); return; }
    setBusy(true);
    try {
      if (kind === 'file') await createFileIn(parent, trimmed);
      else await createFolderIn(parent, trimmed);
      onDone();
    } catch (err) {
      setStatus('error', err instanceof Error ? err.message : String(err));
      onDone();
    }
  };

  return (
    <div className="flex items-center gap-1.5 py-0.5 pr-2" style={{ paddingLeft: depth * 14 + 22 }}>
      {kind === 'folder' ? <Folder size={14} className="shrink-0 text-sky-400" /> : <FilePlus2 size={14} className={`shrink-0 ${tokens.accentText}`} />}
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void commit();
          if (e.key === 'Escape') onDone();
        }}
        className={`w-full rounded border px-1.5 py-0.5 text-xs outline-none ${tokens.border} ${tokens.inputBg} ${tokens.text}`}
      />
    </div>
  );
}

function TreeNode({ node, depth, creating, setCreating, renaming, setRenaming }: TreeNodeProps) {
  const expandedPaths = useIdeStore((s) => s.expandedPaths);
  const activeTabId = useIdeStore((s) => s.activeTabId);
  const toggleFolder = useIdeStore((s) => s.toggleFolder);
  const openFile = useIdeStore((s) => s.openFile);
  const renameNode = useIdeStore((s) => s.renameNode);
  const deleteNode = useIdeStore((s) => s.deleteNode);
  const setStatus = useIdeStore((s) => s.setStatus);
  const workspaceRoot = useIdeStore((s) => s.workspaceRoot);
  const [renameText, setRenameText] = useState(node.name);

  const tokens = THEMES[useIdeStore((s) => s.settings.theme)];
  const isFolder = node.kind === 'folder';
  const expanded = expandedPaths.includes(node.path);
  const isActiveFile = node.path === activeTabId;
  const isRenaming = renaming === node.path;

  const commitRename = async () => {
    const trimmed = renameText.trim();
    setRenaming(null);
    if (!trimmed || trimmed === node.name) return;
    try {
      await renameNode(node.path, trimmed);
    } catch (err) {
      setStatus('error', err instanceof Error ? err.message : String(err));
    }
  };

  const creatingHere = creating && creating.parent === node.path;

  return (
    <div>
      <div
        className={`group flex cursor-pointer items-center gap-1.5 rounded-r-md py-[3px] pr-1 text-[13px] leading-5 ${
          isActiveFile ? `${tokens.activeTab}` : `${tokens.text} ${tokens.hover}`
        }`}
        style={{ paddingLeft: depth * 14 + 4 }}
        title={node.path}
        onClick={() => {
          if (isRenaming) return;
          if (isFolder) void toggleFolder(node);
          else void openFile(node.path);
        }}
        onDoubleClick={() => {
          if (isFolder) return;
          setRenameText(node.name);
          setRenaming(node.path);
        }}
      >
        {isFolder ? (
          <ChevronRight
            size={14}
            className={`shrink-0 transition-transform ${tokens.faint} ${expanded ? 'rotate-90' : ''}`}
          />
        ) : (
          <span className="w-[14px] shrink-0" />
        )}
        {isFolder ? (
          expanded ? <FolderOpen size={15} className="shrink-0 text-sky-400" /> : <Folder size={15} className="shrink-0 text-sky-400" />
        ) : (
          <FileCode2 size={15} className={`shrink-0 ${langColor(node.language)}`} />
        )}

        {isRenaming ? (
          <input
            autoFocus
            value={renameText}
            onChange={(e) => setRenameText(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={() => void commitRename()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commitRename();
              if (e.key === 'Escape') setRenaming(null);
              e.stopPropagation();
            }}
            className={`min-w-0 flex-1 rounded border px-1 py-0 text-xs outline-none ${tokens.border} ${tokens.inputBg} ${tokens.text}`}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
        )}

        {!isRenaming && (
          <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
            {isFolder && (
              <>
                <button
                  title="New file in folder"
                  className={`rounded p-0.5 ${tokens.hover}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!expanded) void toggleFolder(node);
                    setCreating({ kind: 'file', parent: node.path });
                  }}
                >
                  <FilePlus2 size={13} />
                </button>
                <button
                  title="New folder in folder"
                  className={`rounded p-0.5 ${tokens.hover}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!expanded) void toggleFolder(node);
                    setCreating({ kind: 'folder', parent: node.path });
                  }}
                >
                  <FolderPlus size={13} />
                </button>
              </>
            )}
            <button
              title="Rename"
              className={`rounded p-0.5 ${tokens.hover}`}
              onClick={(e) => {
                e.stopPropagation();
                setRenameText(node.name);
                setRenaming(node.path);
              }}
            >
              <Pencil size={12} />
            </button>
            <button
              title={isFolder ? 'Delete folder (recursive)' : 'Delete file'}
              className={`rounded p-0.5 hover:bg-red-500/20 ${tokens.danger}`}
              onClick={(e) => {
                e.stopPropagation();
                const label = isFolder ? `folder "${node.name}" and everything inside it` : `file "${node.name}"`;
                if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return;
                void deleteNode(node.path).catch((err) =>
                  setStatus('error', err instanceof Error ? err.message : String(err)),
                );
              }}
            >
              <Trash2 size={12} />
            </button>
          </span>
        )}
      </div>

      {isFolder && expanded && (
        <div>
          {creatingHere && (
            <CreateInput parent={node.path} kind={creating.kind} depth={depth + 1} onDone={() => setCreating(null)} />
          )}
          {(node.children ?? []).map((child) => (
            <TreeNode
              key={child.path}
              node={child}
              depth={depth + 1}
              creating={creating}
              setCreating={setCreating}
              renaming={renaming}
              setRenaming={setRenaming}
            />
          ))}
          {node.loaded && !node.children?.length && !creatingHere && (
            <div className={`py-0.5 text-xs italic ${tokens.faint}`} style={{ paddingLeft: (depth + 1) * 14 + 22 }}>
              Empty folder
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function FileExplorer() {
  const workspaceRoot = useIdeStore((s) => s.workspaceRoot);
  const workspaceName = useIdeStore((s) => s.workspaceName);
  const fileTree = useIdeStore((s) => s.fileTree);
  const openFolder = useIdeStore((s) => s.openFolder);
  const refreshDir = useIdeStore((s) => s.refreshDir);
  const setQuickOpenOpen = useIdeStore((s) => s.setQuickOpenOpen);
  const settings = useIdeStore((s) => s.settings);
  const tokens = THEMES[settings.theme];

  const [creating, setCreating] = useState<CreatingState>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  if (!workspaceRoot) {
    return (
      <div className={`flex h-full flex-col items-center gap-3 px-4 py-10 text-center ${tokens.panelBg}`}>
        <FolderSearch size={36} className={tokens.faint} />
        <p className={`text-sm font-medium ${tokens.text}`}>No folder open</p>
        <p className={`text-xs leading-relaxed ${tokens.muted}`}>
          Open a project folder to browse files, build with gcc/g++/javac/python and run the Test Lens.
        </p>
        <button
          onClick={() => void openFolder()}
          className={`mt-1 inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium ${tokens.accent}`}
        >
          <FolderOpen size={15} /> Open Folder
        </button>
      </div>
    );
  }

  return (
    <div className={`flex h-full flex-col ${tokens.panelBg}`}>
      <div className={`flex items-center gap-1 border-b px-3 py-2 ${tokens.border}`}>
        <span className={`min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wider uppercase ${tokens.muted}`} title={workspaceRoot}>
          {workspaceName}
        </span>
        <button title="New file" className={`rounded p-1 ${tokens.hover} ${tokens.muted}`} onClick={() => setCreating({ kind: 'file', parent: workspaceRoot })}>
          <FilePlus2 size={15} />
        </button>
        <button title="New folder" className={`rounded p-1 ${tokens.hover} ${tokens.muted}`} onClick={() => setCreating({ kind: 'folder', parent: workspaceRoot })}>
          <FolderPlus size={15} />
        </button>
        <button title="Refresh" className={`rounded p-1 ${tokens.hover} ${tokens.muted}`} onClick={() => void refreshDir(workspaceRoot)}>
          <RefreshCw size={14} />
        </button>
        <button title="Quick Open (Ctrl+P)" className={`rounded p-1 ${tokens.hover} ${tokens.muted}`} onClick={() => setQuickOpenOpen(true)}>
          <File size={14} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1 pr-1">
        {creating && creating.parent === workspaceRoot && (
          <CreateInput parent={workspaceRoot} kind={creating.kind} depth={0} onDone={() => setCreating(null)} />
        )}
        {(fileTree ?? []).map((node) => (
          <TreeNode
            key={node.path}
            node={node}
            depth={0}
            creating={creating}
            setCreating={setCreating}
            renaming={renaming}
            setRenaming={setRenaming}
          />
        ))}
        {fileTree !== null && fileTree.length === 0 && !creating && (
          <div className={`px-4 py-6 text-center text-xs ${tokens.faint}`}>
            Empty workspace — use the + buttons above to create your first file.
          </div>
        )}
      </div>

      <div className={`border-t px-3 py-1.5 text-[11px] ${tokens.border} ${tokens.faint}`}>
        Hover a row for actions · double-click to rename ·{' '}
        <button className="underline underline-offset-2" onClick={() => setQuickOpenOpen(true)}>Ctrl+P</button>
      </div>
    </div>
  );
}
