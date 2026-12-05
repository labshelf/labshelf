// Keeps the paper glossary the host sends (`glossary`) for the reader, finds its terms in the pages' text lines, draws their dotted underline and renders the hover card of one.
import type { GlossaryTerm } from "../../glossary/entry.js";
import type { HostToWebview } from "../protocol/index.js";
import { joinLineParts, type JoinedLine, type LinePart } from "../inTextReferences.js";
import { findGlossaryMatches } from "../glossaryLookup.js";
import { deriveCharRangeRect, deriveUnionRect, isSideways, TEXT_RUN_SELECTOR } from "./textRunGeometry.js";
import type { HostBridge, ReaderContext } from "./readerSession.js";
import { renderElement } from "../../ui/dom/index.js";
import { ValueStore } from "./valueStore.js";
import { renderIcon } from "../../ui/index.js";
import { renderReaderIconButton } from "./elements.js";
import { loadCoreMath, renderMathInto } from "../../qmd/dom/index.js";

/** What the host's last `glossary` message said: the visible entries, whether the file may be written, AI and a running job. */
export type GlossaryState = Omit<Extract<HostToWebview, { type: "glossary" }>, "type">;

/** The open paper's glossary: undefined until the host sends it. Also carries the "open this entry" requests of the hover card to the Glossary tab. */
/** A new entry the reader proposes from a selection: what the Glossary tab's add form opens with. */
export interface GlossaryDraft { term: string; definition: string; page?: number; quote?: string }

export class GlossaryStore extends ValueStore<GlossaryState> {
  private readonly revealers = new Set<(termId: string) => void>();
  private readonly adders = new Set<(draft: GlossaryDraft) => void>();

  /** The visible entries, empty until the host sends them. */
  get terms(): readonly GlossaryTerm[] { return this.current?.terms ?? []; }

  /** Registers what opens the Glossary tab on an entry; returns the unsubscribe. */
  onReveal(listener: (termId: string) => void): () => void {
    this.revealers.add(listener);
    return () => { this.revealers.delete(listener); };
  }

  /** Asks the Glossary tab to show the entry `termId` for editing. */
  reveal(termId: string): void {
    for (const listener of [...this.revealers]) { listener(termId); }
  }

  /** Registers what opens the Glossary tab's add form; returns the unsubscribe. */
  onAdd(listener: (draft: GlossaryDraft) => void): () => void {
    this.adders.add(listener);
    return () => { this.adders.delete(listener); };
  }

  /** Asks the Glossary tab to open its add form with `draft` (Add to glossary on a selection). */
  requestAdd(draft: GlossaryDraft): void {
    for (const listener of [...this.adders]) { listener(draft); }
  }
}

/** A store fed by the host's `glossary` messages. */
export function attachGlossary(host: HostBridge): GlossaryStore {
  const store = new GlossaryStore();
  host.on("glossary", ({ type: _type, ...state }) => store.set(state));
  return store;
}

/* ── glossary terms in a text layer ───────────────────────────── */

type GlossaryMatch = ReturnType<typeof findGlossaryMatches>[number];

// As for references: a short OCR run answers as a whole for the one term it holds.
const WHOLE_RUN_MAX_CHARS = 14;

interface GlossaryLine {
  spans: HTMLElement[];
  parts: LinePart[];
  joined: JoinedLine;
  matches: readonly GlossaryMatch[];
}

/** A glossary term under the pointer: its match, the runs it covers and where it sits on screen. */
export interface GlossaryHit {
  match: GlossaryMatch;
  /** The joined text of the hovered visual line. */
  lineText: string;
  group: HTMLElement[];
  rect(): DOMRect;
}

const lineCache = new WeakMap<HTMLElement, { terms: readonly GlossaryTerm[]; lines: GlossaryLine[] }>();

/** Groups a text layer's runs into visual lines (pdf.js places each run absolutely) and finds the glossary in each. */
function readLines(layer: HTMLElement, terms: readonly GlossaryTerm[]): GlossaryLine[] {
  const cached = lineCache.get(layer);
  if (cached && cached.terms === terms && cached.lines.every((l) => l.spans[0]?.isConnected)) { return cached.lines; }
  const runs: Array<{ el: HTMLElement; rect: DOMRect; centre: number }> = [];
  for (const el of layer.querySelectorAll<HTMLElement>(TEXT_RUN_SELECTOR)) {
    const text = el.textContent ?? "";
    if (!text.trim()) { continue; }
    const rect = el.getBoundingClientRect();
    if (isSideways(text, rect)) { continue; }
    runs.push({ el, rect, centre: rect.top + rect.height / 2 });
  }
  runs.sort((a, b) => a.centre - b.centre);
  const groups: Array<typeof runs> = [];
  for (const run of runs) {
    const last = groups[groups.length - 1];
    const head = last?.[0];
    if (last && head && Math.abs(run.centre - head.centre) <= Math.max(head.rect.height, 4) * 0.6) { last.push(run); } else { groups.push([run]); }
  }
  const lines = groups.map((group): GlossaryLine => {
    group.sort((a, b) => a.rect.left - b.rect.left);
    const parts = group.map(({ el, rect }): LinePart => ({ text: el.textContent ?? "", left: rect.left, right: rect.right, height: rect.height }));
    const joined = joinLineParts(parts);
    return { spans: group.map((r) => r.el), parts, joined, matches: findGlossaryMatches(joined.text, terms) };
  });
  lineCache.set(layer, { terms, lines });
  return lines;
}

function matchPieces(line: GlossaryLine, match: GlossaryMatch): Array<{ span: HTMLElement; from: number; to: number }> {
  const pieces: Array<{ span: HTMLElement; from: number; to: number }> = [];
  line.spans.forEach((span, i) => {
    const start = line.joined.starts[i] ?? 0;
    const length = line.parts[i]?.text.length ?? 0;
    if (start < match.end && start + length > match.start) {
      pieces.push({ span, from: Math.max(0, match.start - start), to: Math.min(length, match.end - start) });
    }
  });
  return pieces;
}

/** Offset of the pointer inside `run`'s text, or null when the browser cannot tell. */
function pointerOffset(run: HTMLElement, clientX: number, clientY: number): number | null {
  const caret = typeof document.caretRangeFromPoint === "function" ? document.caretRangeFromPoint(clientX, clientY) : null;
  if (!caret || !run.contains(caret.startContainer)) { return null; }
  const before = document.createRange();
  before.setStart(run, 0);
  before.setEnd(caret.startContainer, caret.startOffset);
  return before.toString().length;
}

/**
 * Finds the glossary term the pointer is on inside a text run.
 * @returns the hit, or null when the run's line holds no term there.
 */
export function findGlossaryHit(run: HTMLElement, clientX: number, clientY: number, terms: readonly GlossaryTerm[]): GlossaryHit | null {
  const layer = run.closest<HTMLElement>(".textLayer");
  if (!layer || terms.length === 0) { return null; }
  const line = readLines(layer, terms).find((l) => l.spans.includes(run));
  if (!line || line.matches.length === 0) { return null; }
  const index = line.spans.indexOf(run);
  const runStart = line.joined.starts[index] ?? 0;
  const runEnd = runStart + (line.parts[index]?.text.length ?? 0);
  const offset = pointerOffset(run, clientX, clientY);
  let match: GlossaryMatch | undefined;
  if (offset !== null) {
    const at = runStart + offset;
    match = line.matches.find((m) => m.start <= at && at < m.end);
  } else if (runEnd - runStart <= WHOLE_RUN_MAX_CHARS) {
    const touching = line.matches.filter((m) => m.start < runEnd && m.end > runStart);
    if (touching.length === 1) { match = touching[0]; }
  }
  if (!match) { return null; }
  const pieces = matchPieces(line, match);
  if (pieces.length === 0) { return null; }
  return { match, lineText: line.joined.text, group: pieces.map((p) => p.span), rect: () => deriveUnionRect(pieces.map((p) => deriveCharRangeRect(p.span, p.from, p.to))) };
}

/* ── dotted underline ─────────────────────────────────────────── */

const MARKS_CLASS = "rd-glossary-marks";

/**
 * Draws a dotted underline under the glossary's terms on every page with a text layer, as boxes over the matched runs;
 * redrawn when the glossary arrives and when pdf.js renders a page's text layer again. Single Latin letters are never underlined.
 */
export class GlossaryMarks {
  constructor(private readonly ctx: Pick<ReaderContext, "eventBus" | "prefs">, private readonly store: GlossaryStore) {
    // PLATFORM: pdf.js drops unknown page children on every re-render (zoom, scrolling back into view) and rebuilds the text layer.
    ctx.eventBus.on("textlayerrendered", ({ pageNumber }: { pageNumber: number }) => {
      const page = document.querySelector<HTMLElement>(`#viewer .page[data-page-number="${pageNumber}"]`);
      if (page) { this.paintPage(page); }
    });
    store.subscribe(() => this.paintAll());
  }

  paintAll(): void {
    for (const page of document.querySelectorAll<HTMLElement>("#viewer .page")) { this.paintPage(page); }
  }

  private paintPage(page: HTMLElement): void {
    page.querySelector(`:scope > .${MARKS_CLASS}`)?.remove();
    const layer = page.querySelector<HTMLElement>(".textLayer");
    const terms = this.store.terms;
    if (!layer || terms.length === 0 || !this.ctx.prefs.hoverPreviews) { return; }
    const frame = page.getBoundingClientRect();
    const width = page.clientWidth;
    const height = page.clientHeight;
    if (width === 0 || height === 0) { return; }
    const marks = renderElement("div", { class: MARKS_CLASS, "aria-hidden": "true" });
    marks.style.cssText = "position:absolute;inset:0;pointer-events:none;";
    for (const line of readLines(layer, terms)) {
      for (const match of line.matches) {
        if (!match.underline) { continue; }
        for (const piece of matchPieces(line, match)) {
          const r = deriveCharRangeRect(piece.span, piece.from, piece.to);
          const left = r.left - frame.left - page.clientLeft;
          const top = r.top - frame.top - page.clientTop;
          const box = renderElement("div", {});
          // Percentages keep the boxes on their words while pdf.js scales the page before it renders it again.
          box.style.cssText = `position:absolute;left:${(100 * left) / width}%;top:${(100 * top) / height}%;width:${(100 * r.width) / width}%;height:${(100 * r.height) / height}%;border-bottom:1px dotted var(--ls-reader-desc);`;
          marks.append(box);
        }
      }
    }
    if (marks.childElementCount > 0) { page.append(marks); }
  }
}

/* ── hover card ───────────────────────────────────────────────── */

const QUOTE_WORDS = 4;

function foldWords(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Whether the hovered line is where `entry` is defined: on its anchor page, holding the first words of its quote. */
function isDefinedHere(entry: GlossaryTerm, page: number, lineText: string): boolean {
  const quote = entry.anchor?.quote;
  if (entry.anchor?.page !== page || !quote) { return false; }
  const first = foldWords(quote).split(" ").slice(0, QUOTE_WORDS).join(" ");
  return first !== "" && foldWords(lineText).includes(first);
}

export interface GlossaryCardActions {
  /** Shows the entry's anchor page. */
  jump(page: number): void;
  /** Opens the Glossary tab on the entry. */
  edit(termId: string): void;
}

/**
 * The hover card of a glossary entry: the term (and its symbol typeset), the definition, a "p. N" link to where it is
 * defined ("Defined here" on that very line) and an Edit button.
 * @returns the card, once its symbol is typeset.
 */
export async function renderGlossaryCard(entry: GlossaryTerm, page: number, lineText: string, actions: GlossaryCardActions): Promise<HTMLElement> {
  const title = renderElement("span", { class: "rd-glossary-title" }, renderElement("span", { text: entry.term }));
  if (entry.symbol) {
    const math = renderElement("span", { class: "rd-glossary-symbol" });
    math.style.marginLeft = "var(--ls-space-2)";
    title.append(math);
    await renderMathInto(math, entry.symbol, false, loadCoreMath);
  }
  const edit = renderReaderIconButton(renderIcon("edit"), "Edit glossary entry", "rd-btn-sm");
  edit.addEventListener("click", () => actions.edit(entry.id));
  const header = renderElement("div", { class: "rd-hover-header" }, title, renderElement("div", { class: "rd-hover-actions" }, edit));
  const body = renderElement("div", { class: "rd-hover-text" }, renderElement("p", { text: entry.definition }));
  const anchorPage = entry.anchor?.page;
  if (anchorPage !== undefined) {
    if (isDefinedHere(entry, page, lineText)) {
      body.append(renderElement("p", { class: "rd-glossary-where", text: "Defined here" }));
    } else {
      const link = renderElement("a", { class: "rd-glossary-where", href: "#", text: `p. ${anchorPage}`, title: `Go to page ${anchorPage}, where it is defined` });
      link.addEventListener("click", (e) => { e.preventDefault(); actions.jump(anchorPage); });
      body.append(renderElement("p", {}, link));
    }
  }
  return renderElement("div", { class: "rd-glossary-card" }, header, body);
}
