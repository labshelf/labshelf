// Shows the hover preview of in-text references and links: the preview itself, its popup and where it anchors.
import type { CitationResolver, FloatResolver, PageTextCache } from "./textLayer.js";
import type { ReaderContext } from "./readerSession.js";
import type { PreviewCitations } from "./citations.js";
import type { DestPreview } from "./destPreview.js";
import { StatementResolver, deriveStatementCrop } from "./statementResolver.js";
import {
  findDestAnchor, DestContent, FLOAT_TITLES, createDestHoverAnchor, renderTextContent, runUnderPointer, TextAnchors,
} from "./hoverTarget.js";
import { findElement, renderElement } from "../../ui/dom/index.js";
import type { InTextReference } from "../inTextReferences.js";
import type { StatementReference } from "../statementReferences.js";
import { deriveClampedNumber, renderReaderIconButton } from "./elements.js";
import { renderIcon } from "../../ui/index.js";
import { isReaderKeyEvent } from "./scope.js";
import { renderSourceCitation, renderSourceLabels, type CitationHit } from "./sourceCitationCard.js";
import { deriveEquationContexts } from "../sourceEquationRefs.js";
import { definitionAt } from "../glossaryLookup.js";
import { findGlossaryHit, GlossaryMarks, renderGlossaryCard, type GlossaryStore } from "./glossaryStore.js";

// Opens one hover popup for a PDF link annotation or a text reference under the pointer.
// Owns the timers, targets and the `attempt` token that drops stale async work.

const MAX_MARKER_ENTRIES = 3;
// Hovering a caption's own label ("Figure 3.") should not pop up a picture of itself.
const SAME_PLACE_POINTS = 16;

class ReferenceContent {
  constructor(
    private readonly ctx: ReaderContext,
    private readonly resolver: CitationResolver,
    private readonly floats: FloatResolver,
    private readonly statements: StatementResolver,
    private readonly pages: PageTextCache,
    private readonly preview: DestPreview,
    private readonly citations: PreviewCitations,
  ) {}

  async prepareText(target: HoverAnchor, isCurrent: () => boolean): Promise<PopupContent | null> {
    const ref = target.ref;
    const pageEl = target.group[0]?.closest<HTMLElement>(".page");
    const pageNumber = Number(pageEl?.dataset["pageNumber"]);
    if (!ref || !pageEl || !pageNumber) { return null; }
    if (ref.kind === "float") { return this.prepareFloat(target, ref, pageEl, pageNumber, isCurrent); }
    if (ref.kind === "statement") { return this.prepareStatement(target, ref, pageEl, pageNumber, isCurrent); }
    return (await this.citations.textCard(target, pageEl, pageNumber)) ?? this.prepareCitation(ref);
  }

  private async prepareCitation(ref: Exclude<InTextReference, { kind: "float" | "statement" }>): Promise<PopupContent | null> {
    const hits: CitationHit[] = [];
    let missing = 0;
    let listed = 0;
    if (ref.kind === "numeric") {
      for (const n of ref.numbers.slice(0, MAX_MARKER_ENTRIES)) {
        const hit = await this.resolver.entryNumbered(n);
        if (hit) { hits.push({ ...hit, number: n }); }
      }
      listed = ref.numbers.length;
      missing = listed - hits.length;
    } else if (ref.kind === "key") {
      hits.push(...await this.resolver.entriesByKey(ref.keys.slice(0, MAX_MARKER_ENTRIES)));
      listed = ref.keys.length;
      missing = listed - hits.length;
    } else {
      hits.push(...await this.resolver.entriesByAuthorYear(ref));
    }
    const facts = this.ctx.sourceFacts?.current;
    const openUrl = (url: string): void => { this.ctx.host.post({ command: "openExternalLink", url }); };
    const first = hits[0];
    if (!first) { return ref.kind === "key" ? renderSourceLabels(facts, ref.keys.slice(0, MAX_MARKER_ENTRIES), openUrl) : null; }
    const more = missing > 0 && listed > MAX_MARKER_ENTRIES ? `+${missing} more` : null;
    const jump = (): void => this.jumpTo(first.pageNumber, null, first.y);
    const card = renderSourceCitation(facts, hits, more, jump, openUrl);
    if (card) { return card; }
    return renderTextContent(more ? [...hits.map((hit) => hit.text), more] : hits.map((hit) => hit.text), jump);
  }

  private async prepareFloat(
    target: HoverAnchor,
    ref: Extract<InTextReference, { kind: "float" }>,
    pageEl: HTMLElement,
    pageNumber: number,
    isCurrent: () => boolean,
  ): Promise<PopupContent | null> {
    const found = await this.floats.find(ref.floatKind, ref.label);
    if (!found || !isCurrent()) { return null; }
    if (this.isSamePlace(target, pageEl, pageNumber, found.pageNumber, found.captionY)) { return null; }
    const canvas = await this.preview.renderRegion(found.pageNumber, found.region);
    if (!canvas) { return null; }
    return {
      title: `${FLOAT_TITLES[ref.floatKind]} ${ref.label.toUpperCase()} · Page ${found.pageNumber}`,
      body: canvas,
      copyText: null,
      jump: () => this.jumpTo(found.pageNumber, found.region.x0, found.region.yTop),
    };
  }

  /** Previews a statement as its cropped text, a section as a band from its heading; only targets found in this PDF. */
  private async prepareStatement(
    target: HoverAnchor,
    ref: StatementReference,
    pageEl: HTMLElement,
    pageNumber: number,
    isCurrent: () => boolean,
  ): Promise<PopupContent | null> {
    const found = await this.statements.find(ref);
    if (!found || !isCurrent()) { return null; }
    // Hovering the heading itself ("Lemma 4.1." opening the statement) should not preview it.
    if (this.isSamePlace(target, pageEl, pageNumber, found.pageNumber, found.y)) { return null; }
    const name = `${ref.word.charAt(0).toUpperCase()}${ref.word.slice(1)} ${ref.label}`;
    const jump = (): void => this.jumpTo(found.pageNumber, found.x, found.y);
    const crop = found.section ? null : await deriveStatementCrop(this.pages, found.pageNumber, { x: found.x, y: found.y }, isCurrent);
    if (!isCurrent()) { return null; }
    const canvas = crop
      ? await this.preview.renderRegions(crop.parts)
      : await this.preview.render(found.pageNumber, found.x, found.y);
    if (!canvas) { return null; }
    return { title: `${name} · ${crop ? crop.pages : `Page ${found.pageNumber}`}`, body: canvas, copyText: null, jump };
  }

  // Whether the hovered reference sits where its target is: a caption's own label, a statement's own heading.
  private isSamePlace(target: HoverAnchor, pageEl: HTMLElement, pageNumber: number, targetPage: number, targetY: number): boolean {
    if (targetPage !== pageNumber) { return false; }
    const view = this.ctx.pdfViewer.getPageView(pageNumber - 1) as { viewport?: { convertToPdfPoint(x: number, y: number): number[] } } | undefined;
    const at = target.rect();
    const pdfY = view?.viewport?.convertToPdfPoint(0, at.top + at.height / 2 - pageEl.getBoundingClientRect().top - pageEl.clientTop)[1];
    return pdfY !== undefined && Math.abs(pdfY - targetY) < SAME_PLACE_POINTS;
  }

  /** Goes through the link service so the jump lands in the back/forward history like a followed link. */
  private jumpTo(pageNumber: number, x: number | null, y: number | null): void {
    const dest = [pageNumber - 1, { name: "XYZ" }, x, y, null] as unknown as PdfDestination;
    void this.ctx.linkService.goToDestination(dest);
  }
}

const CLOSE_GRACE_MS = 150;

export class HoverPreview {
  private readonly popup = new HoverPopup();
  private links: DestContent;
  private references: ReferenceContent;
  private readonly texts = new TextAnchors();
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Target of the visible popup, and the one whose delay is running. */
  private open: HoverAnchor | null = null;
  private pending: HoverAnchor | null = null;
  /** Identifies the current pending/visible popup; async work belonging to an older one is dropped. */
  private attempt = 0;
  private lastMove: { run: HTMLElement; x: number; y: number } | null = null;
  private moveFrame = 0;
  /** The dotted underline of the glossary's terms. */
  readonly marks: GlossaryMarks | null;

  constructor(
    private readonly ctx: ReaderContext,
    resolver: CitationResolver,
    floats: FloatResolver,
    private readonly preview: DestPreview,
    private readonly citations: PreviewCitations,
    pageText: PageTextCache,
    /** The paper's glossary; absent, defined terms are neither underlined nor previewed. */
    private readonly glossary?: GlossaryStore,
  ) {
    this.links = new DestContent(ctx, resolver, pageText, preview, citations);
    this.marks = glossary ? new GlossaryMarks(ctx, glossary) : null;
    this.references = this.createReferences(resolver, floats, pageText);
    ctx.sourceFacts?.subscribe((facts) => this.texts.setEquationContexts(deriveEquationContexts(facts)));
    const viewer = findElement("viewer");
    viewer.addEventListener("mouseover", (e) => this.onOver(e));
    viewer.addEventListener("mouseout", (e) => this.onOut(e));
    viewer.addEventListener("mousemove", (e) => this.onTextMove(e), { passive: true });
    this.popup.onEnter(() => this.cancelClose());
    this.popup.onLeave(() => this.scheduleClose());
    ctx.container.addEventListener("scroll", () => this.close(), { passive: true });
    ctx.eventBus.on("scalechanging", () => this.close());
    document.addEventListener("keydown", (e) => { if (isReaderKeyEvent(e)) { this.close(); } });
    document.addEventListener("mousedown", (e) => { if (!this.popup.contains(e.target as Node)) { this.close(); } });
  }

  /**
   * Answers from another document's text, e.g. after a reload; any open popup belonged to the old one.
   */
  useText(resolver: CitationResolver, floats: FloatResolver, pageText: PageTextCache): void {
    this.close();
    this.links = new DestContent(this.ctx, resolver, pageText, this.preview, this.citations);
    this.references = this.createReferences(resolver, floats, pageText);
  }

  // Statement headings are indexed here rather than by the host: only the hover preview needs them.
  private createReferences(resolver: CitationResolver, floats: FloatResolver, pageText: PageTextCache): ReferenceContent {
    const statements = new StatementResolver(pageText);
    if (this.enabled) { statements.warmUp(); }
    return new ReferenceContent(this.ctx, resolver, floats, statements, pageText, this.preview, this.citations);
  }

  /**
   * Cancels any pending open, hides the popup and discards in-flight preview work.
   */
  close(): void {
    this.cancelPending();
    this.cancelClose();
    this.preview.cancel();
    this.hide();
  }

  private get enabled(): boolean { return this.ctx.prefs.hoverPreviews; }

  private hide(): void {
    this.open = null;
    this.popup.hide();
  }

  private cancelPending(): void {
    this.attempt++;
    if (this.openTimer) { clearTimeout(this.openTimer); this.openTimer = null; }
    this.pending = null;
  }

  /**
   * Opens a popup for `target` once the reader has rested on it for the configured delay. The content is prepared
   * while the delay runs, so reference lookup and page rendering do not add to it.
   */
  private schedule(target: HoverAnchor, prepare: (isCurrent: () => boolean) => Promise<PopupContent | null>): void {
    this.cancelPending();
    const attempt = this.attempt;
    const isCurrent = (): boolean => attempt === this.attempt;
    this.pending = target;
    const rested = new Promise<void>((resolve) => {
      this.openTimer = setTimeout(resolve, Math.max(0, this.ctx.prefs.hoverDelayMs));
    });
    // A broken destination or a failed extraction simply has no preview; the page itself is untouched.
    const content = prepare(isCurrent).catch(() => null);
    void Promise.all([rested, content]).then(([, ready]) => {
      if (!isCurrent()) { return; }
      this.openTimer = null;
      this.pending = null;
      // A drag that began before the delay ran out may have selected text by now.
      if (ready && !hasPageSelection()) { this.show(target, ready); }
    });
  }

  private scheduleClose(): void {
    this.cancelClose();
    this.closeTimer = setTimeout(() => { this.closeTimer = null; this.hide(); }, CLOSE_GRACE_MS);
  }

  private cancelClose(): void {
    if (this.closeTimer) { clearTimeout(this.closeTimer); this.closeTimer = null; }
  }

  /** Leaving a target cancels its pending popup, or starts closing its open one; moving into the popup keeps it. */
  private onOut(e: MouseEvent): void {
    const from = e.target as Node;
    const to = e.relatedTarget as Node | null;
    const left = (target: HoverAnchor | null): boolean =>
      target !== null && target.group.some((g) => g.contains(from))
      && !(to !== null && (this.popup.contains(to) || target.group.some((g) => g.contains(to))));
    if (left(this.pending)) { this.cancelPending(); }
    if (left(this.open)) { this.scheduleClose(); }
  }

  private onOver(e: MouseEvent): void {
    // A pressed button or a selection in the pages means the reader is selecting text: its bubble must stay uncovered.
    if (!this.enabled || e.buttons !== 0 || hasPageSelection()) { return; }
    const link = findDestAnchor(e);
    if (!link) { return; }
    const target = createDestHoverAnchor(link);
    if (isSameHoverAnchor(target, this.open)) { this.cancelClose(); return; }
    if (isSameHoverAnchor(target, this.pending)) { return; }
    this.schedule(target, (isCurrent) => this.links.prepare(link, isCurrent));
  }

  private onTextMove(e: MouseEvent): void {
    // A pressed button means the reader is selecting text, not pointing at it.
    if (!this.enabled || e.buttons !== 0 || hasPageSelection()) { return; }
    const run = runUnderPointer(e);
    if (!run) { return; }
    this.lastMove = { run, x: e.clientX, y: e.clientY };
    // One probe per frame, however many move events the frame carried.
    if (this.moveFrame) { return; }
    this.moveFrame = requestAnimationFrame(() => { this.moveFrame = 0; this.probeText(); });
  }

  /**
   * Decides what the pointer is on. The delay belongs to the REFERENCE, not to the pointer position: a hand never
   * holds still, and restarting the timer on every tremor made the popup wait for a stillness that does not come.
   */
  private probeText(): void {
    const move = this.lastMove;
    if (!move || !move.run.isConnected) { return; }
    // A citation or reference wins over a glossary term in the same text.
    const target = this.texts.targetAt(move.run, move.x, move.y) ?? this.glossaryTargetAt(move.run, move.x, move.y);
    if (target && isSameHoverAnchor(target, this.open)) { this.cancelClose(); return; }
    // Inside a long run the pointer can leave a reference without leaving the element, so no mouseout says so.
    if (isTextAnchor(this.open) && this.open.group.includes(move.run) && !this.closeTimer) { this.scheduleClose(); }
    if (!target) {
      if (isTextAnchor(this.pending)) { this.cancelPending(); }
      return;
    }
    if (isSameHoverAnchor(target, this.pending)) { return; }
    const term = target.term;
    this.schedule(target, term ? () => this.prepareGlossary(target, term) : (isCurrent) => this.references.prepareText(target, isCurrent));
  }

  private glossaryTargetAt(run: HTMLElement, x: number, y: number): HoverAnchor | null {
    if (!this.glossary) { return null; }
    const hit = findGlossaryHit(run, x, y, this.glossary.terms);
    return hit ? { group: hit.group, ref: null, term: { start: hit.match.start, end: hit.match.end, key: hit.match.key, lineText: hit.lineText }, rect: hit.rect } : null;
  }

  /** The definition of the hovered term valid at the hovered page, as a card. */
  private async prepareGlossary(target: HoverAnchor, term: NonNullable<HoverAnchor["term"]>): Promise<PopupContent | null> {
    const page = Number(target.group[0]?.closest<HTMLElement>(".page")?.dataset["pageNumber"]);
    const entry = this.glossary && page ? definitionAt(this.glossary.terms, term.key, page) : undefined;
    if (!entry) { return null; }
    const card = await renderGlossaryCard(entry, page, term.lineText, {
      jump: (to) => { this.close(); void this.ctx.linkService.goToDestination([to - 1, { name: "XYZ" }, null, null, null] as unknown as PdfDestination); },
      edit: (termId) => { this.close(); this.glossary?.reveal(termId); },
    });
    return { title: entry.term, body: card, copyText: null, jump: () => undefined, bare: true };
  }

  private show(target: HoverAnchor, content: PopupContent): void {
    this.cancelClose();
    this.open = target;
    this.popup.show(
      content,
      target.rect(),
      (text) => { this.ctx.host.post({ command: "copyText", text }); this.close(); },
      () => { this.close(); content.jump(); },
    );
  }
}

/** Drives the #hover-popup element: fills it with a title, actions and body, places it next to its anchor and hides it. */

class HoverPopup {
  private readonly el = findElement("hover-popup");

  onEnter(handler: () => void): void { this.el.addEventListener("mouseenter", handler); }

  onLeave(handler: () => void): void { this.el.addEventListener("mouseleave", handler); }

  contains(node: Node): boolean { return this.el.contains(node); }

  hide(): void {
    this.el.classList.remove("rd-visible");
    this.el.replaceChildren();
  }

  show(content: PopupContent, anchor: DOMRect, onCopy: (text: string) => void, onJump: () => void): void {
    const actions = renderElement("div", { class: "rd-hover-actions" });
    const { copyText } = content;
    if (copyText) {
      const copy = renderReaderIconButton(renderIcon("copy"), "Copy reference", "rd-btn-sm");
      copy.addEventListener("click", () => onCopy(copyText));
      actions.append(copy);
    }
    const go = renderReaderIconButton(renderIcon("arrow-right"), content.jumpLabel ?? "Jump to destination", "rd-btn-sm");
    go.addEventListener("click", onJump);
    actions.append(go);

    this.el.replaceChildren(...(content.bare ? [content.body] : [renderElement("div", { class: "rd-hover-header" }, renderElement("span", {}, content.title), actions), content.body]));
    this.el.classList.add("rd-visible");
    const p = this.el.getBoundingClientRect();
    const below = anchor.bottom + 8;
    const top = below + p.height <= window.innerHeight - 8 ? below : anchor.top - p.height - 8;
    this.el.style.top = `${deriveClampedNumber(top, 8, Math.max(8, window.innerHeight - p.height - 8))}px`;
    this.el.style.left = `${deriveClampedNumber(anchor.left + anchor.width / 2 - p.width / 2, 8, Math.max(8, window.innerWidth - p.width - 8))}px`;
  }
}

/** Declares what a pending or visible hover popup belongs to, and what it shows. */

export type PdfDestination = Parameters<ReaderContext["linkService"]["goToDestination"]>[0];

export interface HoverAnchor {
  /** Every element of the target: a link, or the text runs of a reference — OCR text is one run per word, and crossing words must neither restart nor close the popup. */
  group: Element[];
  /** The reference inside those runs; tells two references in one long run apart. Null for a link annotation. */
  ref: InTextReference | null;
  /** The glossary term inside those runs, and the joined text of its line; absent for links and references. */
  term?: { start: number; end: number; key: string; lineText: string };
  /** Where the reference sits on screen, for placing the popup. */
  rect(): DOMRect;
}

export interface PopupContent {
  title: string;
  body: HTMLElement;
  copyText: string | null;
  jump: () => void;
  /** Names what the jump button does; defaults to going to the destination. */
  jumpLabel?: string;
  /** The card brings its own actions, so the popup shows no title bar. */
  bare?: boolean;
}

/** Whether text in the pages is selected, which the selection bubble then acts on. */
function hasPageSelection(): boolean {
  const selection = window.getSelection();
  const viewer = document.getElementById("viewer");
  if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !viewer) { return false; }
  return selection.getRangeAt(0).intersectsNode(viewer) && selection.toString().trim() !== "";
}

function isSameHoverAnchor(a: HoverAnchor | null, b: HoverAnchor | null): boolean {
  return a !== null && b !== null && a.group[0] === b.group[0] && a.ref?.start === b.ref?.start && a.ref?.end === b.ref?.end
    && a.term?.start === b.term?.start && a.term?.end === b.term?.end;
}

/** Whether a target lies inside text (a reference or a glossary term) rather than on a link. */
function isTextAnchor(target: HoverAnchor | null): target is HoverAnchor {
  return target !== null && (target.ref !== null || target.term !== undefined);
}
