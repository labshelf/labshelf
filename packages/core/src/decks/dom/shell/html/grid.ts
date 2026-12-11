// The Grid mode of an HTML talk: every slide as the thumbnail the strip draws, in the cells the compiled talk's grid uses
// (slideGridCells.ts). Each action is one of the strip's slide edits, so it is one undo step and leaves its slide current and focused.
import { renderElement, showMenu } from "../../../../ui/dom/index.js";
import type { DeckEdit } from "../../../deckEdit.js";
import { DECK_SLIDE_LAYOUTS } from "../../../deckSlideLayouts.js";
import type { DeckEditorView } from "../../deckEditorCore.js";
import { createGridCells, gridCell, markGridSelected, renderGridCells, type GridCells } from "../../slideGridCells.js";
import type { DeckThumbnails } from "../../slideThumbnails.js";
import { canvasOf, newSlide } from "./actions.js";
import { stripEdit } from "./left.js";
import type { ShellContext } from "./types.js";

export interface HtmlGrid {
  element: HTMLElement;
  /** Shows the deck as it is now; the thumbnails of the cells in view whose slide changed are drawn again. */
  render(): void;
  /** Gives the focus to the current slide's cell. */
  focus(): void;
  destroy(): void;
}

/** How far outside the grid's view a cell already draws its thumbnail. */
const NEAR_VIEW = "200px";

/** One slide's thumbnail: `drawn` is the source its image was last asked for, so the same slide is not drawn twice. */
interface Thumb { box: HTMLElement; visible: boolean; drawn: string | undefined }

/** What a slide's thumbnail is drawn from: its own HTML, the theme and the canvas size. */
export function slideThumbSource(view: Pick<DeckEditorView, "html" | "theme" | "model">, index: number): string {
  const slide = view.model?.slides[index];
  const size = view.model?.size;
  return slide ? `${view.html.slice(slide.range.from, slide.range.to)}\u0000${view.theme}\u0000${size ? `${size.w}x${size.h}${size.unit}` : ""}` : "";
}

/** Whether a thumbnail is to be drawn now: only one in or near the view, and only when its slide is not the one it shows. */
export const needsThumb = (thumb: { visible: boolean; drawn: string | undefined }, source: string): boolean => thumb.visible && thumb.drawn !== source;

interface GridState { ctx: ShellContext; cells: GridCells; thumbnails: DeckThumbnails; thumbs: Thumb[]; observer: IntersectionObserver | null; shown: string | undefined; destroyed: boolean }

function drawThumb(gs: GridState, thumb: Thumb): void {
  const index = gs.thumbs.indexOf(thumb);
  const source = slideThumbSource(gs.ctx.view, index);
  if (index < 0 || !needsThumb(thumb, source)) return;
  thumb.drawn = source;
  void gs.thumbnails.thumbnail(index).catch(() => null).then((url) => {
    if (gs.destroyed || thumb.drawn !== source || !url) return;
    const image = thumb.box.querySelector("img") ?? thumb.box.appendChild(renderElement("img", { class: "dsh-grid-image", alt: "", draggable: "false" }));
    if (image.getAttribute("src") !== url) image.setAttribute("src", url);
  });
}

/** One thumbnail per slide, by position: a cell rebuilt after an edit keeps the image until its slide's own is drawn. */
function syncThumbs(gs: GridState, count: number): void {
  for (const dropped of gs.thumbs.splice(count)) gs.observer?.unobserve(dropped.box);
  while (gs.thumbs.length < count) {
    const thumb: Thumb = { box: renderElement("span", { class: "dsh-grid-thumb" }), visible: !gs.observer, drawn: undefined };
    gs.thumbs.push(thumb);
    gs.observer?.observe(thumb.box);
  }
  const { width, height } = canvasOf(gs.ctx);
  for (const thumb of gs.thumbs) thumb.box.style.aspectRatio = `${width} / ${height}`;
}

function render(gs: GridState): void {
  const { view } = gs.ctx;
  const count = view.model?.slides.length ?? 0;
  syncThumbs(gs, count);
  if (view.html !== gs.shown) {
    gs.shown = view.html;
    gs.cells.slides = Array.from({ length: count }, (_, index) => index);
    renderGridCells(gs.cells, gs.thumbs.map((thumb, index) => gridCell(gs.cells, {
      slide: index, number: String(index + 1), title: `Slide ${index + 1}`, label: `Slide ${index + 1} of ${count}`, selected: index === view.slide, thumb: thumb.box, empty: false,
    })));
  } else markGridSelected(gs.cells, (option) => option.dataset["slide"] === String(view.slide));
  for (const thumb of gs.thumbs) drawThumb(gs, thumb);
}

const focusCurrent = (gs: GridState): void => gs.cells.list.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });

/** `open` shows a slide in Visual; `thumbnails` are the strip's, so both draw a slide once. */
export function createHtmlGrid(ctx: ShellContext, thumbnails: DeckThumbnails, open: (slide: number) => void): HtmlGrid {
  const count = (): number => ctx.view.model?.slides.length ?? 0;
  const edit = (change: DeckEdit, label: string): void => {
    if (ctx.view.readOnly) return;
    stripEdit(ctx, change, label);
    focusCurrent(gs);
  };
  const move = (from: number, to: number): void => { if (to >= 0 && to < count() && to !== from) edit({ kind: "moveSlide", from, to }, "Move slide"); };
  const duplicate = (slide: number): void => edit({ kind: "duplicateSlide", slide }, "Duplicate slide");
  // A talk keeps one slide.
  const remove = (slide: number): void => { if (count() > 1) edit({ kind: "deleteSlide", slide }, "Delete slide"); };
  const newAfter = (slide: number, anchor: HTMLElement): void => showMenu(anchor, DECK_SLIDE_LAYOUTS.map(([id, label]) => ({
    label,
    onSelect: () => {
      if (ctx.view.readOnly) return;
      ctx.editor.selectSlide(slide);
      newSlide(ctx, id);
      focusCurrent(gs);
    },
  })));
  const cells = createGridCells({
    select: (slide) => ctx.editor.selectSlide(slide),
    open, move, duplicate, remove,
    showMenu: (slide, anchor) => showMenu(anchor, [
      { label: "Duplicate", icon: "copy", disabled: ctx.view.readOnly, onSelect: () => duplicate(slide) },
      { label: "Delete", icon: "trash", danger: true, disabled: ctx.view.readOnly || count() <= 1, onSelect: () => remove(slide) },
      "separator",
      { label: "Move left", disabled: ctx.view.readOnly || slide === 0, onSelect: () => move(slide, slide - 1) },
      { label: "Move right", disabled: ctx.view.readOnly || slide >= count() - 1, onSelect: () => move(slide, slide + 1) },
      { label: "New slide after", icon: "plus", disabled: ctx.view.readOnly, onSelect: () => newAfter(slide, anchor) },
    ]),
  }, "Slide grid");
  const element = renderElement("section", { class: "dw-slide-grid dsh-html-grid", "aria-label": "Slides" }, cells.list);
  const gs: GridState = { ctx, cells, thumbnails, thumbs: [], observer: null, shown: undefined, destroyed: false };
  if (typeof IntersectionObserver === "function") {
    gs.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const thumb = gs.thumbs.find((candidate) => candidate.box === entry.target);
        if (!thumb) continue;
        thumb.visible = entry.isIntersecting;
        drawThumb(gs, thumb);
      }
    }, { root: element, rootMargin: NEAR_VIEW });
  }
  return {
    element,
    render: () => { if (!gs.destroyed) render(gs); },
    focus: () => focusCurrent(gs),
    destroy() { gs.destroyed = true; gs.observer?.disconnect(); element.remove(); },
  };
}
