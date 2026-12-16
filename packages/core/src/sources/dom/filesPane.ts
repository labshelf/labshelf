// The Files tab: the folder tree of the pinned source with its filter, and a note when the list is cut short.
import { renderElement, renderIcon } from "../../ui/dom/index.js";
import type { ViewerFile } from "../viewer/protocol.js";
import { createFileTree, listParents, type FileTree, type TreeRow } from "./fileTree.js";
import { createRowList, type RowList } from "./rowList.js";

export interface FilesPane {
  el: HTMLElement;
  setFiles(files: readonly ViewerFile[], truncated: boolean): void;
  /** Marks the open file and opens the folders around it. */
  reveal(path: string): void;
}

class FilesTab implements FilesPane {
  readonly el: HTMLElement;
  private tree: FileTree = createFileTree([]);
  private total = 0;
  private truncated = false;
  private current: string | undefined;
  private rows: TreeRow[] = [];
  private readonly open = new Set<string>();
  private readonly input = renderElement("input", { type: "text", placeholder: "Filter files", "aria-label": "Filter files", spellcheck: "false" });
  private readonly status = renderElement("div", { class: "sv-pane-status", role: "status" });
  private readonly list: RowList<TreeRow>;

  constructor(onOpen: (path: string) => void) {
    this.list = createRowList<TreeRow>({
      role: "tree", label: "Files",
      fill: (el, row) => this.fillRow(el, row),
      onActivate: (row, index) => { if (row.open === undefined) onOpen(row.path); else this.toggle(row.path, !row.open, index); },
      onKey: (key, row, index) => this.onTreeKey(key, row, index),
    });
    this.input.addEventListener("input", () => this.refresh(0));
    this.input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") { event.preventDefault(); this.list.el.focus(); }
      if (event.key === "Escape" && this.input.value) { event.stopPropagation(); this.input.value = ""; this.refresh(0); }
    });
    const search = renderElement("label", { class: "ls-search" }, renderElement("span", { class: "sv-row-icon", "aria-hidden": "true", html: renderIcon("search") }), this.input);
    this.el = renderElement("div", { class: "sv-pane-body" }, renderElement("div", { class: "sv-filter" }, search), this.list.el, this.status);
  }

  setFiles(files: readonly ViewerFile[], truncated: boolean): void {
    this.tree = createFileTree(files);
    this.total = files.length;
    this.truncated = truncated;
    this.refresh(0);
  }

  reveal(path: string): void {
    this.current = path;
    for (const folder of listParents(path)) this.open.add(folder);
    this.refresh();
    const at = this.rows.findIndex((row) => row.path === path);
    if (at >= 0) this.list.setActive(at);
  }

  private refresh(active?: number): void {
    const query = this.input.value.trim();
    this.rows = query ? this.tree.filter(query) : this.tree.rows(this.open);
    this.list.set(this.rows, active);
    const total = this.total.toLocaleString("en");
    const counted = query ? `${this.rows.length.toLocaleString("en")} of ${total} files` : `${total} ${this.total === 1 ? "file" : "files"}`;
    this.status.textContent = this.truncated ? `${counted}. This source has more files than the list can hold; the rest are not shown.` : counted;
  }

  private toggle(path: string, open: boolean, index: number): void {
    if (open) this.open.add(path); else this.open.delete(path);
    this.refresh(index);
  }

  private fillRow(el: HTMLElement, row: TreeRow): void {
    el.setAttribute("aria-level", String(row.level));
    el.setAttribute("aria-selected", String(row.path === this.current));
    if (row.open !== undefined) el.setAttribute("aria-expanded", String(row.open));
    el.style.paddingInlineStart = `calc(var(--ls-space-2) + ${(row.level - 1) * 12}px)`;
    el.title = row.path;
    const twisty = row.open === undefined ? "" : renderIcon(row.open ? "chevron-down" : "chevron-right");
    el.append(
      renderElement("span", { class: "sv-twisty", "aria-hidden": "true", html: twisty }),
      renderElement("span", { class: "sv-row-icon", "aria-hidden": "true", html: renderIcon(row.open === undefined ? "file" : "folder") }),
      renderElement("span", { class: "sv-row-name", text: row.name }),
    );
  }

  /** Right opens a folder and then enters it; Left closes it, or goes to the folder around the row. */
  private onTreeKey(key: string, row: TreeRow, index: number): boolean {
    if (key === "ArrowRight") {
      if (row.open === false) this.toggle(row.path, true, index);
      else if (row.open) this.list.setActive(index + 1);
      return true;
    }
    if (key !== "ArrowLeft") return false;
    if (row.open) { this.toggle(row.path, false, index); return true; }
    const parent = this.rows.findIndex((other) => other.path === listParents(row.path).at(-1));
    if (parent >= 0) this.list.setActive(parent);
    return true;
  }
}

export function createFilesPane(onOpen: (path: string) => void): FilesPane {
  return new FilesTab(onOpen);
}
