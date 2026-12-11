// The cells of a slide grid, shared by the compiled talk's grid (workspace/slideGrid.ts) and the HTML talk's (shell/html/grid.ts): one
// cell with its thumbnail, number, title and menu button, the focus movement, the drag and key reorder, and the selection after a render.
// Slides are named by the ids the owner gives (`slides`, in order); the owner supplies each cell's thumbnail element and its menu.
import { acceptsFileDrop, readFileDrop, renderElement, renderIcon, type FileDrop } from "../../ui/dom/index.js";

export interface GridCellHooks {
  select(slide: number): void;
  /** Enter or a double-click on a cell. */
  open(slide: number): void;
  /** Moves slide `from` to where slide `to` is now. */
  move(from: number, to: number): void;
  /** Shows the cell's menu at `anchor`: the "more" button, a right-click or the context-menu key. */
  showMenu(slide: number, anchor: HTMLElement): void;
  /** Mod+D on a cell; absent, the key is left to the page. */
  duplicate?(slide: number): void;
  /** Delete or Backspace on a cell; absent, the key is left to the page. */
  remove?(slide: number): void;
  /** Files dropped on a slide's cell (a project file or a uri list); absent, the cells take no file drops. */
  dropImage?(slide: number, drop: FileDrop): void;
}

/** What a grid's cells share between renders. */
export interface GridCells {
  hooks: GridCellHooks;
  list: HTMLElement;
  /** The ids of the slides, in order. */
  slides: number[];
  dragFrom: number;
}

export interface GridCellSpec {
  slide: number;
  /** The slide's number as the caption shows it. */
  number: string;
  /** The caption's title. */
  title: string;
  /** The tooltip, when it says more than the title. */
  hint?: string;
  /** The accessible name, when it is not the caption. */
  label?: string;
  /** More attributes of the option. */
  attrs?: Readonly<Record<string, string>>;
  selected: boolean;
  thumb: HTMLElement;
  /** Whether there is nothing to draw in the thumbnail yet. */
  empty: boolean;
  badges?: readonly HTMLElement[];
}

export function createGridCells(hooks: GridCellHooks, label: string): GridCells {
  const list = renderElement("div", { class: "dsh-grid-list", role: "listbox", "aria-label": label, "aria-orientation": "horizontal" });
  return { hooks, list, slides: [], dragFrom: -1 };
}

/** The slide whose place a drop takes: before or after the target by the pointer's half, counted in the order without the dragged slide. */
function dropTarget(g: GridCells, from: number, target: number, after: boolean): number | undefined {
  const order = g.slides;
  const fromAt = order.indexOf(from); const targetAt = order.indexOf(target);
  if (fromAt < 0 || targetAt < 0) return undefined;
  const to = after ? targetAt + (fromAt < targetAt ? 0 : 1) : targetAt - (fromAt < targetAt ? 1 : 0);
  return to === fromAt ? undefined : order[to];
}

/** A drag from outside the grid that carries files the grid's dropImage hook takes. */
const takesFiles = (g: GridCells, event: DragEvent): boolean => g.dragFrom < 0 && g.hooks.dropImage !== undefined && acceptsFileDrop(event.dataTransfer?.types);

function bindDrag(g: GridCells, cell: HTMLElement, slide: number): void {
  const clear = (): void => { cell.classList.remove("is-drop-before", "is-drop-after", "is-drop-target"); };
  const isAfter = (event: MouseEvent): boolean => { const box = cell.getBoundingClientRect(); return event.clientX >= box.left + box.width / 2; };
  cell.addEventListener("dragstart", (event) => {
    g.dragFrom = slide;
    const transfer = (event as DragEvent).dataTransfer;
    if (transfer) { transfer.effectAllowed = "move"; transfer.setData("text/plain", String(slide + 1)); }
  });
  cell.addEventListener("dragover", (event) => {
    if (takesFiles(g, event)) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      cell.classList.add("is-drop-target");
      return;
    }
    if (g.dragFrom < 0) return;
    event.preventDefault();
    const after = isAfter(event);
    cell.classList.toggle("is-drop-after", after);
    cell.classList.toggle("is-drop-before", !after);
  });
  cell.addEventListener("dragleave", clear);
  cell.addEventListener("drop", (event) => {
    clear();
    if (takesFiles(g, event)) { event.preventDefault(); g.hooks.dropImage!(slide, readFileDrop(event.dataTransfer)); return; }
    event.preventDefault();
    const from = g.dragFrom;
    g.dragFrom = -1;
    if (from < 0) return;
    const to = dropTarget(g, from, slide, isAfter(event));
    if (to !== undefined) g.hooks.move(from, to);
  });
  cell.addEventListener("dragend", () => { g.dragFrom = -1; for (const other of g.list.children) other.classList.remove("is-drop-before", "is-drop-after"); });
}

/** The slide a row above or below `cell`: the cell as many places away as the first row holds; undefined at an edge or on a cell that is no slide. */
function slideByRow(g: GridCells, cell: Element, down: boolean): number | undefined {
  const cells = [...g.list.children];
  const top = cells[0]?.getBoundingClientRect().top;
  const columns = Math.max(1, cells.findIndex((other) => other.getBoundingClientRect().top !== top));
  const slide = cells[cells.indexOf(cell) + (down ? columns : -columns)]?.querySelector<HTMLElement>("[data-slide]")?.dataset["slide"];
  return slide === undefined ? undefined : Number(slide);
}

/** The slide an arrow, Home or End leads to from `slide`; undefined when there is none there, null for any other key. */
function neighbourOf(g: GridCells, cell: Element, slide: number, key: string): number | undefined | null {
  const at = g.slides.indexOf(slide);
  const other = (found: number | undefined): number | undefined => (found === slide ? undefined : found);
  switch (key) {
    case "ArrowLeft": return g.slides[at - 1];
    case "ArrowRight": return g.slides[at + 1];
    case "ArrowUp": return slideByRow(g, cell, false);
    case "ArrowDown": return slideByRow(g, cell, true);
    case "Home": return other(g.slides[0]);
    case "End": return other(g.slides[g.slides.length - 1]);
    default: return null;
  }
}

function onCellKey(g: GridCells, event: KeyboardEvent, cell: Element, slide: number): void {
  const plain = !event.altKey && !event.shiftKey;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d") {
    if (plain && g.hooks.duplicate) { event.preventDefault(); g.hooks.duplicate(slide); }
    return;
  }
  if (event.key === "Enter" && !event.altKey) { event.preventDefault(); g.hooks.open(slide); return; }
  if ((event.key === "Delete" || event.key === "Backspace") && plain && g.hooks.remove) { event.preventDefault(); g.hooks.remove(slide); return; }
  const neighbour = neighbourOf(g, cell, slide, event.key);
  if (neighbour === null) return;
  event.preventDefault();
  if (neighbour === undefined) return;
  if (event.altKey) g.hooks.move(slide, neighbour); else g.hooks.select(neighbour);
}

/** One slide's cell: the option (thumbnail, number, title, badges) and the menu button beside it, dragged to reorder. */
export function gridCell(g: GridCells, spec: GridCellSpec): HTMLElement {
  const { slide } = spec;
  const option = renderElement("button", {
    type: "button", class: "dsh-grid-option", role: "option", "aria-selected": String(spec.selected), "data-slide": String(slide), title: spec.hint ?? spec.title, tabindex: spec.selected ? "0" : "-1",
    ...(spec.label ? { "aria-label": spec.label } : {}), ...spec.attrs,
  },
    renderElement("span", { class: "dsh-grid-frame", "data-empty": String(spec.empty) }, spec.thumb),
    renderElement("span", { class: "dsh-grid-caption" },
      renderElement("span", { class: "dsh-grid-number", text: spec.number }), renderElement("span", { class: "dsh-grid-title", text: spec.title }),
      ...(spec.badges ?? [])));
  const actions = renderElement("button", { type: "button", class: "dsh-grid-actions", title: "Slide actions", "aria-label": "Slide actions", html: renderIcon("more") });
  const cell = renderElement("div", { class: "dsh-grid-cell", role: "presentation", draggable: "true" }, option, actions);
  option.addEventListener("click", () => g.hooks.select(slide));
  option.addEventListener("dblclick", () => g.hooks.open(slide));
  option.addEventListener("keydown", (event) => onCellKey(g, event, cell, slide));
  actions.addEventListener("click", () => g.hooks.showMenu(slide, actions));
  cell.addEventListener("contextmenu", (event) => { event.preventDefault(); g.hooks.showMenu(slide, actions); });
  bindDrag(g, cell, slide);
  return cell;
}

/** Replaces the grid's cells; the selected one keeps the focus the list had and is brought into view. */
export function renderGridCells(g: GridCells, cells: readonly HTMLElement[]): void {
  const hadFocus = g.list.contains(g.list.ownerDocument.activeElement);
  g.list.replaceChildren(...cells);
  const current = g.list.querySelector<HTMLElement>('[aria-selected="true"]');
  if (hadFocus) current?.focus({ preventScroll: true });
  current?.scrollIntoView?.({ block: "nearest" });
}

/** Moves the selection over the cells as they are, so a cell under the pointer stays the same element; a focused cell hands the focus on. */
export function markGridSelected(g: GridCells, isSelected: (option: HTMLElement) => boolean): void {
  const focused = g.list.ownerDocument.activeElement;
  const follows = focused instanceof HTMLElement && focused.getAttribute("role") === "option" && g.list.contains(focused);
  for (const option of g.list.querySelectorAll<HTMLElement>('[role="option"]')) {
    const on = isSelected(option);
    option.setAttribute("aria-selected", String(on));
    option.tabIndex = on ? 0 : -1;
    if (on && follows && option !== focused) { option.focus({ preventScroll: true }); option.scrollIntoView?.({ block: "nearest" }); }
  }
}
