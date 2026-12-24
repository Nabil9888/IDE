/**
 * Main-process file system service.
 *
 * All operations are async (fs/promises) so the Electron UI thread is never
 * blocked by disk I/O. Guards:
 *  - files larger than MAX_TEXT_FILE_BYTES are refused (Monaco would freeze),
 *  - binary files (NUL byte in the first 8 KiB) are refused,
 *  - writes/creates/renames/deletes must stay inside the workspace root.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { FileNode, ProjectConfig, ReadFileResult } from '../shared/types';
import { languageForPath, normalizeProjectConfig, PROJECT_CONFIG_FILE } from '../shared/types';

export const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024; // 2 MB — warn/refuse above this

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-electron',
  'release',
  '.aether',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  'build',
]);

export class FsGuardError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Resolve `target` and ensure it stays inside `root` (path-traversal guard). */
export function resolveInside(root: string, target: string): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, path.relative(resolvedRoot, path.resolve(target)));
  // path.resolve above already normalises; the check below is the real guard.
  const absTarget = path.isAbsolute(target) ? path.resolve(target) : resolved;
  if (absTarget !== resolvedRoot && !absTarget.startsWith(resolvedRoot + path.sep)) {
    throw new FsGuardError('OUTSIDE_WORKSPACE', `Refusing to access path outside the workspace: ${target}`);
  }
  return absTarget;
}

function toNode(fullPath: string, name: string, isDir: boolean): FileNode {
  return {
    name,
    path: fullPath,
    kind: isDir ? 'folder' : 'file',
    language: isDir ? undefined : languageForPath(fullPath),
    loaded: isDir ? false : undefined,
  };
}

/** One level of a directory listing (lazy tree loading). Folders first. */
export async function readDirLazy(dirPath: string): Promise<FileNode[]> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const nodes: FileNode[] = [];
  for (const entry of entries) {
    if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
    if (entry.name === PROJECT_CONFIG_FILE) continue; // surfaced via Settings, not tree noise
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) nodes.push(toNode(full, entry.name, true));
    else if (entry.isFile()) nodes.push(toNode(full, entry.name, false));
  }
  nodes.sort((a, b) =>
    a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1,
  );
  return nodes;
}

/** Flat recursive file listing for Quick-Open (Ctrl+P). */
export async function listFilesRecursive(root: string): Promise<string[]> {
  const out: string[] = [];
  const stack: string[] = [root];
  while (stack.length) {
    const dir = stack.pop() as string;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) stack.push(full);
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

export async function readTextFile(filePath: string): Promise<ReadFileResult> {
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new FsGuardError('NOT_A_FILE', `Not a file: ${filePath}`);
  if (stat.size > MAX_TEXT_FILE_BYTES) {
    throw new FsGuardError(
      'TOO_LARGE',
      `File is ${(stat.size / 1024 / 1024).toFixed(1)} MB — too large to open in the editor.`,
    );
  }
  const buffer = await fs.readFile(filePath);
  const probe = buffer.subarray(0, 8192);
  if (probe.includes(0)) {
    throw new FsGuardError('BINARY_FILE', 'This looks like a binary file and cannot be opened as text.');
  }
  // Buffer#toString('utf8') is loss-safe for valid UTF-8 (incl. Bengali etc.);
  // invalid sequences become U+FFFD rather than throwing.
  return { content: buffer.toString('utf8'), size: stat.size };
}

/** Atomic write: write to a sibling temp file, then rename over the target. */
export async function writeTextFileAtomic(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.aether-${process.pid}-${Date.now()}.tmp`);
  await fs.writeFile(tmp, content, 'utf8');
  await fs.rename(tmp, filePath);
}

export async function createEmptyFile(workspaceRoot: string, filePath: string): Promise<void> {
  const target = resolveInside(workspaceRoot, filePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.access(target);
    throw new FsGuardError('ALREADY_EXISTS', `A file already exists: ${path.basename(target)}`);
  } catch (err) {
    if (err instanceof FsGuardError) throw err;
    // ENOENT — free to create.
  }
  await fs.writeFile(target, '', { encoding: 'utf8', flag: 'wx' });
}

export async function createDirectory(workspaceRoot: string, dirPath: string): Promise<void> {
  const target = resolveInside(workspaceRoot, dirPath);
  await fs.mkdir(target, { recursive: true });
}

export async function renamePath(
  workspaceRoot: string,
  oldPath: string,
  newPath: string,
): Promise<void> {
  const from = resolveInside(workspaceRoot, oldPath);
  const to = resolveInside(workspaceRoot, newPath);
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.rename(from, to);
}

export async function deletePath(workspaceRoot: string, targetPath: string): Promise<void> {
  const target = resolveInside(workspaceRoot, targetPath);
  await fs.rm(target, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Project config (.aetherconfig.json)
// ---------------------------------------------------------------------------

export async function loadProjectConfig(workspaceRoot: string): Promise<ProjectConfig> {
  const configPath = path.join(workspaceRoot, PROJECT_CONFIG_FILE);
  const folderName = path.basename(workspaceRoot) || 'Workspace';
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    return normalizeProjectConfig(JSON.parse(raw) as unknown, folderName);
  } catch {
    const config = normalizeProjectConfig(undefined, folderName);
    // Materialise defaults on first open so users can discover/tweak the file.
    await writeTextFileAtomic(configPath, JSON.stringify(config, null, 2) + '\n').catch(() => undefined);
    return config;
  }
}

export async function saveProjectConfig(
  workspaceRoot: string,
  config: ProjectConfig,
): Promise<void> {
  const configPath = path.join(workspaceRoot, PROJECT_CONFIG_FILE);
  await writeTextFileAtomic(configPath, JSON.stringify(config, null, 2) + '\n');
}
