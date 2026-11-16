// Shows each source's note file inside its source in the Files tree: the source row folds open on the note, and `notes/` keeps only the notes of their own.
// CONTRACT: documents/contracts/qmd-items.md#source-notes
import type { SidebarTreeNode } from "../libraryUi/folderModel.js";
import { sourceOfNotePath } from "../qmd/sourceNotes.js";

/** Every file node of the tree by key (its project-relative path). */
function indexFiles(nodes: readonly SidebarTreeNode[], into = new Map<string, SidebarTreeNode>()): Map<string, SidebarTreeNode> {
  for (const node of nodes) {
    if (node.children && !node.clickable) indexFiles(node.children, into);
    else into.set(node.key, node);
  }
  return into;
}

/** The tree without the nodes in `moved`, a folder of `notes/` left empty by them dropped too. */
function without(nodes: readonly SidebarTreeNode[], moved: ReadonlySet<string>): SidebarTreeNode[] {
  const kept: SidebarTreeNode[] = [];
  for (const node of nodes) {
    if (moved.has(node.key)) continue;
    if (node.children && !node.clickable) {
      const children = without(node.children, moved);
      const emptied = children.length === 0 && node.children.length > 0 && (node.key === "notes" || node.key.startsWith("notes/"));
      if (!emptied) kept.push({ ...node, children });
      continue;
    }
    kept.push(node);
  }
  return kept;
}

/**
 * Moves the note file of each source (`notes/<source>.qmd`) under the source's own row, which keeps its click (opening the source) and
 * folds open on the note. A note file whose source is not in the tree stays where it is.
 */
export function nestSourceNotes(nodes: readonly SidebarTreeNode[]): SidebarTreeNode[] {
  const files = indexFiles(nodes);
  const notesOf = new Map<string, SidebarTreeNode>();
  for (const [key, node] of files) {
    const source = sourceOfNotePath(key);
    if (source !== undefined && files.has(source)) notesOf.set(source, { ...node, label: "Notes", tooltip: key, icon: { kind: "glyph", name: "note" } });
  }
  if (notesOf.size === 0) return [...nodes];
  const moved = new Set([...notesOf.values()].map((node) => node.key));
  const attach = (list: readonly SidebarTreeNode[]): SidebarTreeNode[] => list.map((node) => {
    const note = notesOf.get(node.key);
    if (note && node.clickable) return { ...node, children: [note], open: node.open ?? false };
    return node.children && !node.clickable ? { ...node, children: attach(node.children) } : node;
  });
  return attach(without(nodes, moved));
}
