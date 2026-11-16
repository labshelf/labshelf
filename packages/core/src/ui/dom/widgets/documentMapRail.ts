// The document map rail drawn in the sash between an article's code and its PDF preview, from the layouts the reader sends over a rail
// channel: two bubbles over the sash's middle, wider than it, so they rest on the edges of both cards. One holds the two sync arrows;
// the one under it holds the outline, a short stack of dashes that opens into a panel of titles, and folds down to its button.
// The sash under them stays as thin as any other and still drags.
import { createDebouncer } from "../../../async/index.js";
import { renderElement } from "../dom.js";
import { renderIcon, type IconName } from "../../icons/index.js";
import type { RailMark, RailMarkKind, ReaderToRail, RailToReader, ViewRailChannel } from "./railChannel.js";

const COLLAPSED_KEY = "labshelf.preview.documentMap.collapsed";
/** The sash's class while it carries the rail: without its grip, the bubbles over its middle. */
export const SASH_RAIL_CLASS = "ls-split-sash--rail";

// A pointer resting on one of the bubbles' buttons this long shows its tooltip.
const TIP_MS = 350;
// A pointer resting on a row this long opens the panel, so crossing the bubble does not; it closes this long after the pointer left the stack and the panel.
const PANEL_OPEN_MS = 140;
const PANEL_CLOSE_MS = 260;
// The panel keeps this far, in pixels, from the rail's top and bottom.
const PANEL_MARGIN = 8;

const MARKS: Record<RailMarkKind, { one: string; many: string; icon: IconName }> = {
  comment: { one: "Comment", many: "comments", icon: "message" },
  edit: { one: "Suggested edit", many: "suggested edits", icon: "review" },
  equation: { one: "Equation", many: "equations", icon: "sigma" },
  figure: { one: "Figure", many: "figures", icon: "image" },
  table: { one: "Table", many: "tables", icon: "table" },
  image: { one: "Image", many: "images", icon: "image" },
};
// The marks someone has to answer: the only ones with a dot of their own on the stack.
const REVIEW_KINDS: ReadonlySet<RailMarkKind> = new Set<RailMarkKind>(["comment", "edit"]);
// The stack stays a few dashes a glance takes in: past this many headings it drops the deepest level, then the next; the panel lists them all.
const STACK_HEADINGS = 32;

export interface DocumentMapRailOptions {
  /** Whether the keys are a Mac's; read from the browser when absent. */
  mac?: boolean;
}

export interface DocumentMapRailView {
  /** Removes the rail and gives the sash back its grip. */
  dispose(): void;
}

type Go = Extract<RailToReader, { type: "go" }>;

/** One line of the outline, in source order. */
interface Entry {
  go: Go;
  /** The indent of its line in the panel. */
  depth: number;
  /** The text of its line. */
  title: string;
  /** Where it is in the source, for a heading. */
  place?: string;
  number?: number;
  kind?: RailMarkKind;
  /** The entry whose row on the stack stands for it: itself, or the heading above a mark without a dot. */
  row?: number;
}

const isMacPlatform = (): boolean => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

function readCollapsed(): boolean {
  try { return localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return false; }
}

function storeCollapsed(collapsed: boolean): void {
  try { localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0"); } catch { /* storage is optional: the outline opens unfolded next time */ }
}

function markTitle(mark: RailMark): string {
  const names = MARKS[mark.kind] ?? { one: mark.kind, many: mark.kind };
  if (mark.count && mark.count > 1) { return `${mark.count} ${names.many}`; }
  return mark.label ? `${names.one} · ${mark.label}` : names.one;
}

/** The deepest heading level the stack draws: the deepest whose headings, with those above them, still fit a glance. */
function readStackDepth(layout: ReaderToRail): number {
  const upTo = (depth: number): number => layout.headings.filter((heading) => heading.depth <= depth).length;
  return [2, 1].find((depth) => upTo(depth) <= STACK_HEADINGS) ?? 0;
}

/** The layout's headings with the marks under each, in source order. */
function listEntries(layout: ReaderToRail): Entry[] {
  const under = new Map<number, number[]>();
  layout.marks.forEach((mark, index) => {
    const marks = under.get(mark.under) ?? [];
    marks.push(index);
    under.set(mark.under, marks);
  });
  const stackDepth = readStackDepth(layout);
  const entries: Entry[] = [];
  // The row of the last heading the stack draws, which stands for the deeper headings and the marks without a dot after it.
  let row: number | undefined;
  const addMarks = (heading: number, depth: number): void => {
    for (const index of under.get(heading) ?? []) {
      const mark = layout.marks[index]!;
      const own = REVIEW_KINDS.has(mark.kind) ? entries.length : row;
      entries.push({ go: { type: "go", entry: "mark", index }, depth, title: markTitle(mark), kind: mark.kind, ...(own !== undefined ? { row: own } : {}) });
    }
  };
  addMarks(-1, 0);
  layout.headings.forEach((heading, index) => {
    if (heading.depth <= stackDepth) { row = entries.length; }
    entries.push({
      go: { type: "go", entry: "heading", index }, depth: heading.depth, title: heading.title, place: `${heading.file}:${heading.line}`,
      ...(row !== undefined ? { row } : {}), ...(heading.number !== undefined ? { number: heading.number } : {}),
    });
    addMarks(index, heading.depth + 1);
  });
  return entries;
}

/** A row of the stack: a dash that shortens with a heading's depth, a dot for a comment or a suggested edit. */
function stackRow(entry: Entry, at: number): HTMLElement {
  return renderElement("button", {
    class: "ls-docmap-row", type: "button", tabindex: "-1", "data-at": String(at), "aria-label": entry.title,
    ...(entry.kind ? { "data-kind": entry.kind } : { "data-depth": String(entry.depth) }),
  });
}

/** A line of the panel: a heading with the top level's number, or a mark with its kind's icon. */
function panelItem(entry: Entry, at: number): HTMLElement {
  const lead = entry.kind
    ? renderElement("span", { class: "ls-docmap-glyph", html: renderIcon(MARKS[entry.kind]?.icon ?? "circle-small-filled") })
    : entry.number !== undefined ? renderElement("span", { class: "ls-docmap-number" }, String(entry.number)) : null;
  return renderElement("button", {
    class: "ls-docmap-item", type: "button", tabindex: "-1", "data-at": String(at), style: `--ls-docmap-depth:${entry.depth}`,
    ...(entry.kind ? { "data-kind": entry.kind } : { "data-depth": String(entry.depth) }),
    ...(entry.row !== undefined ? { "data-row": String(entry.row) } : {}),
    ...(entry.place ? { title: entry.place } : {}),
  }, lead, renderElement("span", { class: "ls-docmap-title" }, entry.title));
}

function bubbleButton(className: string, glyph: IconName, onClick: () => void): HTMLButtonElement {
  const button = renderElement("button", { class: `ls-docmap-button ${className}`, type: "button", html: renderIcon(glyph) });
  button.addEventListener("click", onClick);
  return button;
}

interface RailParts {
  rail: HTMLElement;
  /** Holds the two bubbles, the arrows' in the sash's middle whatever the outline's holds. */
  bubbles: HTMLElement;
  stack: HTMLElement;
  panel: HTMLElement;
  tip: HTMLElement;
}

/**
 * Draws the document map into `sash` (a sash wired by attachSplitSash) from what `channel` brings; hidden until the first layout.
 * The bubbles and the panel stop pointerdown so a click never starts a drag; a press on the sash itself still resizes the split.
 * While it shows, Ctrl+→ in the code beside the sash shows the editor's selection in the PDF (on a Mac the cursor too, and Ctrl+← the PDF's place in the code).
 */
export function mountDocumentMapRail(sash: HTMLElement, channel: ViewRailChannel, options: DocumentMapRailOptions = {}): DocumentMapRailView {
  const mac = options.mac ?? isMacPlatform();
  const rail = renderElement("nav", { class: "ls-docmap", "aria-label": "Document map", hidden: "" });
  const parts: RailParts = {
    rail,
    bubbles: renderElement("div", { class: "ls-docmap-bubbles" }),
    stack: renderElement("div", { class: "ls-docmap-stack" }),
    panel: renderElement("div", { class: "ls-docmap-panel", hidden: "" }),
    tip: renderElement("div", { class: "ls-docmap-tip", role: "tooltip", hidden: "" }),
  };
  rail.append(parts.bubbles, parts.panel, parts.tip);
  sash.append(rail);

  let entries: Entry[] = [];
  const outline = wireOutline(parts, (at) => { const entry = entries[at]; if (entry) { channel.post(entry.go); } });
  const bubbles = renderBubbles(parts, channel, mac, outline.close);
  const offKeys = wireSyncKeys(sash, channel, mac, () => !rail.hidden);
  const off = channel.onMessage((message) => {
    if (message.type !== "layout") { return; }
    entries = listEntries(message);
    const rows = entries.flatMap((entry, at) => (entry.row === at ? [stackRow(entry, at)] : []));
    // The rows are one tab stop; the arrows move along them.
    rows[0]?.setAttribute("tabindex", "0");
    parts.stack.replaceChildren(...rows);
    parts.panel.replaceChildren(...entries.map(panelItem));
    rail.hidden = false;
    sash.classList.add(SASH_RAIL_CLASS);
    bubbles.setEmpty(entries.length === 0);
  });
  channel.post({ type: "hello" });
  return {
    dispose() {
      off();
      offKeys();
      outline.dispose();
      bubbles.dispose();
      rail.remove();
      sash.classList.remove(SASH_RAIL_CLASS);
    },
  };
}

/**
 * The two bubbles: the sync arrows, and under them the outline with the button that folds it down to itself, a choice kept across
 * pages. A document without headings or marks has no outline bubble.
 */
function renderBubbles({ rail, bubbles, stack, tip }: RailParts, channel: ViewRailChannel, mac: boolean, closePanel: () => void): { setEmpty(empty: boolean): void; dispose(): void } {
  let collapsed = readCollapsed();
  const keys = (arrow: string): string => (mac ? `⌃${arrow}` : `Ctrl+${arrow}`);
  const describe = (button: HTMLElement, label: string, shortcut?: string): void => {
    button.setAttribute("aria-label", label);
    button.dataset["tip"] = label;
    if (shortcut) { button.dataset["keys"] = shortcut; }
  };
  const apply = (): void => {
    rail.toggleAttribute("data-collapsed", collapsed);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    describe(toggle, collapsed ? "Show the document map" : "Hide the document map");
  };
  const toPdf = bubbleButton("ls-docmap-to-pdf", "arrow-right", () => channel.post({ type: "toPdf" }));
  const toSource = bubbleButton("ls-docmap-to-source", "arrow-left", () => channel.post({ type: "toSource" }));
  const toggle = bubbleButton("ls-docmap-toggle", "align-left", () => {
    collapsed = !collapsed;
    storeCollapsed(collapsed);
    closePanel();
    apply();
  });
  describe(toPdf, "Show the editor's cursor in the PDF", keys("→"));
  describe(toSource, "Show this place of the PDF in the code", keys("←"));
  toPdf.setAttribute("aria-keyshortcuts", "Control+ArrowRight");
  toSource.setAttribute("aria-keyshortcuts", "Control+ArrowLeft");
  const outline = renderElement("div", { class: "ls-docmap-bubble ls-docmap-outline", hidden: "" }, toggle, stack);
  bubbles.append(renderElement("div", { class: "ls-docmap-bubble ls-docmap-sync", role: "group", "aria-label": "Sync the code and the PDF" }, toPdf, toSource), outline);
  apply();
  const hideTip = wireBubbleTips(rail, bubbles, tip);
  return { setEmpty(empty) { outline.hidden = empty; }, dispose: hideTip };
}

/**
 * The tooltips of the bubbles' buttons, toward the PDF: a button's label and its keys once the pointer rests on it, or at once on keyboard focus.
 * @returns the function that hides the tooltip and drops a waiting one.
 */
function wireBubbleTips(rail: HTMLElement, bubbles: HTMLElement, tip: HTMLElement): () => void {
  const buttonOf = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>(".ls-docmap-button") : null);
  const show = (button: HTMLElement): void => {
    const keys = button.dataset["keys"];
    tip.replaceChildren(renderElement("span", {}, button.dataset["tip"] ?? ""), ...(keys ? [renderElement("kbd", {}, keys)] : []));
    const box = button.getBoundingClientRect();
    tip.style.top = `${box.top + box.height / 2 - rail.getBoundingClientRect().top}px`;
    tip.hidden = false;
  };
  const showLater = createDebouncer(show, TIP_MS);
  const hide = (): void => { showLater.cancel(); tip.hidden = true; };
  bubbles.addEventListener("pointerover", (event) => { const button = buttonOf(event.target); if (button && tip.hidden) { showLater.call(button); } });
  bubbles.addEventListener("pointerout", (event) => { if (buttonOf(event.target)) { hide(); } });
  // A click focuses its button too; only focus that came by keyboard shows the tip at once.
  let pressed = false;
  bubbles.addEventListener("pointerdown", () => { pressed = true; });
  bubbles.addEventListener("focusin", (event) => { const button = buttonOf(event.target); if (button && !pressed) { show(button); } });
  bubbles.addEventListener("focusout", () => { pressed = false; hide(); });
  bubbles.addEventListener("click", hide);
  return hide;
}

const atOf = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>("[data-at]") : null);

/** Puts the opening panel beside the lit row, its lit line level with the row where the rail's height allows; it stays there while open. */
function placePanel(rail: HTMLElement, panel: HTMLElement): void {
  const line = panel.querySelector<HTMLElement>("[data-active]");
  const row = rail.querySelector<HTMLElement>(".ls-docmap-row[data-active]");
  panel.style.top = `${PANEL_MARGIN}px`;
  line?.scrollIntoView?.({ block: "nearest" });
  if (!line || !row) { return; }
  const middle = (node: HTMLElement): number => { const box = node.getBoundingClientRect(); return box.top + box.height / 2; };
  const top = PANEL_MARGIN + middle(row) - middle(line);
  panel.style.top = `${Math.max(PANEL_MARGIN, Math.min(rail.clientHeight - panel.offsetHeight - PANEL_MARGIN, top))}px`;
}

/** The stack's keyboard: Escape closes the panel, and the arrows move the focus along the rows, which are one tab stop. */
function wireRowKeys(stack: HTMLElement, close: () => void): void {
  stack.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { close(); return; }
    const row = atOf(event.target);
    const next = event.key === "ArrowDown" ? row?.nextElementSibling : event.key === "ArrowUp" ? row?.previousElementSibling : null;
    if (!(next instanceof HTMLElement)) { return; }
    event.preventDefault();
    next.focus();
  });
}

/**
 * Wires the outline: `go` runs with the entry of a clicked row or line. The panel opens once the pointer rests on a row (or a row has the
 * keyboard's focus), beside that row, and stays while the pointer is on the stack or on it; the row and the line of one entry light up
 * together. A press on a bubble or in the panel is a click and never reaches the sash; one anywhere else in the rail starts the sash's
 * drag, which closes the panel.
 */
function wireOutline({ rail, stack, panel }: RailParts, go: (at: number) => void): { close(): void; dispose(): void } {
  const light = (node: HTMLElement | null, scroll: boolean): void => {
    for (const lit of rail.querySelectorAll("[data-active]")) { lit.removeAttribute("data-active"); }
    if (!node) { return; }
    const line = panel.querySelector<HTMLElement>(`[data-at="${node.dataset["at"]}"]`);
    const row = stack.querySelector<HTMLElement>(`[data-at="${line?.dataset["row"] ?? node.dataset["at"]}"]`);
    line?.setAttribute("data-active", "");
    row?.setAttribute("data-active", "");
    if (scroll) { line?.scrollIntoView?.({ block: "nearest" }); }
  };
  const open = (): void => {
    closing.cancel();
    if (!panel.hidden || panel.childElementCount === 0) { return; }
    panel.hidden = false;
    placePanel(rail, panel);
  };
  const close = (): void => { opening.cancel(); closing.cancel(); panel.hidden = true; light(null, false); };
  const opening = createDebouncer(open, PANEL_OPEN_MS);
  const closing = createDebouncer(close, PANEL_CLOSE_MS);

  rail.addEventListener("pointerdown", (event) => {
    if (event.target instanceof Element && event.target.closest(".ls-docmap-bubble, .ls-docmap-panel")) { event.stopPropagation(); } else { close(); }
  });
  wireRowKeys(stack, close);
  for (const part of [stack, panel]) {
    part.addEventListener("click", (event) => { const node = atOf(event.target); if (node) { go(Number(node.dataset["at"])); } });
    part.addEventListener("pointerenter", () => closing.cancel());
    part.addEventListener("pointerleave", () => { opening.cancel(); closing.call(); });
  }
  stack.addEventListener("pointerover", (event) => {
    const row = atOf(event.target);
    if (!row) { return; }
    light(row, true);
    if (panel.hidden) { opening.call(); }
  });
  panel.addEventListener("pointerover", (event) => { const line = atOf(event.target); if (line) { light(line, false); } });
  stack.addEventListener("focusin", (event) => { light(atOf(event.target), true); opening.cancel(); open(); });
  stack.addEventListener("focusout", (event) => { if (!(event.relatedTarget instanceof Node && rail.contains(event.relatedTarget))) { close(); } });
  return { close, dispose() { opening.cancel(); closing.cancel(); } };
}

/** Whether the text selected in the page starts before `sash`, in the code beside it. */
function hasCodeSelection(sash: HTMLElement): boolean {
  const selection = sash.ownerDocument.getSelection();
  const anchor = selection && !selection.isCollapsed ? selection.anchorNode : null;
  return anchor !== null && (sash.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
}

/**
 * The sync keys in the code beside the sash, before the editor reads them: Ctrl+→ shows the selection in the PDF. On a Mac, where
 * Ctrl+arrows mean nothing to an editor, it shows the cursor's place too and Ctrl+← brings the PDF's place to the code; elsewhere they
 * move by word, so only a selection sends Ctrl+→ to the PDF. Keys pressed in the PDF's own pane are the reader's (keymap.ts).
 * @returns the function that stops listening.
 */
function wireSyncKeys(sash: HTMLElement, channel: ViewRailChannel, mac: boolean, shown: () => boolean): () => void {
  const split = sash.parentElement;
  if (!split) { return () => undefined; }
  const onKey = (event: KeyboardEvent): void => {
    if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) { return; }
    const type = event.key === "ArrowRight" ? "toPdf" : event.key === "ArrowLeft" ? "toSource" : undefined;
    const target = event.target;
    if (!type || !(target instanceof Element) || !shown() || getComputedStyle(sash).display === "none") { return; }
    const inCode = (sash.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_PRECEDING) !== 0 && split.contains(target);
    if (!inCode || target.closest("input, textarea, select")) { return; }
    if (!mac && !(type === "toPdf" && hasCodeSelection(sash))) { return; }
    event.preventDefault();
    event.stopPropagation();
    channel.post({ type });
  };
  split.addEventListener("keydown", onKey, true);
  return () => split.removeEventListener("keydown", onKey, true);
}
