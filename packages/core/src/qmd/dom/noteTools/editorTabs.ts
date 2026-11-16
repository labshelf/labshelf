// The Tools column's tabs that read the item editors (plan note-tools D9): Outline (Collapse all, Expand all and the note outline of every editor),
// Insert (the Insert panel's items of the editor that last held the focus) and Cell (that editor's caret block, its last run, problem and actions).
import { renderElement } from "../../../ui/dom/index.js";
import type { MenuEntry } from "../../../ui/dom/widgets/index.js";
import { formatCompactTime } from "../../../time/index.js";
import { cellLanguageLabel, toCellLanguage } from "../../compute/index.js";
import type { BlockInfo, BlockKind, InsertItem } from "../editorTools.js";
import { renderBadge, renderNoteOutline } from "../noteOutline.js";
import { formatRunTime } from "../outputView.js";
import type { ToolsContext, ToolsTabView } from "./noteTools.js";
import { toolButton, toolsSection } from "./runTab.js";

const KIND_WORDS: Readonly<Record<BlockKind, string>> = {
  cell: "Cell", heading: "Heading", paragraph: "Paragraph", list: "List", equation: "Equation", figure: "Figure", table: "Table", drawing: "Drawing", output: "Output", other: "Block",
};

/** Mounts the Outline tab into `panel`; refresh() asks the outline to re-read the editors. */
export function mountOutlineTab(panel: HTMLElement, ctx: ToolsContext): ToolsTabView {
  const collapse = toolButton("Collapse all", "collapse-all");
  collapse.addEventListener("click", () => { for (const { handle } of ctx.editors()) handle.collapseAll(); });
  const expand = toolButton("Expand all", "layers");
  expand.addEventListener("click", () => { for (const { handle } of ctx.editors()) handle.expandAll(); });
  const host = renderElement("div", { class: "qmd-note-tools-outline" });
  panel.append(renderElement("div", { class: "qmd-note-tools-actions" }, collapse, expand), host);
  const outline = renderNoteOutline(host, ctx.editors);
  return {
    refresh: () => outline.refresh(),
    destroy: () => { outline.destroy(); panel.replaceChildren(); },
  };
}

/** The items in their groups, keeping the order of both. */
function grouped(items: readonly InsertItem[]): [string, InsertItem[]][] {
  const groups = new Map<string, InsertItem[]>();
  for (const item of items) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  return [...groups];
}

/** Mounts the Insert tab into `panel`; a click inserts at the active editor's caret, read at the click. refresh() rebuilds only when the items changed. */
export function mountInsertTab(panel: HTMLElement, ctx: ToolsContext): ToolsTabView {
  let shown = "";
  const insert = (group: string, label: string): void => {
    ctx.active()?.handle.insertItems().find((item) => item.group === group && item.label === label && !item.disabled)?.run();
  };

  function refresh(): void {
    const editor = ctx.active();
    const items = editor?.handle.insertItems() ?? [];
    const signature = JSON.stringify([editor?.itemId, items.map((item) => [item.group, item.label, item.hint, item.disabled === true])]);
    if (signature === shown) return;
    shown = signature;
    if (items.length === 0) { panel.replaceChildren(renderElement("p", { class: "qmd-note-tools-empty" }, "Place the caret in the note to insert a block")); return; }
    panel.replaceChildren(...grouped(items).map(([group, entries]) => {
      const buttons = entries.map((item) => {
        const button = toolButton(item.label, item.icon ?? null, item.hint);
        button.disabled = item.disabled === true;
        button.addEventListener("click", () => insert(group, item.label));
        return button;
      });
      const section = toolsSection(group, renderElement("div", { class: "qmd-note-tools-grid" }, ...buttons));
      section.querySelector("h3")!.classList.add("qmd-note-tools-group-title");
      return section;
    }));
  }

  refresh();
  return { refresh, destroy: () => panel.replaceChildren() };
}

/** A cell's last run: 'Ran 0.4 s · 2 min ago', 'Error', 'Cancelled', else 'Not run'. */
function lastRunText(run: BlockInfo["lastRun"], now: number): string {
  if (!run || run.state === "missing") return "Not run";
  if (run.state === "error") return "Error";
  if (run.state === "cancelled") return "Cancelled";
  if (run.state === "running") return "Running";
  const ago = formatCompactTime(run.at, now);
  return `Ran${run.durationMs === undefined ? "" : ` ${formatRunTime(run.durationMs)}`} · ${ago === "now" ? "just now" : `${ago} ago`}`;
}

/** The block's actions as column buttons, separators dropped. */
function actionButtons(entries: readonly MenuEntry[]): HTMLButtonElement[] {
  return entries.flatMap((entry) => {
    if (entry === "separator") return [];
    const button = toolButton(entry.label, entry.icon ?? null, entry.hint);
    button.disabled = entry.disabled === true;
    if (entry.title) button.title = entry.title;
    button.addEventListener("click", () => { if (!button.disabled) entry.onSelect(); });
    return [button];
  });
}

/** The caret block's title (kind and label), language, last run and problem. */
function blockDetails(block: BlockInfo): HTMLElement[] {
  const title = renderElement("h3", { class: "qmd-note-tools-cell-title" },
    renderElement("span", { class: "qmd-note-tools-cell-kind" }, KIND_WORDS[block.kind]),
    ...(block.label ? [renderElement("span", { class: "qmd-note-tools-cell-label", title: block.label }, block.label)] : []));
  const known = toCellLanguage(block.language);
  const facts = [
    ...(block.language ? [renderElement("span", { class: "qmd-note-tools-cell-language" }, known ? cellLanguageLabel(known) : block.language)] : []),
    ...(block.kind === "cell" ? [renderElement("span", { class: "qmd-note-tools-cell-run" }, lastRunText(block.lastRun, Date.now()))] : []),
    ...(block.problem ? [renderBadge(block.problem)] : []),
  ];
  return [title, renderElement("div", { class: "qmd-note-tools-cell-facts" }, ...facts)];
}

/** Mounts the Cell tab into `panel`; refresh() re-reads the active editor's caret block and actions, rebuilding only when what shows changed. */
export function mountCellTab(panel: HTMLElement, ctx: ToolsContext): ToolsTabView {
  let shown = "";

  function refresh(): void {
    const editor = ctx.active();
    const block = editor?.handle.currentBlock() ?? null;
    const actions = block ? editor!.handle.blockActions() : [];
    const details = block ? blockDetails(block) : [renderElement("p", { class: "qmd-note-tools-empty" }, "Place the caret in a block to see it here")];
    const buttons = actionButtons(actions);
    const signature = JSON.stringify([editor?.itemId, block?.pos, details.map((el) => el.outerHTML), buttons.map((el) => el.outerHTML)]);
    if (signature === shown) return;
    shown = signature;
    panel.replaceChildren(renderElement("div", { class: "qmd-note-tools-cell" }, ...details),
      ...(buttons.length > 0 ? [toolsSection("Actions", renderElement("div", { class: "qmd-note-tools-stack" }, ...buttons))] : []));
  }

  refresh();
  return { refresh, destroy: () => panel.replaceChildren() };
}
