// A talk's slide strip under the page while the code shows one unit at a time: the Preamble, the slides and the section dividers the build
// shipped between them, each with its page, then New slide. A slide's card has the Grid cell's menu and keys.
import { attachFileDrop, renderElement, renderIcon, showMenu, type FileDrop } from "../../../ui/dom/index.js";
import { SLIDE_LAYOUTS, describeSourceDeckNode, type SlideLayout, type SourceDeckNode, type SourceDeckPath } from "../../index.js";
import { drawPdfPage, type PdfDeck } from "../pdfDeck.js";
import type { PageSection } from "./linking.js";
import { overflowBadge, sectionCard, sectionKey, showSlideMenu, slideNeighbours, slideNumberMark, type SlideMenuHooks, type StripUnit } from "./slideGrid.js";

const THUMB_WIDTH = 160;

export interface StructurePanelHooks {
  select(path: SourceDeckPath): void;
  selectPreamble(): void;
  selectSection(section: PageSection): void;
  newSlide(layout: SlideLayout): void;
  /** The first page each slide shows, 1-based; undefined before a build. */
  pageOfSlide(slide: number): number | undefined;
  /** The slides and the section dividers between them, in page order. */
  units(): StripUnit[];
  /** Whether the last build marks the slide's content as overflowing it; absent, no slide is marked. */
  overflowOfSlide?(slide: number): boolean;
  /** Files dropped on a slide's thumbnail (a project file or a uri list); absent, thumbnails take no file drops. */
  dropImage?(path: SourceDeckPath, drop: FileDrop): void;
  /** A slide card's actions, the Grid's; absent, the cards have no menu and no action keys. */
  actions?: SlideMenuHooks & { /** Selects the slide and puts the cursor in its code. */ openCode(slide: number): void };
}

export interface StructurePanel {
  element: HTMLElement;
  /** `preamble`: the Preamble card is the selected one. */
  render(tree: readonly SourceDeckNode[], selected: SourceDeckPath, preamble?: boolean): void;
  /** Draws the thumbnails from a newly opened PDF. */
  setPdf(pdf: PdfDeck | undefined): void;
}

/** What one strip keeps between renders. */
interface StripState {
  hooks: StructurePanelHooks;
  list: HTMLElement;
  pdf: PdfDeck | undefined;
  tree: readonly SourceDeckNode[];
  selected: SourceDeckPath;
  preamble: boolean;
  /** Each card's page, by slide index or section key. */
  thumbs: Map<string, HTMLCanvasElement>;
  /** The tree indexes of the slides, as listed. */
  slides: number[];
}

const keyOf = (unit: StripUnit): string => (unit.kind === "slide" ? String(unit.index) : `s:${sectionKey(unit.section)}`);

function thumbOf(ss: StripState, key: string): HTMLCanvasElement {
  let canvas = ss.thumbs.get(key);
  if (!canvas) { canvas = renderElement("canvas", { class: "dw-thumb-canvas" }); ss.thumbs.set(key, canvas); }
  return canvas;
}

/** The Preamble card before the slides: the lines before the first one. */
function preambleCard(ss: StripState): HTMLElement {
  const item = renderElement("button", { type: "button", class: "dw-preamble", role: "treeitem", "aria-selected": String(ss.preamble), title: "Packages, theme and title page settings" });
  item.insertAdjacentHTML("afterbegin", renderIcon("code"));
  item.append(renderElement("span", { text: "Preamble" }));
  item.addEventListener("click", () => ss.hooks.selectPreamble());
  return item;
}

const isMod = (event: KeyboardEvent): boolean => (event.metaKey || event.ctrlKey) && !event.altKey;

/** Runs a card's action, then puts the focus on the card of the slide it left selected: the render replaced the card that had it. */
function runAction(ss: StripState, run: () => void): void {
  run();
  ss.list.querySelector<HTMLElement>('.dw-thumb[aria-selected="true"]')?.focus({ preventScroll: true });
}

/** The keys of a focused slide card, the Grid cell's: Mod+D, Delete, Alt+arrows, Enter, and the menu by its key or Shift+F10. */
function onCardKey(ss: StripState, event: KeyboardEvent, card: HTMLElement, slide: number): void {
  const actions = ss.hooks.actions;
  if (!actions) return;
  const menu = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
  const move = event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight");
  const run = menu ? () => showSlideMenu(card, actionsOf(ss), ss.slides, slide)
    : isMod(event) && event.key.toLowerCase() === "d" ? () => runAction(ss, () => actions.duplicate(slide))
    : event.key === "Delete" || event.key === "Backspace" ? () => runAction(ss, () => actions.remove(slide))
    : event.key === "Enter" && !event.altKey ? () => actions.openCode(slide)
    : move ? () => { const to = slideNeighbours(ss.slides, slide)[event.key === "ArrowLeft" ? "left" : "right"]; if (to !== undefined) runAction(ss, () => actions.move(slide, to)); }
    : undefined;
  if (!run) return;
  // The shell's own keys (paging, delete) must not also take it.
  event.preventDefault();
  event.stopPropagation();
  run();
}

/** The menu's hooks, each followed by the focus on the acted-on slide's card. */
function actionsOf(ss: StripState): SlideMenuHooks {
  const actions = ss.hooks.actions!;
  return {
    duplicate: (slide) => runAction(ss, () => actions.duplicate(slide)), remove: (slide) => runAction(ss, () => actions.remove(slide)),
    move: (from, to) => runAction(ss, () => actions.move(from, to)), arrange: (slide, arrangement) => runAction(ss, () => actions.arrange(slide, arrangement)),
    newSlideAfter: (slide) => runAction(ss, () => actions.newSlideAfter(slide)),
  };
}

function slideCard(ss: StripState, unit: Extract<StripUnit, { kind: "slide" }>, selected: boolean): HTMLElement {
  const { hooks } = ss;
  const { index } = unit;
  const node = ss.tree[index]!;
  const mark = slideNumberMark(unit);
  const title = describeSourceDeckNode(node, index);
  const item = renderElement("button", { type: "button", class: "dw-thumb", role: "treeitem", "aria-selected": String(selected), "data-slide": String(index), "data-built": String(unit.built !== false), title: `${title}${mark.hint}` },
    renderElement("span", { class: "dw-thumb-number", text: mark.text }), renderElement("span", { class: "dw-thumb-frame" }, thumbOf(ss, String(index))),
    renderElement("span", { class: "dw-thumb-title", text: title }), ...(hooks.overflowOfSlide?.(index) ? [overflowBadge()] : []));
  item.addEventListener("click", () => hooks.select([index]));
  attachFileDrop(item, hooks.dropImage && ((drop) => hooks.dropImage!([index], drop)));
  if (!hooks.actions) return item;
  item.addEventListener("keydown", (event) => onCardKey(ss, event, item, index));
  item.addEventListener("contextmenu", (event) => { event.preventDefault(); showSlideMenu(item, actionsOf(ss), ss.slides, index); });
  const more = renderElement("button", { type: "button", class: "dw-thumb-actions dsh-grid-actions", title: "Slide actions", "aria-label": "Slide actions", html: renderIcon("more") });
  more.addEventListener("click", () => showSlideMenu(more, actionsOf(ss), ss.slides, index));
  // A button cannot hold a button: the card and its menu button share a cell.
  return renderElement("div", { class: "dw-thumb-cell", role: "presentation" }, item, more);
}

function renderStrip(ss: StripState): void {
  const units = ss.hooks.units();
  const hadFocus = ss.list.contains(ss.list.ownerDocument.activeElement);
  ss.slides = units.flatMap((unit) => (unit.kind === "slide" ? [unit.index] : []));
  const known = new Set(units.map(keyOf));
  for (const key of ss.thumbs.keys()) if (!known.has(key)) ss.thumbs.delete(key);
  const onSection = ss.preamble || units.some((unit) => unit.kind === "section" && unit.selected);
  ss.list.replaceChildren(preambleCard(ss), ...units.map((unit) => (unit.kind === "section"
    ? sectionCard(unit, thumbOf(ss, keyOf(unit)), "dw-thumb", ss.hooks.selectSection)
    : slideCard(ss, unit, !onSection && ss.selected[0] === unit.index))));
  const current = ss.list.querySelector<HTMLElement>("[aria-selected=true]");
  // The render replaced the card that had the focus (an included file's edit lands after its write).
  if (hadFocus) current?.focus({ preventScroll: true });
  current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

async function drawThumbs(ss: StripState, current: PdfDeck): Promise<void> {
  for (const unit of ss.hooks.units()) {
    if (ss.pdf !== current) return;
    const page = unit.kind === "slide" ? ss.hooks.pageOfSlide(unit.index) : unit.page;
    if (page !== undefined) await drawPdfPage(current, thumbOf(ss, keyOf(unit)), page, THUMB_WIDTH);
  }
}

export function createStructurePanel(hooks: StructurePanelHooks): StructurePanel {
  const list = renderElement("div", { class: "dw-tree", role: "tree", "aria-label": "Slides" });
  const newSlide = renderElement("button", { type: "button", class: "dw-new-slide", html: renderIcon("plus") });
  newSlide.append(renderElement("span", { text: "New slide" }));
  newSlide.addEventListener("click", () => showMenu(newSlide, SLIDE_LAYOUTS.map((layout) => ({ label: layout.label, onSelect: () => hooks.newSlide(layout.id) }))));
  const element = renderElement("aside", { class: "dw-structure", "aria-label": "Slides" }, list, newSlide);
  const ss: StripState = { hooks, list, pdf: undefined, tree: [], selected: [], preamble: false, thumbs: new Map(), slides: [] };

  return {
    element,
    render(nextTree, nextSelected, preamble = false) {
      ss.tree = nextTree; ss.selected = nextSelected; ss.preamble = preamble;
      renderStrip(ss);
    },
    setPdf(next) {
      ss.pdf = next;
      // The Preamble and New slide cards take the slides' ratio.
      const size = next?.pageSize(0);
      if (size) element.style.setProperty("--dw-slide-ratio", `${size.width} / ${size.height}`);
      if (next) { renderStrip(ss); void drawThumbs(ss, next); }
    },
  };
}
