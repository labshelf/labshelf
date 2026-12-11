// A compiled poster's block actions on the page: the bar at the selected block's outline (move within the column and across columns,
// duplicate, delete, edit the title), their keys while the focus is on the page, and the double-click that zooms to a block.
import { renderElement, renderIcon, type IconName } from "../../../ui/dom/index.js";
import {
  deleteSourceDeckNode, duplicateSourceDeckNode, moveSourceDeckNodeTo, moveSourcePosterBlock, setSourceDeckProp,
  type SourceDeckNode, type SourceDeckPath, type SourceDeckRect,
} from "../../index.js";
import { usesMeta } from "../shell/keys.js";
import type { Stage } from "./stage.js";
import { apply } from "./workspaceEdits.js";
import { pick } from "./workspaceView.js";
import type { WorkspaceState } from "./workspaceState.js";

type BlockAction = "up" | "down" | "left" | "right" | "duplicate" | "delete";

const ACTIONS: ReadonlyArray<{ action: BlockAction; label: string; keys: string; icon: IconName }> = [
  { action: "up", label: "Move up", keys: "Alt+↑", icon: "chevron-up" },
  { action: "down", label: "Move down", keys: "Alt+↓", icon: "chevron-down" },
  { action: "left", label: "Move to the previous column", keys: "Alt+←", icon: "chevron-left" },
  { action: "right", label: "Move to the next column", keys: "Alt+→", icon: "chevron-right" },
  { action: "duplicate", label: "Duplicate", keys: "Ctrl/Cmd+D", icon: "copy" },
  { action: "delete", label: "Delete", keys: "Delete", icon: "trash" },
];

/** The screen px the bar needs above a block; a block nearer the page's top carries the bar inside its outline. */
const BAR_ROOM_PX = 36;

/** The selected block among the poster's columns: `column` and `index` count columns and the column's blocks, as the block moves do. */
interface BlockPlace {
  path: SourceDeckPath;
  node: SourceDeckNode;
  column: number;
  index: number;
  blocks: SourceDeckNode[];
  /** The tree index of each column. */
  columns: number[];
}

const blocksIn = (column: SourceDeckNode | undefined): SourceDeckNode[] => (column?.children ?? []).filter((child) => child.kind === "block");

/** The selected block of a poster's column in the main file; undefined for the preamble, a poster without columns and no selection. */
function placeOf(ws: WorkspaceState): BlockPlace | undefined {
  const [c, b] = ws.selected;
  if (ws.kind !== "poster" || ws.preamble || c === undefined || b === undefined) return undefined;
  const parent = ws.tree[c];
  const node = parent?.kind === "column" ? parent.children?.[b] : undefined;
  if (!node || node.kind !== "block" || node.file !== undefined) return undefined;
  const columns = ws.tree.flatMap((entry, at) => (entry.kind === "column" ? [at] : []));
  const blocks = blocksIn(parent);
  return { path: [c, b], node, column: columns.indexOf(c), index: blocks.indexOf(node), blocks, columns };
}

/** The tree path of the `index`-th block of the column at tree index `column`; [] when it has none there. */
function blockPath(tree: readonly SourceDeckNode[], column: number, index: number): SourceDeckPath {
  const children = tree[column]?.children ?? [];
  const child = children.indexOf(blocksIn(tree[column])[index]!);
  return child < 0 ? [] : [column, child];
}

function canAct(place: BlockPlace, action: BlockAction): boolean {
  if (action === "up") return place.index > 0;
  if (action === "down") return place.index < place.blocks.length - 1;
  if (action === "left") return place.column > 0;
  if (action === "right") return place.column < place.columns.length - 1;
  return true;
}

/** The block selected once `place`'s is deleted: the next of its column, else the previous, else the nearest column's last block. */
function neighbourAfterDelete(next: readonly SourceDeckNode[], place: BlockPlace): SourceDeckPath {
  const own = place.columns[place.column]!;
  const left = blocksIn(next[own]).length;
  if (left > 0) return blockPath(next, own, Math.min(place.index, left - 1));
  const others = place.columns.filter((column) => column !== own && blocksIn(next[column]).length > 0).sort((a, b) => Math.abs(a - own) - Math.abs(b - own));
  return others.length ? blockPath(next, others[0]!, blocksIn(next[others[0]!]).length - 1) : [];
}

/**
 * Runs `action` on the selected block as one undo step; the block stays selected by its path after the edit (after Delete, its neighbour).
 * A move or a copy leaves the page a build behind until the next one loads. False when the action does not apply.
 */
function blockAct(ws: WorkspaceState, action: BlockAction): boolean {
  const place = placeOf(ws);
  if (!place || !canAct(place, action)) return false;
  const { node, column, index, blocks, columns } = place;
  const text = ws.ports.editing.text();
  const own = columns[column]!;
  const behind = ws.pageBehind === true;
  if (action !== "delete") ws.pageBehind = true;
  let done: boolean;
  if (action === "delete") done = apply(ws, deleteSourceDeckNode(text, node), (next) => neighbourAfterDelete(next, place));
  else if (action === "duplicate") done = apply(ws, duplicateSourceDeckNode(text, node), (next) => blockPath(next, own, index + 1));
  else if (action === "up" || action === "down") {
    const to = index + (action === "up" ? -1 : 1);
    done = apply(ws, moveSourceDeckNodeTo(text, blocks, index, to), (next) => blockPath(next, own, to));
  } else {
    // The block keeps its height in the row of columns: it lands at the same index, or after the target's last block.
    const target = column + (action === "left" ? -1 : 1);
    const at = Math.min(index, blocksIn(ws.tree[columns[target]!]).length);
    done = apply(ws, moveSourcePosterBlock(ws.format, text, { column, index }, { column: target, index: at }), (next) => blockPath(next, columns[target]!, at));
  }
  if (!done) ws.pageBehind = behind;
  return done;
}

/** Writes the selected block's title as one undo step. */
function writeTitle(ws: WorkspaceState, title: string): void {
  const place = placeOf(ws);
  if (!place || title === (place.node.title ?? "")) return;
  apply(ws, setSourceDeckProp(ws.format, ws.ports.editing.text(), place.node, "title", title));
}

/** The key's block action: Alt with an arrow moves, Mod+D duplicates, Delete and Backspace delete. */
function keyAction(event: KeyboardEvent): BlockAction | undefined {
  const mod = usesMeta() ? event.metaKey : event.ctrlKey;
  if (event.altKey && !mod && !event.shiftKey) {
    return ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" } as const)[event.key as "ArrowUp"];
  }
  if (event.altKey || event.shiftKey) return undefined;
  if (mod) return event.key.toLowerCase() === "d" ? "duplicate" : undefined;
  if (event.ctrlKey || event.metaKey) return undefined;
  return event.key === "Delete" || event.key === "Backspace" ? "delete" : undefined;
}

/** What the mounted bar keeps between draws. */
interface BarState {
  ws: WorkspaceState;
  stage: Stage;
  bar: HTMLElement;
  buttons: Map<BlockAction, HTMLButtonElement>;
  titleButton: HTMLButtonElement;
  titleInput: HTMLInputElement;
  /** The box the bar keeps while the acted-on block has none in the build the page shows (a copy, a block the map lost). */
  held: { key: string; rect: SourceDeckRect } | undefined;
  /** The box the bar was last drawn at. */
  shown: SourceDeckRect | undefined;
}

/** Places the bar at the selected block's box and enables what applies; hidden without a selected block or a box for it. */
function refresh(bs: BarState): void {
  const { ws, stage, bar } = bs;
  const place = placeOf(ws);
  const key = place?.path.join(".");
  if (bs.held && (!ws.pageBehind || bs.held.key !== key)) bs.held = undefined;
  const rect = place ? ws.linking.rectOf(place.path) ?? bs.held?.rect : undefined;
  const visible = place !== undefined && rect !== undefined && rect.page === stage.page() && stage.pdf() !== undefined;
  bs.shown = visible ? rect : undefined;
  bar.hidden = !visible;
  if (!visible || !place || !rect) { setTitleEditing(bs, false); return; }
  const scale = stage.scale();
  const top = Math.max(0, rect.top) * scale;
  bar.style.left = `${Math.max(0, rect.left) * scale}px`;
  bar.style.top = `${top}px`;
  bar.classList.toggle("is-inside", top < BAR_ROOM_PX);
  // The page is the build from before the move: the bar marks the block's old place.
  bar.classList.toggle("is-behind", ws.pageBehind === true);
  for (const [action, button] of bs.buttons) button.disabled = !canAct(place, action);
  bs.titleButton.disabled = place.node.titleRange === undefined;
  if (bar.dataset["block"] !== key) setTitleEditing(bs, false);
  bar.dataset["block"] = key ?? "";
}

/** Swaps the bar's buttons for the title field, or back. */
function setTitleEditing(bs: BarState, editing: boolean): void {
  if (bs.titleInput.hidden === !editing) return;
  bs.titleInput.hidden = !editing;
  for (const button of [...bs.buttons.values(), bs.titleButton]) button.hidden = editing;
  if (!editing) return;
  bs.titleInput.value = placeOf(bs.ws)?.node.title ?? "";
  bs.titleInput.focus();
  bs.titleInput.select();
}

/** Runs a bar or key action and keeps the bar at the block's last box while the page has none for it. */
function run(bs: BarState, action: BlockAction): void {
  const before = bs.shown;
  if (!blockAct(bs.ws, action)) return;
  if (before && bs.ws.pageBehind) bs.held = { key: bs.ws.selected.slice(0, 2).join("."), rect: before };
  refresh(bs);
}

function buildBar(bs: Pick<BarState, "ws" | "stage">): BarState {
  const { stage } = bs;
  const bar = renderElement("div", { class: "dw-actionbar dw-block-bar", role: "toolbar", "aria-label": "Selected block", hidden: true });
  const state: BarState = { ...bs, bar, buttons: new Map(), titleButton: undefined as never, titleInput: undefined as never, held: undefined, shown: undefined };
  const actionButton = (label: string, hint: string, icon: IconName, onClick: () => void): HTMLButtonElement => {
    const button = renderElement("button", { type: "button", class: `dw-action${icon === "trash" ? " dw-action-danger" : ""}`, title: hint, "aria-label": label, html: renderIcon(icon) });
    // The focus stays on the page, so the keys go on working after a click (a disabled button would swallow them).
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => { stage.element.focus({ preventScroll: true }); onClick(); });
    return button;
  };
  for (const { action, label, keys, icon } of ACTIONS) state.buttons.set(action, actionButton(label, `${label} (${keys})`, icon, () => run(state, action)));
  state.titleButton = actionButton("Edit title", "Edit title", "edit", () => setTitleEditing(state, true));
  state.titleInput = renderElement("input", { type: "text", class: "dw-input dw-block-title", "aria-label": "Block title", hidden: true });
  const { titleInput } = state;
  const commit = (): void => {
    if (titleInput.hidden) return;
    const value = titleInput.value;
    setTitleEditing(state, false);
    writeTitle(state.ws, value);
  };
  titleInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); commit(); stage.element.focus({ preventScroll: true }); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setTitleEditing(state, false); stage.element.focus({ preventScroll: true }); }
  });
  titleInput.addEventListener("blur", commit);
  bar.append(...state.buttons.values(), state.titleButton, titleInput);
  // The bar is over the page: its clicks are not picks, pans or zooms of the page.
  for (const type of ["click", "dblclick", "pointerdown"]) bar.addEventListener(type, (event) => event.stopPropagation());
  return state;
}

/** A double-click on a block selects it and fits it to the stage, as Zoom to section does; on empty page it fits the page. */
function bindZoom(ws: WorkspaceState, stage: Stage): void {
  stage.sheet.addEventListener("dblclick", (event) => {
    if (!stage.pdf() || stage.element.dataset["tool"] === "hand") return;
    const bounds = stage.sheet.getBoundingClientRect();
    const scale = stage.scale();
    const point = { page: stage.page(), x: (event.clientX - bounds.left) / scale, y: (event.clientY - bounds.top) / scale };
    const path = ws.linking.blockAt(point);
    const rect = path.length ? ws.linking.rectOf(path) : undefined;
    if (!rect) { stage.surface.setZoom("fit"); return; }
    if (ws.preamble || ws.selected.slice(0, 2).join(".") !== path.join(".")) pick(ws, point);
    stage.surface.zoomToRect?.({ left: rect.left, top: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top });
  });
}

/**
 * Mounts a compiled poster's block bar over the stage's page, its keys on the stage and the double-click zoom. The stage takes the focus
 * on a click on the page, so the keys act on the block picked there and never while the focus is in the code.
 */
export function mountBlockBar(ws: WorkspaceState, stage: Stage): void {
  const bs = buildBar({ ws, stage });
  stage.addLayer(renderElement("div", { class: "dw-block-layer" }, bs.bar));
  stage.onView(() => refresh(bs));
  stage.element.tabIndex = -1;
  // The pick puts the cursor in the code, which takes the focus: the page takes it back, so its keys act on the block just picked.
  stage.sheet.addEventListener("click", () => { if (document.activeElement !== bs.titleInput) stage.element.focus({ preventScroll: true }); });
  stage.element.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]"))) return;
    const action = keyAction(event);
    if (!action || !placeOf(ws)) return;
    // Taken even when the action does not apply, so Alt with an arrow never leaves the page.
    event.preventDefault();
    run(bs, action);
  });
  bindZoom(ws, stage);
}
