// The file list of a pinned source as a folder tree: which rows show for the open folders, and the files a filter matches.
import type { ViewerFile } from "../viewer/protocol.js";

interface Folder { name: string; path: string; folders: Map<string, Folder>; files: ViewerFile[] }

export interface TreeRow {
  path: string;
  name: string;
  /** 1 at the top. */
  level: number;
  /** Absent on a file. */
  open?: boolean;
}

export interface FileTree {
  /** The rows to show, top to bottom: folders first, each with its content below it when open. */
  rows(open: ReadonlySet<string>): TreeRow[];
  /** The files whose path contains every word of `query`, ignoring case, as a flat list named by their path. */
  filter(query: string): TreeRow[];
}

const createFolder = (name: string, path: string): Folder => ({ name, path, folders: new Map(), files: [] });
const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** The folders a file is in, outermost first. */
export function listParents(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

function addFile(root: Folder, file: ViewerFile): void {
  let folder = root;
  for (const path of listParents(file.path)) {
    const name = baseName(path);
    let next = folder.folders.get(name);
    if (!next) { next = createFolder(name, path); folder.folders.set(name, next); }
    folder = next;
  }
  folder.files.push(file);
}

function appendRows(folder: Folder, level: number, open: ReadonlySet<string>, rows: TreeRow[]): void {
  for (const child of [...folder.folders.values()].sort((a, b) => collator.compare(a.name, b.name))) {
    const isOpen = open.has(child.path);
    rows.push({ path: child.path, name: child.name, level, open: isOpen });
    if (isOpen) appendRows(child, level + 1, open, rows);
  }
  const files = folder.files.map((file) => ({ path: file.path, name: baseName(file.path), level }));
  for (const row of files.sort((a, b) => collator.compare(a.name, b.name))) rows.push(row);
}

export function createFileTree(files: readonly ViewerFile[]): FileTree {
  const root = createFolder("", "");
  for (const file of files) addFile(root, file);
  return {
    rows(open) {
      const rows: TreeRow[] = [];
      appendRows(root, 1, open, rows);
      return rows;
    },
    filter(query) {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return files.filter((file) => {
        const path = file.path.toLowerCase();
        return words.every((word) => path.includes(word));
      }).map((file) => ({ path: file.path, name: file.path, level: 1 }));
    },
  };
}
