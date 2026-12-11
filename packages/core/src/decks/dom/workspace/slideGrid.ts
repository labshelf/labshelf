// The slide grid of a compiled talk: every slide as a thumbnail of its first page, reordered by drag or Alt+arrows, with a per-slide menu
// (Duplicate, Delete, Move left, Move right, New slide after, Arrange) shared with the strip's cards; a double-click or Enter opens the slide. Slides are named by their index in the deck tree.
import { renderElement, showMenu, type FileDrop } from "../../../ui/dom/index.js";
import { SLIDE_ARRANGEMENTS, describeSourceDeckNode, type SlideArrangement, type SourceDeckNode, type SourceDeckPath } from "../../index.js";
import { drawPdfPage, type PdfDeck } from "../pdfDeck.js";
import { createGridCells, gridCell, markGridSelected, renderGridCells, type GridCells } from "../slideGridCells.js";
import type { PageSection } from "./linking.js";

/** The px width a cell's page is drawn at: sharp at half a wide window, where the two columns put it. */
const THUMB_WIDTH = 480;

export interface SlideGridHooks {
  select(slide: number): void;
  /** Selects the slide and opens it in Visual. */
  open(slide: number): void;
  /** Moves slide `from` to where slide `to` is now (both tree indexes of slides). */
  move(from: number, to: number): void;
  duplicate(slide: number): void;
  remove(slide: number): void;
  arrange(slide: number, arrangement: SlideArrangement): void;
  /** Adds a slide after this one and selects it. */
  newSlideAfter(slide: number): void;
  /** The first page a slide shows, 1-based; undefined before a build. */
  pageOfSlide(slide: number): number | undefined;
  /** Whether the last build marks the slide's content as overflowing it; absent, no slide is marked. */
  overflowOfSlide?(slide: number): boolean;
  /** Files dropped on a slide's cell (a project file or a uri list); absent, the cells take no file drops. */
  dropImage?(slide: number, drop: FileDrop): void;
  /** The slides and the section dividers between them, in page order. */
  units(): StripUnit[];
  selectSection(section: PageSection): void;
}

export interface SlideGrid {
  element: HTMLElement;
  render(tree: readonly SourceDeckNode[], selected: SourceDeckPath): void;
  /** Draws the thumbnails from a newly opened PDF, and the overflow badges again. */
  setPdf(pdf: PdfDeck | undefined): void;
}

/** A section divider page the build shipped, as the strip and the grid list it among the slides: its first page and the command's title. */
export interface SectionUnit { kind: "section"; section: PageSection; page: number; title: string; selected: boolean; number?: number | undefined }
/**
 * What the strip and the grid list, in page order: a slide by tree index, or a section divider. `number` is the talk's one slide number
 * (numberTalkUnits; absent for a frame Beamer does not number), and `built: false` a slide the last build did not ship.
 */
export type StripUnit = { kind: "slide"; index: number; number?: number | undefined; built?: boolean } | SectionUnit;

/** A slide's number as its card shows it, and the words its tooltip adds for a slide with no number or not built yet. */
export function slideNumberMark(unit: { number?: number | undefined; built?: boolean }): { text: string; hint: string } {
  return { text: unit.number === undefined ? "–" : String(unit.number), hint: unit.built === false ? " (not built yet)" : unit.number === undefined ? " (no slide number)" : "" };
}

/** What a slide's menu does, in the strip and in the grid alike. */
export type SlideMenuHooks = Pick<SlideGridHooks, "move" | "duplicate" | "remove" | "arrange" | "newSlideAfter">;

/** The slides before and after `slide` in `order` (tree indexes of the slides as listed). */
export function slideNeighbours(order: readonly number[], slide: number): { left: number | undefined; right: number | undefined } {
  const at = order.indexOf(slide);
  return { left: at > 0 ? order[at - 1] : undefined, right: at >= 0 ? order[at + 1] : undefined };
}

/** A slide's menu, anchored on `anchor`: the same entries, in the same order, on a grid cell and on a strip card. */
export function showSlideMenu(anchor: HTMLElement, hooks: SlideMenuHooks, order: readonly number[], slide: number): void {
  const { left, right } = slideNeighbours(order, slide);
  showMenu(anchor, [
    { label: "Duplicate", icon: "copy", onSelect: () => hooks.duplicate(slide) },
    { label: "Delete", icon: "trash", danger: true, onSelect: () => hooks.remove(slide) },
    "separator",
    { label: "Move left", disabled: left === undefined, onSelect: () => { if (left !== undefined) hooks.move(slide, left); } },
    { label: "Move right", disabled: right === undefined, onSelect: () => { if (right !== undefined) hooks.move(slide, right); } },
    { label: "New slide after", icon: "plus", onSelect: () => hooks.newSlideAfter(slide) },
    "separator",
    { label: "Arrange", icon: "grid", onSelect: () => showMenu(anchor, SLIDE_ARRANGEMENTS.map((choice) => ({ label: choice.label, onSelect: () => hooks.arrange(slide, choice.id) }))) },
  ]);
}

/** The key a section divider's cached thumbnail is kept by. */
export const sectionKey = (section: PageSection): string => `${section.file ?? ""}:${section.line}`;

/**
 * A section divider's card in the strip (`prefix` dw-thumb) or the grid (dsh-grid): its page in `canvas`, a Section mark and its title.
 * A click selects it; it has no menu and is not dragged.
 */
export function sectionCard(unit: SectionUnit, canvas: HTMLCanvasElement, prefix: "dw-thumb" | "dsh-grid", select: (section: PageSection) => void): HTMLElement {
  const card = renderElement("button", {
    type: "button", class: `${prefix === "dsh-grid" ? "dsh-grid-option" : "dw-thumb"} dw-section-card`, role: prefix === "dsh-grid" ? "option" : "treeitem",
    "aria-selected": String(unit.selected), "data-section": sectionKey(unit.section), title: unit.title,
  }, renderElement("span", { class: `${prefix}-frame` }, canvas), renderElement("span", { class: `${prefix}-title` },
    ...(unit.number === undefined ? [] : [renderElement("span", { class: "dw-section-number", text: String(unit.number) }), document.createTextNode(" ")]),
    renderElement("span", { class: "dw-section-mark", text: "Section" }), document.createTextNode(` ${unit.title}`)));
  card.addEventListener("click", () => select(unit.section));
  return card;
}

/** The Overflow pill a slide's grid cell or structure thumbnail shows when its content does not fit the slide. */
export function overflowBadge(): HTMLElement {
  return renderElement("span", { class: "dsh-overflow-badge", title: "Content overflows this slide", text: "Overflow" });
}

/** What one grid keeps between renders. */
interface GridState {
  hooks: SlideGridHooks;
  /** The shared cells; their slides are tree indexes. */
  cells: GridCells;
  pdf: PdfDeck | undefined;
  /** Each cell's page, by slide index or section key. */
  thumbs: Map<string, HTMLCanvasElement>;
}

function thumbOf(gs: GridState, key: string): HTMLCanvasElement {
  let canvas = gs.thumbs.get(key);
  if (!canvas) { canvas = renderElement("canvas", { class: "dsh-grid-canvas" }); gs.thumbs.set(key, canvas); }
  return canvas;
}

/** A cell's thumbnail key and page: a slide's first page, or a section divider's. */
const thumbKey = (unit: StripUnit): string => (unit.kind === "slide" ? String(unit.index) : `s:${sectionKey(unit.section)}`);

function createCell(gs: GridState, node: SourceDeckNode, unit: Extract<StripUnit, { kind: "slide" }>, selected: boolean): HTMLElement {
  const slide = unit.index;
  const mark = slideNumberMark(unit);
  const title = `${describeSourceDeckNode(node, slide)}${mark.hint}`;
  const page = gs.hooks.pageOfSlide(slide);
  return gridCell(gs.cells, {
    slide, number: mark.text, title: describeSourceDeckNode(node, slide), hint: title, selected, attrs: { "data-built": String(unit.built !== false) },
    thumb: thumbOf(gs, String(slide)), empty: page === undefined, badges: gs.hooks.overflowOfSlide?.(slide) ? [overflowBadge()] : [],
  });
}

async function drawThumbs(gs: GridState, current: PdfDeck): Promise<void> {
  for (const unit of gs.hooks.units()) {
    if (gs.pdf !== current) return;
    const page = unit.kind === "slide" ? gs.hooks.pageOfSlide(unit.index) : unit.page;
    if (page !== undefined) await drawPdfPage(current, thumbOf(gs, thumbKey(unit)), page, THUMB_WIDTH);
  }
}

export function createSlideGrid(hooks: SlideGridHooks): SlideGrid {
  // Delete and Mod+D are the workspace's keys, which act on the selected slide: the cells leave them to it.
  const cells: GridCells = createGridCells({
    select: hooks.select, open: hooks.open, move: hooks.move, showMenu: (slide, anchor) => showSlideMenu(anchor, hooks, cells.slides, slide),
    ...(hooks.dropImage ? { dropImage: hooks.dropImage } : {}),
  }, "Slide grid");
  const { list } = cells;
  const element = renderElement("section", { class: "dw-slide-grid", "aria-label": "Slides" }, list);
  const gs: GridState = { hooks, cells, pdf: undefined, thumbs: new Map() };
  let tree: readonly SourceDeckNode[] = [];
  let selected: SourceDeckPath = [];

  /** The same tree again only moves the selection, so a cell under the pointer or the focus stays the same element. */
  const markSelected = (): void => {
    const section = hooks.units().find((unit): unit is SectionUnit => unit.kind === "section" && unit.selected);
    markGridSelected(cells, (option) => (section ? option.dataset["section"] === sectionKey(section.section) : option.dataset["slide"] === String(selected[0])));
  };
  const render = (): void => {
    const units = hooks.units();
    cells.slides = units.flatMap((unit) => (unit.kind === "slide" ? [unit.index] : []));
    const known = new Set(units.map(thumbKey));
    for (const key of gs.thumbs.keys()) if (!known.has(key)) gs.thumbs.delete(key);
    const anySection = units.some((unit) => unit.kind === "section" && unit.selected);
    renderGridCells(cells, units.map((unit) => (unit.kind === "section"
      ? renderElement("div", { class: "dsh-grid-cell", role: "presentation" }, sectionCard(unit, thumbOf(gs, thumbKey(unit)), "dsh-grid", hooks.selectSection))
      : createCell(gs, tree[unit.index]!, unit, !anySection && selected[0] === unit.index))));
  };

  return {
    element,
    render(nextTree, nextSelected) {
      const same = nextTree === tree && list.childElementCount > 0;
      tree = nextTree; selected = nextSelected;
      if (same) markSelected(); else render();
    },
    setPdf(next) {
      gs.pdf = next;
      if (!next) return;
      render();
      void drawThumbs(gs, next);
    },
  };
}
