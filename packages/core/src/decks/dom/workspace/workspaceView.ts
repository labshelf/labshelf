// The workspace's selection, drawing, modes, cursor and builds: what shows on the stage and panels, and how the text and the build state reach them.
import { renderElement } from "../../../ui/dom/index.js";
import { findSourceDeckNode, findSourceDeckPathAt, findSourceDeckPathAtLine, offPagePosterBlocks, overflowingPosterBlocks, overfullSlides, spilledTypstSlides, readSourceDeckNotes, readSourceDeckShape, readableSourceTitle, restoreSourceDeckPath, sourceDeckBreadcrumb, type SourceDeckNode, type SourceDeckPath } from "../../index.js";
import { appendixRestartLine, hasNoFrameNumbering, numberTalkUnits, talkPositionLabel, type TalkNumbers, type TalkUnit } from "../../talkNumbers.js";
import type { PdfDeck } from "../pdfDeck.js";
import { deriveLineOffsets } from "../../../text/lines.js";
import { lineMove, type PageSection } from "./linking.js";
import type { SlideGrid, StripUnit } from "./slideGrid.js";
import type { StageOutline } from "./stage.js";
import type { DeckBuildProblem, DeckBuildState, DeckWorkspaceMode } from "./types.js";
import { act } from "./workspaceEdits.js";
import { loadIncludes, projectTree, textOf } from "./workspaceFiles.js";
import { applyFocus, codeFirst, includedSelection, selectSpanAt, selectedNode, slideIndex, unitPath, type WorkspaceState } from "./workspaceState.js";

export function flash(ws: WorkspaceState, message: string): void {
  const { stage } = ws.ui;
  stage.setNote(message);
  clearTimeout(ws.flashTimer);
  ws.flashTimer = setTimeout(() => stage.setNote(""), 4000);
}

/** Shows the preamble in a talk's or poster's code. */
export function selectPreamble(ws: WorkspaceState): void {
  ws.preamble = true;
  ws.section = undefined;
  render(ws);
}

/** Shows a section divider: its page, and its command in the code (an included file's shows the include that brings it in, with the notice). */
export function selectSection(ws: WorkspaceState, section: PageSection): void {
  ws.section = section;
  ws.preamble = false;
  render(ws);
}

/** A section command's title, from its line: the argument in braces, as it reads on the slide. */
function sectionTitle(ws: WorkspaceState, section: PageSection): string {
  const text = section.file === undefined ? ws.text : textOf(ws, section.file);
  const line = text.split("\n")[section.line - 1] ?? "";
  const title = /\\(?:sub)*section\*?\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/.exec(line)?.[1];
  return title === undefined ? "Section" : readableSourceTitle(title);
}

/** What a talk's strip and grid list: the slides and the section dividers the build shipped between them, in page order. */
export function stripUnits(ws: WorkspaceState): StripUnit[] {
  const units = ws.linking.units();
  const { numbers } = talkNumbers(ws, units);
  return units.map((unit, i) => (unit.kind === "slide" ? { ...unit, number: numbers[i], built: !ws.linking.linked() || ws.linking.pageOfSlide(unit.index) !== undefined } : {
    kind: "section", section: unit.file === undefined ? { line: unit.line } : { file: unit.file, line: unit.line }, page: unit.page, number: numbers[i],
    title: sectionTitle(ws, unit), selected: ws.section !== undefined && ws.section.line === unit.line && ws.section.file === unit.file,
  }));
}

/**
 * The talk's one slide numbering over its units (numberTalkUnits): Beamer's frame numbers once a build's page map links the pages, with the
 * `noframenumbering` frames and an appendixnumberbeamer restart read from the source; 1..N in source order before that.
 */
function talkNumbers(ws: WorkspaceState, units: ReturnType<WorkspaceState["linking"]["units"]>): TalkNumbers {
  const linked = ws.linking.linked() && ws.format === "latex";
  const appendix = linked ? appendixRestartLine(ws.text) : undefined;
  let restarted = false;
  return numberTalkUnits(units.map((unit): TalkUnit => {
    if (unit.kind === "section") return { kind: "section" };
    if (!linked) return { kind: "frame" };
    const node = ws.tree[unit.index]!;
    const restart = !restarted && appendix !== undefined && node.file === undefined && node.line > appendix;
    restarted ||= restart;
    return { kind: "frame", unnumbered: hasNoFrameNumbering(textOf(ws, node.file).slice(node.range[0], node.range[1])), built: ws.linking.pageOfSlide(unit.index) !== undefined, restart };
  }));
}

/** "Slide n of N" for the selected slide or section divider, by the talk's one numbering. */
function talkPosition(ws: WorkspaceState): string {
  const units = ws.linking.units();
  const { numbers, totals, total } = talkNumbers(ws, units);
  const index = slideIndex(ws);
  const at = units.findIndex((unit) => (ws.section ? unit.kind === "section" && unit.line === ws.section.line && unit.file === ws.section.file : unit.kind === "slide" && unit.index === index));
  return at < 0 ? talkPositionLabel(Math.min(1, total), total) : talkPositionLabel(numbers[at], totals[at]!);
}

/** Selects a node; the code follows through the editor's focus on its slide or block (an included file's slide never opens its file). */
export function select(ws: WorkspaceState, path: SourceDeckPath): void {
  ws.selected = path;
  ws.preamble = false;
  ws.section = undefined;
  render(ws);
}

/** The slide (talk) or block (poster) of an included file that holds a problem; undefined when the tree has none there. */
export function unitOfProblem(ws: WorkspaceState, problem: DeckBuildProblem): SourceDeckPath | undefined {
  const { file } = problem;
  if (file === undefined) return undefined;
  const found = findSourceDeckPathAtLine(ws.tree, problem.line ?? 1, (node) => node.file === file).slice(0, ws.kind === "talk" ? 1 : 2);
  return found.length > 0 ? found : undefined;
}

/**
 * Goes to a build problem without leaving the workspace: a main-file line selects the slide or block whose lines hold it (or the
 * preamble) and takes the cursor; an included file's selects its slide, whose notice offers Open file. Any other problem has no place here.
 */
export function goToProblem(ws: WorkspaceState, problem: DeckBuildProblem): void {
  cursorCancels.get(ws)?.();
  if (problem.file !== undefined) {
    const unit = unitOfProblem(ws, problem);
    if (unit) select(ws, unit);
    return;
  }
  if (problem.line === undefined) return;
  if (ws.text !== ws.ports.editing.text()) refreshText(ws);
  const starts = deriveLineOffsets(ws.text);
  const offset = starts[Math.min(problem.line, starts.length) - 1] ?? 0;
  selectSpanAt(ws, offset);
  render(ws);
  ws.ports.editing.reveal(offset);
  ws.echo = ws.ports.editing.cursor();
}

/** Opens the workspace's problems list; a build whose problems the host did not send opens the host's own list. */
export function showProblems(ws: WorkspaceState, toggle = false): void {
  const { problems } = ws.ui;
  if (!ws.problems?.length) ws.ports.showProblems();
  else if (toggle) problems.toggle();
  else problems.open();
}

/** A finished build's problems replace the list and the line marks; a failed build opens the list. */
function takeProblems(ws: WorkspaceState, next: DeckBuildState): void {
  const problems = next.problems ?? [];
  ws.problems = problems;
  ws.ui.problems.set(problems);
  if (next.state === "failed") ws.ui.problems.open();
  ws.ports.editing.marks?.(problems.flatMap((problem) => (problem.file === undefined && problem.line !== undefined
    ? [{ line: problem.line, severity: problem.severity, message: problem.hint ? `${problem.message}\n${problem.hint}` : problem.message }] : [])));
}

/** What the view keeps per workspace between draws: the last good outlines and the poster block under the pointer. */
interface ViewTickets { good: { selected: string; outlines: StageOutline[] } | undefined; hovered: SourceDeckPath | undefined }
const tickets = new WeakMap<WorkspaceState, ViewTickets>();
const ticketsOf = (ws: WorkspaceState): ViewTickets => {
  let known = tickets.get(ws);
  if (!known) { known = { good: undefined, hovered: undefined }; tickets.set(ws, known); }
  return known;
};

/** What drops a cursor move still waiting for its debounce, per workspace: a newer stage click wins over it. */
const cursorCancels = new WeakMap<WorkspaceState, () => void>();
export function attachCursor(ws: WorkspaceState, cancel: () => void): void { cursorCancels.set(ws, cancel); }

/**
 * A click on the page selects what the build's page map says shipped it: a talk's slide or section divider, or the poster block under the
 * point, with the cursor at its start (an included file's slide at its include). A page or point the map does not link selects nothing.
 */
export function pick(ws: WorkspaceState, point: { page: number; x: number; y: number }): void {
  // A cursor move still waiting for its debounce is older than this click: it must not undo the click's selection.
  cursorCancels.get(ws)?.();
  const { linking } = ws;
  if (ws.kind === "talk") {
    const section = linking.sectionOfPage(point.page);
    if (section) { selectSection(ws, section); return; }
  }
  const slide = ws.kind === "talk" ? linking.slideOfPage(point.page) : undefined;
  const path = ws.kind === "talk" ? (slide === undefined ? [] : [slide]) : linking.blockAt(point);
  const node = findSourceDeckNode(ws.tree, path);
  if (!node || path.length === 0) return;
  ws.selected = path;
  ws.preamble = false;
  ws.section = undefined;
  render(ws);
  // An included file's slide has no lines in the main file: the focus put the cursor on its include.
  if (node.file !== undefined) return;
  ws.ports.editing.reveal(node.range[0]);
  ws.echo = ws.ports.editing.cursor();
}

/** The pointer moved over a poster's page (undefined: it left): the block the page map places under it gets the hover outline. */
export function hover(ws: WorkspaceState, point: { page: number; x: number; y: number } | undefined): void {
  if (ws.kind !== "poster") return;
  const own = ticketsOf(ws);
  const block = point ? ws.linking.blockAt(point) : [];
  if (block.join(".") === (own.hovered?.join(".") ?? "")) return;
  own.hovered = block.length ? block : undefined;
  drawOutlines(ws);
}

/**
 * Outlines a poster's selected block, the block under the pointer and the overflowing blocks, by the build's page map; a talk shows the page
 * of its selected slide or section. While a build runs or after one failed, the selection keeps its last good outline, drawn stale.
 */
export function drawOutlines(ws: WorkspaceState): void {
  const own = ticketsOf(ws);
  const { kind, linking, selected } = ws;
  const { stage } = ws.ui;
  const page = kind === "poster" ? 1 : ws.section ? linking.pageOfSection(ws.section) : linking.pageOfSlide(slideIndex(ws));
  if (page !== undefined) stage.showPage(page);
  const outlines: StageOutline[] = [];
  // A poster's overflowing blocks, as the last loaded build marks them.
  for (const key of kind === "poster" ? ws.posterOverflow ?? [] : []) {
    const rect = linking.rectOf(key.split(".").map(Number));
    if (rect) outlines.push({ rect, tone: "overflow", label: "Overflow", hint: ws.posterOffPage?.has(key) ? "This block runs off the page" : "Content overflows this block" });
  }
  const showSelection = kind === "poster" && selected.length >= 2 && !ws.preamble;
  const rect = showSelection ? linking.rectOf(selected) : undefined;
  // The poster block under the pointer, unless it is the selected one.
  const hovered = own.hovered && own.hovered.join(".") !== (showSelection ? selected.slice(0, 2).join(".") : "") ? linking.rectOf(own.hovered) : undefined;
  if (hovered) outlines.push({ rect: hovered, tone: "hover" });
  // After a block action the page is a build behind: the box is where the block was, so it is drawn stale.
  if (rect) outlines.push({ rect, tone: ws.pageBehind ? "stale" : "selected" });
  let drawn: readonly StageOutline[] = outlines;
  const stale = ws.build.state === "building" || ws.build.state === "failed";
  const key = selected.join(".");
  let keptStale = false;
  if (!stale && rect) own.good = { selected: key, outlines };
  else if (stale && showSelection && !rect && own.good?.selected === key) {
    drawn = own.good.outlines.map((outline) => (outline.tone === "selected" ? { ...outline, tone: "stale" } : outline));
    keptStale = true;
  }
  stage.setOutlines(drawn);
  showNotice(ws, kind === "talk" ? page === undefined : showSelection && !rect && !keptStale);
  ws.ui.poster?.refresh();
}

/** Per workspace: the slides and poster blocks the last build with a page map shipped no page for, by file and source text. */
const unshipped = new WeakMap<WorkspaceState, Set<string>>();
const unitKey = (ws: WorkspaceState, node: SourceDeckNode): string => `${node.file ?? ""}\n${textOf(ws, node.file).slice(node.range[0], node.range[1])}`;

/** The talk's slides or the poster's [column, block] units, with their paths. */
function pagedUnits(ws: WorkspaceState): Array<{ path: SourceDeckPath; node: SourceDeckNode }> {
  if (ws.kind === "talk") return ws.tree.flatMap((node, index) => (node.kind === "slide" ? [{ path: [index], node }] : []));
  return ws.tree.flatMap((column, c) => (column.kind === "column" ? (column.children ?? []).flatMap((node, b) => (node.kind === "block" ? [{ path: [c, b], node }] : [])) : []));
}

/** Remembers which units the map just loaded gives no page: one whose text changes later is "not in the PDF yet", not "produced no page". */
function recordUnshipped(ws: WorkspaceState): void {
  const none = pagedUnits(ws).filter(({ path }) => (ws.kind === "talk" ? ws.linking.pageOfSlide(path[0]!) === undefined : ws.linking.rectOf(path) === undefined));
  unshipped.set(ws, new Set(none.map(({ node }) => unitKey(ws, node))));
}

const noticeCard = (text: string, ...actions: Array<[string, () => void]>): HTMLElement =>
  renderElement("div", { class: "dw-notice-card" }, renderElement("p", { text }), ...actions.map(([label, run]) => cardButton(label, run)));

/**
 * Says why the selected slide (talk) or block (poster) has no page, with the action that helps; `missing` is false when it has one. A talk's
 * notice takes the page's place (the page shown would be another slide's), except without a map, where the PDF stays in view; a poster's
 * sits over the page.
 */
function showNotice(ws: WorkspaceState, missing: boolean): void {
  const { stage } = ws.ui;
  const node = ws.kind === "talk" ? selectedSlide(ws)?.slide : findSourceDeckNode(ws.tree, ws.selected.slice(0, 2));
  if (!missing || !node || !stage.pdf()) { stage.setNotice(null); return; }
  const noun = ws.kind === "talk" ? "slide" : "block";
  const build = (): void => ws.ports.build.run();
  const placement = ws.kind === "talk" ? "instead" : "over";
  const { state } = ws.build;
  if (state === "building") stage.setNotice(noticeCard("Compiling…"), placement);
  else if (state === "failed") stage.setNotice(noticeCard(`The last build failed, so this ${noun} has no page yet.`, ["Show problems", () => showProblems(ws)], ["Build again", build]), placement);
  else if (!ws.linking.linked()) stage.setNotice(noticeCard(`Build once with LabShelf to link ${noun}s to pages.`, ["Build", build]), "over");
  else if (unshipped.get(ws)?.has(unitKey(ws, node))) stage.setNotice(noticeCard(`The build did not produce a page for this ${noun}.`, [`Show the ${noun}'s code`, () => act(ws, "code")]), placement);
  else stage.setNotice(noticeCard(`This ${noun} is not in the PDF yet.`, ["Build", build]), placement);
}

/**
 * The 1-based PDF page Present starts on: the first page of the selected slide or section divider by the build's page map, page 1 for the
 * preamble and for a selection the build did not ship. Without a map, a PDF with one page per slide starts on the slide's place.
 */
export function presentPage(ws: WorkspaceState): number {
  const { linking, tree } = ws;
  if (ws.preamble) return 1;
  if (ws.section) return linking.pageOfSection(ws.section) ?? 1;
  const index = slideIndex(ws);
  if (linking.linked()) return linking.pageOfSlide(index) ?? 1;
  const slides = tree.flatMap((node, at) => (node.kind === "slide" ? [at] : []));
  const place = slides.indexOf(index);
  return place >= 0 && ws.ui.stage.pdf()?.count === slides.length ? place + 1 : 1;
}

function renderStatus(ws: WorkspaceState): void {
  const { kind, format, tree, selected } = ws;
  const crumb = sourceDeckBreadcrumb(tree, kind, selected);
  const shape = readSourceDeckShape(format, kind, ws.text) ?? "";
  const pdf = ws.ui.stage.pdf();
  if (kind === "talk") {
    const slides = tree.filter((n) => n.kind === "slide").length;
    const index = slideIndex(ws);
    const where = codeFirst(ws) && ws.preamble ? `Preamble · ${slides} slides` : talkPosition(ws);
    ws.ui.status.set({ left: `${where}${shape ? ` · ${shape}` : ""}`, crumb, nav: { previous: () => select(ws, [index - 1]), next: () => select(ws, [index + 1]), canPrevious: index > 0, canNext: index + 1 < slides } });
    return;
  }
  const size = pdf?.pageSize(0);
  const mm = size ? ` · ${Math.round((size.width / 72) * 25.4)} × ${Math.round((size.height / 72) * 25.4)} mm` : "";
  const off = ws.posterOffPage?.size ?? 0;
  const offPage = off > 0 ? ` · ${off === 1 ? "1 block runs" : `${off} blocks run`} off the page` : "";
  ws.ui.status.set({ left: `Poster${shape ? ` · ${shape}` : ""}${mm}${offPage}${ws.posterWarning ? ` · ${ws.posterWarning}` : ""}`, crumb });
}

/** The slide grid of each talk workspace; a poster has none. */
const grids = new WeakMap<WorkspaceState, SlideGrid>();
export function attachGrid(ws: WorkspaceState, grid: SlideGrid): void { grids.set(ws, grid); }

/** The slide a talk's notes and properties are of: the selected one, unless the code shows the preamble or a section divider. */
function selectedSlide(ws: WorkspaceState): { slide: SourceDeckNode; index: number } | undefined {
  const index = slideIndex(ws);
  const slide = ws.tree[index];
  return ws.kind === "talk" && !ws.preamble && !ws.section && slide?.kind === "slide" ? { slide, index } : undefined;
}

/** The speaker notes of the slide at tree `index`, as the presenter reads them; the notes are read per file, in the order of its slides. */
function noteOf(ws: WorkspaceState, index: number): string {
  const file = ws.tree[index]?.file;
  const place = ws.tree.slice(0, index).filter((node) => node.kind === "slide" && node.file === file).length;
  return readSourceDeckNotes(ws.format, textOf(ws, file))[place] ?? "";
}

export function render(ws: WorkspaceState): void {
  const { kind, tree, selected } = ws;
  const { structure, props, notes, insertBar } = ws.ui;
  const preamble = codeFirst(ws) && ws.preamble;
  structure?.render(tree, preamble ? [] : selected, preamble);
  grids.get(ws)?.render(tree, selected);
  const slide = selectedSlide(ws);
  if (kind === "talk") props.render(slide ? { ...slide, text: textOf(ws, slide.slide.file) } : { hint: "Select a slide to see its properties." });
  notes?.render(slide ? { key: `${slide.slide.file ?? ""}:${slide.index}`, note: noteOf(ws, slide.index) } : { hint: ws.preamble ? "The preamble has no notes" : ws.section ? "A section divider has no notes" : "Select a slide to write its notes" });
  insertBar.refresh();
  renderStatus(ws);
  ws.ui.included?.set(includedSelection(ws));
  applyFocus(ws);
  void drawOutlines(ws);
}

/** A talk's slide list: a strip under the page in its code, which leaves the width to the code and the page; the left column elsewhere. */
function placeSlideList(ws: WorkspaceState): void {
  const list = ws.ui.structure?.element;
  const column = ws.ui.stage.element.parentElement;
  const body = column?.parentElement;
  // A poster is one page: it has no strip, and its blocks are picked on the page or in the code.
  if (!list || !column || !body) return;
  // Under the page come the speaker notes, then the strip.
  if (codeFirst(ws)) column.insertBefore(list, (ws.ui.notes ?? ws.ui.stage).element.nextSibling);
  else if (list.parentElement !== body) body.prepend(list);
}

/**
 * Sets the mode. Grid is Split with the slide grid in the preview's window in place of the page and the strip, the code staying beside it;
 * it is for talks only (a poster asked for it opens in Split) and selects the current slide as a whole. A poster selects a whole block.
 */
export function setMode(ws: WorkspaceState, requested: DeckWorkspaceMode): void {
  const grid = grids.get(ws);
  // Talks and posters have no Visual: they are edited in their code.
  ws.gridShown = requested === "grid" && grid !== undefined;
  const next = requested === "visual" || requested === "grid" ? "split" : requested;
  if (grid) grid.element.hidden = !ws.gridShown;
  ws.ui.root.dataset["grid"] = String(ws.gridShown);
  if (ws.gridShown) {
    const current = ws.tree[slideIndex(ws)]?.kind === "slide" ? slideIndex(ws) : ws.tree.findIndex((node) => node.kind === "slide");
    ws.selected = current < 0 ? [] : [current];
  }
  ws.mode = next;
  placeSlideList(ws);
  ws.ui.shell.setMode(next);
  ws.ui.header.setMode(next);
  ws.ports.mode.write(ws.gridShown ? "grid" : next);
  // The code shows the selected slide or block and brings the cursor to it.
  if (ws.kind === "poster") ws.selected = unitPath(ws);
  render(ws);
}

/** Builds the tree again from the main text and the cached included files, and links the build's page map to it. */
export function refreshTree(ws: WorkspaceState): void {
  ws.tree = projectTree(ws);
  ws.linking.relink(ws.tree);
}

/** Reads includes not cached yet; when any arrives the tree is built again, keeping the selection by node. */
function followIncludes(ws: WorkspaceState): void {
  void loadIncludes(ws, () => {
    const before = selectedNode(ws);
    refreshTree(ws);
    ws.selected = restoreSourceDeckPath(ws.tree, ws.selected, before);
    ws.ui.problems.refresh();
    render(ws);
  });
}

/** Reads the editor's text again, moving the page map's lines with the edit; new includes are read in the background. */
export function refreshText(ws: WorkspaceState): void {
  const text = ws.ports.editing.text();
  if (ws.text !== text) {
    ws.linking.follow(ws.text, text);
    // The list's main-file lines move as the editor's marks do; a problem on a replaced line keeps the line it had.
    const move = lineMove(ws.text, text);
    const moved = ws.problems?.map((problem) => (problem.file === undefined && problem.line !== undefined ? { ...problem, line: move(problem.line) ?? problem.line } : problem));
    if (moved) { ws.problems = moved; ws.ui.problems.set(moved); }
  }
  ws.text = text;
  refreshTree(ws);
  followIncludes(ws);
}

/** The editor's cursor moved: in Split with Sync on (or when forced) the node under it is selected. The echo of the workspace's own select is skipped once. */
export function cursorMoved(ws: WorkspaceState, offset: number, force = false): void {
  if (!force && ws.echo !== undefined) {
    const echoed = ws.echo === offset;
    ws.echo = undefined;
    if (echoed) return;
  }
  if (!codeFirst(ws) && (ws.mode !== "split" || (!ws.sync && !force))) return;
  if (codeFirst(ws)) {
    // The cursor event can come before the text event of the same edit.
    if (ws.text !== ws.ports.editing.text()) refreshText(ws);
    const where = (): string => `${ws.preamble}:${ws.section?.file ?? ""}:${ws.section?.line ?? ""}:${ws.selected.join()}`;
    const was = where();
    if (selectSpanAt(ws, offset) && (force || where() !== was)) render(ws);
    return;
  }
  // The cursor is in the main file: an included file's offsets never place it.
  const path = findSourceDeckPathAt(ws.tree, offset, (node) => node.file === undefined);
  if (path.join() === ws.selected.join() && !force) return;
  ws.selected = path;
  render(ws);
}

/** The host's editor moved the cursor in an included file (project-relative `path`, 1-based `line`): in Split with Sync on, its node is selected. */
export function fileCursorMoved(ws: WorkspaceState, path: string, line: number): void {
  if (!codeFirst(ws) && (ws.mode !== "split" || !ws.sync)) return;
  const found = findSourceDeckPathAtLine(ws.tree, line, (node) => node.file === path);
  const at = codeFirst(ws) ? found.slice(0, ws.kind === "talk" ? 1 : 2) : found;
  if (at.length === 0 || (at.join() === ws.selected.join() && !ws.preamble)) return;
  ws.selected = at;
  ws.preamble = false;
  render(ws);
}

/** The editor's text changed outside the workspace's own edits: reads it and keeps the selection by node path. */
export function textChanged(ws: WorkspaceState): void {
  if (ws.ownEdit) return;
  const before = selectedNode(ws);
  refreshText(ws);
  // In a talk's or poster's code the slide or block is the one being typed in.
  if (!(codeFirst(ws) && selectSpanAt(ws, ws.ports.editing.cursor()))) ws.selected = restoreSourceDeckPath(ws.tree, ws.selected, before);
  render(ws);
}

const cardButton = (text: string, run: () => void): HTMLElement => {
  const button = renderElement("button", { type: "button", class: "dw-button", text });
  button.addEventListener("click", run);
  return button;
};

/** The stage without a PDF: compiling while a build runs, the failure with Show problems and Build again after one failed, else a Build button. */
const emptyStage = (ws: WorkspaceState): HTMLElement => {
  const { state, errors } = ws.build;
  const build = (): void => ws.ports.build.run();
  if (state === "building") return renderElement("div", { class: "dw-empty-card" }, renderElement("p", { text: "Compiling the PDF…" }));
  if (state === "failed") {
    const count = errors > 0 ? ` with ${errors} ${errors === 1 ? "error" : "errors"}` : "";
    return renderElement("div", { class: "dw-empty-card", "data-state": "failed" },
      renderElement("p", { text: `The build failed${count}, so there is no PDF yet.` }),
      cardButton("Show problems", () => showProblems(ws)), cardButton("Build again", build));
  }
  return renderElement("div", { class: "dw-empty-card" }, renderElement("p", { text: "No PDF yet. Build the file to see it here." }), cardButton("Build", build));
};

/** The talk slides the loaded PDF's build marks as overflowing: LaTeX by the lines of its Overfull \\vbox warnings, Typst by spilled pages. */
async function findOverflow(ws: WorkspaceState, pdf: PdfDeck): Promise<Set<number>> {
  if (ws.format === "latex") return overfullSlides(ws.tree, ws.build.overflow ?? [], ws.ports.path);
  const pages = await Promise.all(Array.from({ length: pdf.count }, (_, page) => pdf.textRuns(page).then((runs) => runs.map((run) => run.text).join(" "), () => "")));
  return spilledTypstSlides(ws.tree, (file) => textOf(ws, file), pages);
}

async function reload(ws: WorkspaceState): Promise<void> {
  const { stage, structure } = ws.ui;
  const loaded = await stage.load().catch(() => false);
  stage.setEmpty(loaded ? null : emptyStage(ws));
  // A file with no PDF and no build (a new talk or poster) builds once by itself.
  if (!loaded && ws.build.state === "none" && ws.firstBuildRan !== true) {
    ws.firstBuildRan = true;
    ws.ports.build.run();
  }
  // A build that brings no map (a preview, a failure) keeps the one the pages are linked by, moved with the edits since.
  if (!loaded || ws.build.pageMap) ws.linking.reset(loaded ? ws.build.pageMap : undefined, ws.tree);
  if (loaded && ws.build.pageMap) recordUnshipped(ws);
  if (loaded) ws.pageBehind = false;
  // A failed build keeps the badges of the last good one; posters get none (their print check is separate).
  const pdf = stage.pdf();
  if (loaded && pdf && ws.kind === "talk" && ws.build.state !== "failed") ws.overflow = await findOverflow(ws, pdf);
  if (loaded && pdf && ws.ui.poster && ws.build.state !== "failed") posterOverflow(ws, pdf);
  structure?.setPdf(stage.pdf());
  grids.get(ws)?.setPdf(stage.pdf());
  render(ws);
  if (loaded) buildMapOnce(ws);
}

/** The poster blocks the loaded build marks as overflowing; the first build after an orientation switch warns when any does. */
function posterOverflow(ws: WorkspaceState, pdf: PdfDeck): void {
  const sizeOf = (page: number): { width: number; height: number } | undefined => (page >= 1 && page <= pdf.count ? pdf.pageSize(page - 1) : undefined);
  ws.posterOffPage = new Set(offPagePosterBlocks(ws.tree, (path) => ws.linking.rectOf(path), sizeOf));
  ws.posterOverflow = new Set([...overflowingPosterBlocks(ws.tree, ws.build.overflow ?? [], ws.ports.path, pdf.count), ...ws.posterOffPage]);
  if (ws.build.state !== "succeeded") return;
  ws.posterWarning = ws.posterTurned && ws.posterOverflow.size > 0 ? "Some blocks overflow after the orientation change" : undefined;
  ws.posterTurned = false;
}

/** A build state arrived: shows it in the header and loads the PDF after a successful build. */
export function buildStateChanged(ws: WorkspaceState, next: DeckBuildState): void {
  const { stage } = ws.ui;
  const finished = ws.build.state === "building" && next.state !== "building";
  ws.build = next;
  ws.ui.header.setBuild(next);
  // While a build runs, the list of the one before stays: it is what the person is fixing.
  if (next.state !== "building") takeProblems(ws, next);
  // Every state after the first comes from a build, which brings the map or failed: either way the map build is no longer wanted.
  ws.mapBuild = ws.mapBuild === undefined && ws.format === "latex" && !next.pageMap && next.state !== "building" && next.state !== "failed" ? "wanted" : "done";
  if (next.state === "succeeded" && (finished || !stage.pdf())) void reload(ws);
  else if (!stage.pdf()) stage.setEmpty(emptyStage(ws));
  else buildMapOnce(ws);
  // The outlines turn stale while the build runs and after it failed.
  if (next.state === "building" || next.state === "failed") void drawOutlines(ws);
}

/** A LaTeX PDF shown with no page map from any build gets one full build, so its pages link to the slides without a click on Build. */
function buildMapOnce(ws: WorkspaceState): void {
  if (ws.mapBuild !== "wanted" || !ws.ui.stage.pdf()) return;
  ws.mapBuild = "done";
  ws.ports.build.run();
}

/** Opens the first PDF after the workspace is mounted. */
export function loadFirst(ws: WorkspaceState): void { followIncludes(ws); void reload(ws); }
