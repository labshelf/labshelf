// The deck workspace's edits: inserting text, image, equation, chart and shape blocks (into a section on a sectioned poster), editing a chart through the figure editor, duplicating, deleting, ordering and aligning the
// selection (duplicate and align through arrange.ts), and new slides from a layout; each one undo step through the bare editor.
import { applyDeckEdit, clampDeckRect } from "../../../deckEdit.js";
import { equationBlockHtml, freeDeckBlockId, freeDeckSpot, imageBlockHtml, reorderDeckBlock, textBlockHtml } from "../../../deckBlocks.js";
import { deckSlideLayoutHtml, type DeckSlideLayout } from "../../../deckSlideLayouts.js";
import type { DeckBlock, DeckRect } from "../../../deckParse.js";
import { deckCanvasPx } from "../../../deckSizes.js";
import { findDeckBlock, shapeBlockHtml } from "../../../deckStyle.js";
import { chartBlockHtml, deckChartLabel, readDeckChart, setDeckChart, type DeckChart } from "../../../deckCharts.js";
import { readPosterLayout } from "../../../posterSections.js";
import { addPosterEquation, addPosterFigure } from "../../../posterSectionEdits.js";
import { readFigureModel, type FigureModel } from "../../../../qmd/chart/index.js";
import type { FigureEditorResult } from "../../../../qmd/dom/figureEditor/index.js";
import { showToast } from "../../../../ui/dom/index.js";
import { alignBlocks, duplicateBlocks } from "./arrange.js";
import { commitPosterEdit } from "./posterStage.js";
import type { BlockInsertKind, ShellContext } from "./types.js";

export const canvasOf = (ctx: ShellContext): { width: number; height: number } => (ctx.view.model?.size ? deckCanvasPx(ctx.view.model.size) : { width: 1920, height: 1080 });

/** The one selected block, or undefined. */
export function selectedBlock(ctx: ShellContext): DeckBlock | undefined {
  const { model, slide, blocks } = ctx.view;
  return blocks.length === 1 ? model?.slides[slide]?.blocks.find((block) => block.id === blocks[0]) : undefined;
}

/** The stage's place in the viewport, in screen px. */
function stagePlace(ctx: ShellContext): { left: number; top: number; scale: number } {
  const outer = ctx.editor.viewport.getBoundingClientRect();
  const inner = ctx.editor.stage.getBoundingClientRect();
  return { left: inner.left - outer.left, top: inner.top - outer.top, scale: ctx.view.scale || 1 };
}

/** The part of the canvas the viewport shows, in canvas px; the whole canvas when it all shows or the stage has no layout. */
function visibleCanvas(ctx: ShellContext): DeckRect {
  const canvas = canvasOf(ctx);
  const { viewport } = ctx.editor;
  const place = stagePlace(ctx);
  const left = Math.max(0, -place.left / place.scale);
  const top = Math.max(0, -place.top / place.scale);
  const right = Math.min(canvas.width, (viewport.clientWidth - place.left) / place.scale);
  const bottom = Math.min(canvas.height, (viewport.clientHeight - place.top) / place.scale);
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : { left: 0, top: 0, ...canvas };
}

/** A rect of the canvas's share `w` × `h` in the middle of what the stage shows, moved off a block that already sits there. */
function centred(ctx: ShellContext, w: number, h: number): DeckRect {
  const canvas = canvasOf(ctx);
  const visible = visibleCanvas(ctx);
  const width = Math.round(canvas.width * w);
  const height = Math.round(canvas.height * h);
  const inside = (value: number, room: number): number => Math.round(Math.max(0, Math.min(value, room)));
  const rect = { left: inside(visible.left + (visible.width - width) / 2, canvas.width - width), top: inside(visible.top + (visible.height - height) / 2, canvas.height - height), width, height };
  const taken = (ctx.view.model?.slides[ctx.view.slide]?.blocks ?? []).flatMap((block) => (block.rect ? [block.rect] : []));
  return freeDeckSpot(rect, taken, canvas);
}

/** Scrolls the viewport the least that brings the block into view. */
function reveal(ctx: ShellContext, id: string): void {
  const rect = findDeckBlock(ctx.view.model, id)?.rect;
  if (!rect) return;
  const { viewport } = ctx.editor;
  const place = stagePlace(ctx);
  const shift = (near: number, size: number, extent: number): number => (near < 0 ? near : near + size > extent ? Math.min(near + size - extent, near) : 0);
  viewport.scrollLeft += shift(place.left + rect.left * place.scale, rect.width * place.scale, viewport.clientWidth);
  viewport.scrollTop += shift(place.top + rect.top * place.scale, rect.height * place.scale, viewport.clientHeight);
}

/** Opens the figure editor on `model` (null: a new data or plot figure, its table kept inline) and gives `done` each chart it reports (null for a write without a picture or a close). */
async function openChartEditor(model: FigureModel | null, done: (chart: DeckChart | null) => void): Promise<void> {
  try {
    // Loaded only when a chart is inserted or edited, so the figure editor and Plotly loader stay out of the deck editor chunk.
    const { loadCoreMath, loadCorePlotly, loadFigureEditor } = await import("../../../../qmd/dom/index.js");
    const editor = await loadFigureEditor();
    editor.openFigureEditor({
      model, place: "Deck", kinds: ["data", "plot"], loadPlotly: loadCorePlotly, loadMath: loadCoreMath,
      done: (result: FigureEditorResult | null) => {
        if (!result?.png) return done(null);
        const text = JSON.stringify(result.model);
        done({ model: text, png: result.png.dataUrl, alt: deckChartLabel(text) });
      },
    });
  } catch (error) {
    showToast(`Could not open the chart editor: ${error instanceof Error ? error.message : String(error)}`, "error");
    done(null);
  }
}

/** Builds the html of a chart block, or shows why it cannot be written and gives undefined. */
function chartHtml(id: string, rect: DeckRect, chart: DeckChart): string | undefined {
  try {
    return chartBlockHtml(id, rect, chart);
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), "error");
    return undefined;
  }
}

/** Reopens the figure editor on a chart block's model; Done writes one "Edit chart" step. An unreadable model only shows a toast. */
export function editChart(ctx: ShellContext, id: string): void {
  const block = findDeckBlock(ctx.view.model, id);
  const text = block && readDeckChart(ctx.view.html, block)?.model;
  let model: FigureModel | null = null;
  try { model = text ? readFigureModel(JSON.parse(text)) : null; } catch { model = null; }
  if (!model) { showToast("This chart cannot be edited", "error"); return; }
  void openChartEditor(model, (chart) => { if (chart) writeChart(ctx, id, chart); });
}

/** One "Edit chart" step that replaces the chart of block `id`; a chart that cannot be written only shows a toast. */
function writeChart(ctx: ShellContext, id: string, chart: DeckChart): void {
  const written = setDeckChart(ctx.view.html, id, chart);
  if (!written.ok) { showToast(written.error, "error"); return; }
  ctx.edit([(html) => applyDeckEdit(html, { kind: "setChart", block: id, chart })], "Edit chart", [id]);
}

/**
 * Opens the figure editor on a new chart: its first write with a picture adds the block as one "Insert block" step and selects it,
 * and every later write of the same session (Apply, then Done) updates that block as an "Edit chart" step.
 */
function insertChart(ctx: ShellContext): void {
  let inserted: string | null = null;
  void openChartEditor(null, (chart) => {
    if (!chart) return;
    if (inserted) return writeChart(ctx, inserted, chart);
    const id = freeDeckBlockId(ctx.view.model, ID_PREFIX.chart);
    const html = chartHtml(id, centred(ctx, 0.4, 0.4), chart);
    if (!html) return;
    inserted = id;
    ctx.edit([(current) => applyDeckEdit(current, { kind: "addBlock", slide: ctx.view.slide, html })], "Insert block", [id]);
    reveal(ctx, id);
  });
}

async function blockHtml(ctx: ShellContext, kind: Exclude<BlockInsertKind, "chart">, id: string): Promise<string | undefined> {
  if (kind === "text") return textBlockHtml(id, centred(ctx, 0.4, 0.12), "Text");
  if (kind === "equation") return equationBlockHtml(id, centred(ctx, 0.3, 0.14), "E = mc^2");
  if (kind === "image") {
    const src = await ctx.options.pickImage?.();
    return src ? imageBlockHtml(id, centred(ctx, 0.4, 0.4), src) : undefined;
  }
  const square = Math.round(Math.min(canvasOf(ctx).width, canvasOf(ctx).height) / 4);
  const rect = centred(ctx, square / canvasOf(ctx).width, kind === "line" ? 8 / canvasOf(ctx).height : square / canvasOf(ctx).height);
  return shapeBlockHtml(id, kind, rect);
}

const ID_PREFIX: Record<BlockInsertKind, string> = { text: "text", image: "image", equation: "equation", chart: "chart", rect: "shape", ellipse: "shape", line: "shape" };

/** The section of a sectioned poster an image or equation goes into: the selected one, else the last in reading order; undefined for other decks. */
function targetSection(ctx: ShellContext): string | undefined {
  const layout = ctx.view.model?.kind === "poster" ? readPosterLayout(ctx.view.html, ctx.view.theme) : null;
  const sections = layout?.columns.flat().map((box) => box.id) ?? [];
  const selected = ctx.view.blocks.length === 1 ? ctx.view.blocks[0]! : undefined;
  return selected && sections.includes(selected) ? selected : sections[sections.length - 1];
}

/** On a sectioned poster an image or equation joins a section's flow, so reflow and Balance place it; true when it went there. */
async function insertIntoSection(ctx: ShellContext, kind: BlockInsertKind): Promise<boolean> {
  if (kind !== "image" && kind !== "equation") return false;
  const section = targetSection(ctx);
  if (!section) return false;
  if (kind === "equation") {
    commitPosterEdit(ctx, addPosterEquation(ctx.view.html, ctx.view.theme, section, "E = mc^2"), "Insert equation");
  } else {
    const src = await ctx.options.pickImage?.();
    if (src) commitPosterEdit(ctx, addPosterFigure(ctx.view.html, ctx.view.theme, section, src), "Add figure");
  }
  ctx.editor.selectBlocks([section]);
  return true;
}

/**
 * Adds a block of `kind` in the middle of what the stage shows of the current slide (off a block already there), selects it and scrolls it into view; a text block opens
 * for typing with its placeholder selected. On a sectioned poster an image or equation goes into a section; a shape stays a free block in front of the sections.
 */
export async function insertBlock(ctx: ShellContext, kind: BlockInsertKind): Promise<void> {
  if (kind === "chart") return insertChart(ctx);
  if (await insertIntoSection(ctx, kind)) return;
  const id = freeDeckBlockId(ctx.view.model, ID_PREFIX[kind]);
  const html = await blockHtml(ctx, kind, id);
  if (!html) return;
  ctx.edit([(current) => applyDeckEdit(current, { kind: "addBlock", slide: ctx.view.slide, html })], "Insert block", [id]);
  reveal(ctx, id);
  if (kind === "text") ctx.editor.editNewText(id);
}

/** Duplicates the selected blocks 24 px off as one step (arrange.ts). */
export const duplicateSelected = (ctx: ShellContext): void => duplicateBlocks(ctx);

export function deleteSelected(ctx: ShellContext): void {
  const ids = ctx.view.blocks;
  ctx.edit(ids.map((id) => (html: string) => applyDeckEdit(html, { kind: "deleteBlock", block: id })), "Delete block", []);
}

export function orderSelected(ctx: ShellContext, place: "front" | "back"): void {
  const block = selectedBlock(ctx);
  if (block) ctx.edit([(html) => reorderDeckBlock(html, block.id, place)], place === "front" ? "Bring to front" : "Send to back", [block.id]);
}

export type AlignSide = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Aligns the one selected block on the slide, or several to the selection (arrange.ts). */
export const alignSelected = (ctx: ShellContext, side: AlignSide): void => alignBlocks(ctx, side);

/**
 * Sets the block's rect from panel values in canvas px, brought into what keeps the block visible and reachable (clampDeckRect; `keepRatio`
 * for a locked aspect). Gives the rect it applied, which is the block's own when nothing changed, or undefined for a block without a rect.
 */
export function placeBlock(ctx: ShellContext, id: string, rect: DeckRect, keepRatio = false): DeckRect | undefined {
  const current = findDeckBlock(ctx.view.model, id)?.rect;
  if (!current) return undefined;
  const next = clampDeckRect(rect, current, canvasOf(ctx), keepRatio);
  if (RECT_SIDES.some((side) => next[side] !== current[side])) ctx.edit([(html) => applyDeckEdit(html, { kind: "resize", block: id, ...next })], "Move block", [id]);
  return next;
}

const RECT_SIDES = ["left", "top", "width", "height"] as const;

/** Adds a slide of `layout` after the current one, its blocks placed by the theme's grid cells, and shows it. */
export function newSlide(ctx: ShellContext, layout: DeckSlideLayout): void {
  const at = ctx.view.slide + 1;
  const section = deckSlideLayoutHtml(ctx.view.model, layout, ctx.view.theme, canvasOf(ctx));
  ctx.edit([(html) => applyDeckEdit(html, { kind: "addSlide", at, html: section })], "Add slide");
  ctx.editor.selectSlide(at);
}
