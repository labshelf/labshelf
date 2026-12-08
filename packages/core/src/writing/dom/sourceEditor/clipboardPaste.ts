// A paste or drop of LabShelf's clipboard payload into a LaTeX or Typst source, written in the form the file needs: a
// quote or a paper as a citation with its scope saved, an equation as an equation environment, a note fragment as
// source; pasted labels the document already has are renamed. From other applications: Word or Google Docs HTML as
// source with its headings nested under the cursor's and its citations of library papers cited, an image saved under
// figures/ and shown as a figure, a lone DOI or arXiv id as a citation of its paper (imported first when the library
// lacks it). Anything else is CodeMirror's own paste.
import { EditorSelection, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { randomHex } from "../../../encoding/bytes.js";
import {
  createOfficeCitationResolver, detectOfficeSource, findPaperByIdentifier, officeHtmlToLatex, officeHtmlToMarkdown, parsePastedIdentifier, readClip,
  type ClipboardDataLike, type ClipItem, type ClipPaper, type LabshelfClip, type PastedIdentifier,
} from "../../../clipboard/index.js";
import { formatError, type ILogger, type PaperRecord } from "../../../index.js";
import { bytesOf } from "../../../qmd/dom/imageView.js";
import { showToast } from "../../../ui/dom/index.js";
import { deriveScopedCitationSpec, recordCitationScope, type CitationScope, type CitationScopeRecord } from "../../citations/citationScopes.js";
import { placeCitation, type CitationSpec } from "../../citations/citationWriter.js";
import { createCitationSnippet } from "../../citations/citeKeys.js";
import {
  MAX_PASTED_IMAGE_BYTES, deriveHeadingContext, isPastedImageType, markdownToLatex, markdownToTypst, pastedImageName, pathFromFile, renameClashingLabels, writePastedFigure,
} from "../../clipboard/index.js";
import type { SourceLanguage } from "./formatting.js";
import { deriveEditorCiteCommand, saveCitationScopes, writeScopedCitation, type LibraryCitationDeps } from "./libraryCitation.js";
import { reviewEdit } from "./review.js";

export interface ClipboardPasteDeps {
  language: SourceLanguage;
  /** Project-relative path of the file, for the scope records. */
  path: string;
  papers(): Promise<readonly PaperRecord[]>;
  /** Where a pasted citation's scope is saved and the bibliography refreshed; without it a pasted citation is text only. */
  citation: LibraryCitationDeps | undefined;
  /** Saves a pasted image under the name (or the first free one) in figures/ beside the file; resolves to its project-relative path. Without it an image paste is CodeMirror's. */
  saveAsset?: ((name: string, bytes: Uint8Array) => Promise<string>) | undefined;
  /** Adds the paper a DOI or arXiv id names to the library; without it a pasted identifier the library lacks stays text. */
  importByIdentifier?: ((input: string) => Promise<PaperRecord>) | undefined;
  logger: ILogger;
}

export interface ClipboardPaste {
  extension: Extension;
  /** The right-click Paste: the payload carried on the clipboard's HTML when the browser can read it, else the text as it is. */
  pasteFromMenu(view: EditorView, text: string): Promise<void>;
}

/** A range waiting for an async paste, moved by the edits made meanwhile. */
interface PendingRange { from: number; to: number }

/** What a paste or drop carries: its flavours and, from a browser, its files. */
type PasteData = Pick<ClipboardDataLike, "getData"> & { files?: ArrayLike<File> | null };

/** The library's papers as last read, for the synchronous conversion of a citation field. */
interface PaperCache { papers: readonly PaperRecord[] | undefined; at: number; loading: boolean }

const MODULE = "editor.clipboardPaste";
const PASTE = "input.paste";
const TYPST_LABEL = /<[\p{L}\p{N}_][\p{L}\p{N}_:.-]*>/u;
/** How long the papers read on focus serve a citation field before the next focus reads them again. */
const PAPERS_TTL_MS = 30_000;

/** Replaces the range with the text as a paste that review mode records, the cursor after it. */
function insertPasted(view: EditorView, range: PendingRange, text: string): void {
  view.dispatch(view.state.update({
    changes: { from: range.from, to: range.to, insert: text }, selection: EditorSelection.cursor(range.from + text.length),
    scrollIntoView: true, userEvent: PASTE, annotations: reviewEdit.of(true),
  }));
}

/** The library's record of a pasted paper, by id and else by cite key. */
async function findPaper(deps: ClipboardPasteDeps, paper: ClipPaper): Promise<PaperRecord | undefined> {
  const papers = await deps.papers();
  return papers.find((candidate) => paper.id !== undefined && candidate.id === paper.id) ?? papers.find((candidate) => candidate.citeKey === paper.citeKey);
}

/** A label as the format writes an equation's: `eq:energy` in LaTeX, `eq-energy` in Typst, whatever prefix it came with. */
function deriveEquationLabel(label: string, language: SourceLanguage): string {
  const name = label.replace(/^eq[-:]/, "");
  return language === "latex" ? `eq:${name}` : `eq-${name}`;
}

/** An equation item as an equation environment (Typst: block math) with its label and, when known, where it came from. */
function writeEquation(item: Extract<ClipItem, { kind: "equation" }>, language: SourceLanguage): string {
  const label = item.label ?? item.paper?.citeKey;
  const tex = item.tex.trim();
  const origin = item.paper && `From ${item.paper.citeKey}${item.page === undefined ? "" : `, p. ${item.page}`}`;
  if (language === "latex") {
    const body = `\\begin{equation}\n${tex}\n${label === undefined ? "" : `\\label{${deriveEquationLabel(label, language)}}\n`}\\end{equation}`;
    return origin ? `${body}\n% ${origin}` : body;
  }
  const body = `$ ${tex} $${label === undefined ? "" : ` <${deriveEquationLabel(label, language)}>`}`;
  return origin ? `${body}\n// ${origin}` : body;
}

/** The source text an item that is no citation becomes, labels renamed against the document. */
function writeTextItem(view: EditorView, item: Exclude<ClipItem, { kind: "quote" | "paper" }>, language: SourceLanguage): string {
  const doc = view.state.doc.toString();
  switch (item.kind) {
    case "equation": return renameClashingLabels(writeEquation(item, language), doc, language);
    case "markdown": {
      const source = language === "latex" ? markdownToLatex(item.markdown, { citeCommand: deriveEditorCiteCommand(view, language) }) : markdownToTypst(item.markdown);
      return renameClashingLabels(source, doc, language);
    }
    case "source": return item.format === language ? renameClashingLabels(item.text, doc, language) : item.text;
  }
}

/** A quote as Cite from Library writes a passage: the quotation, the citation of its page, the scope saved; a paper the library lacks is cited as text only. */
async function writeQuote(view: EditorView, item: Extract<ClipItem, { kind: "quote" }>, range: PendingRange, deps: ClipboardPasteDeps): Promise<void> {
  const scope: CitationScope = item.page === undefined ? { kind: "paper" } : { kind: "passage", page: item.page, text: item.text };
  const key = item.paper.citeKey;
  const spec: CitationSpec = item.page === undefined ? { key, quotation: item.text } : deriveScopedCitationSpec(key, scope, true, { annotations: [], notes: undefined });
  const paper = deps.citation && await findPaper(deps, item.paper);
  if (deps.citation && paper) {
    const text = createCitationSnippet(deps.language, key, { ...(spec.page === undefined ? {} : { page: spec.page }), quotation: item.text });
    await writeScopedCitation(view, deps.citation, { paper, scope, quoted: true, spec, text }, { file: deps.path, logger: deps.logger, range, userEvent: PASTE });
    return;
  }
  const placed = placeCitation(deps.language, view.state.doc.toString(), range, spec, { command: deriveEditorCiteCommand(view, deps.language) });
  insertPasted(view, { from: placed.from, to: placed.to }, placed.insert);
}

/**
 * Saves a paper scope for each paper, anchored to the span (`within`: to its key's first occurrence in the span, for
 * citations spread over pasted text), then refreshes the bibliography.
 */
async function savePaperScopes(view: EditorView, found: readonly PaperRecord[], span: { start: number; end: number }, deps: ClipboardPasteDeps, within = false): Promise<void> {
  if (!deps.citation || found.length === 0) return;
  const text = view.state.doc.toString();
  const inserted = text.slice(span.start, span.end);
  const createdAt = new Date().toISOString();
  const records: CitationScopeRecord[] = [...new Map(found.map((paper) => [paper.citeKey, paper])).values()].map((paper) => {
    const at = within ? inserted.indexOf(paper.citeKey) : -1;
    const anchor = at < 0 ? span : { start: span.start + at, end: span.start + at + paper.citeKey.length };
    return recordCitationScope(text, anchor, { id: randomHex(8), file: deps.path, key: paper.citeKey, scope: { kind: "paper" }, createdAt });
  });
  await saveCitationScopes(deps.citation, records, deps.logger);
}

/** One citation of every key at the range (`\cite{a,b}`, Typst `@a @b`); the `found` papers' scopes saved and the bibliography refreshed. */
async function writeCitation(view: EditorView, keys: readonly string[], range: PendingRange, deps: ClipboardPasteDeps, found: readonly PaperRecord[]): Promise<void> {
  const unique = [...new Set(keys)];
  const { language } = deps;
  const command = deriveEditorCiteCommand(view, language);
  const placed = language === "latex"
    ? placeCitation(language, view.state.doc.toString(), range, { key: unique.join(",") }, { command })
    : placeCitation(language, view.state.doc.toString(), range, { key: unique[0]! });
  const insert = language === "latex" ? placed.insert : `${placed.insert}${unique.slice(1).map((key) => ` @${key}`).join("")}`;
  insertPasted(view, { from: placed.from, to: placed.to }, insert);
  await savePaperScopes(view, found, { start: placed.command.start, end: placed.from + insert.length }, deps);
}

/** One citation of every pasted paper at the range, each paper the library has getting its scope saved. */
async function writePapers(view: EditorView, papers: readonly ClipPaper[], range: PendingRange, deps: ClipboardPasteDeps): Promise<void> {
  const found = deps.citation ? (await Promise.all(papers.map((paper) => findPaper(deps, paper)))).filter((paper): paper is PaperRecord => paper !== undefined) : [];
  await writeCitation(view, papers.map((paper) => paper.citeKey), range, deps, found);
}

/** Word or Google Docs HTML as the file's source, headings nested under the cursor's, citation fields of library papers cited. */
async function writeOffice(view: EditorView, html: string, range: PendingRange, deps: ClipboardPasteDeps, papers: readonly PaperRecord[]): Promise<void> {
  const doc = view.state.doc.toString();
  const { language } = deps;
  const cited: PaperRecord[] = [];
  const resolveCitation = createOfficeCitationResolver(papers, (paper) => cited.push(paper));
  const { baseLevel, documentClass } = deriveHeadingContext(doc, range.from, language);
  const source = language === "latex"
    ? officeHtmlToLatex(html, { baseLevel, resolveCitation, ...(documentClass === undefined ? {} : { documentClass }) })
    : markdownToTypst(officeHtmlToMarkdown(html, { baseLevel, resolveCitation }));
  const text = renameClashingLabels(source, doc, language);
  const start = range.from;
  insertPasted(view, range, text);
  await savePaperScopes(view, cited, { start, end: start + text.length }, deps, true);
}

/** Saves the image under figures/ beside the file and writes a figure showing it, the cursor in its empty caption. */
async function writeImage(view: EditorView, file: File, range: PendingRange, deps: ClipboardPasteDeps, saveAsset: NonNullable<ClipboardPasteDeps["saveAsset"]>): Promise<void> {
  if (file.size > MAX_PASTED_IMAGE_BYTES) {
    showToast(`The image is larger than ${MAX_PASTED_IMAGE_BYTES / 1024 / 1024} MB, so it was not added.`, "error");
    return;
  }
  try {
    const path = await saveAsset(pastedImageName(file.type, new Date()), await bytesOf(file));
    const figure = writePastedFigure(pathFromFile(deps.path, path), deps.language);
    const start = range.from;
    insertPasted(view, range, figure.text);
    view.dispatch({ selection: EditorSelection.cursor(start + figure.caption) });
  } catch (error) {
    void deps.logger.error(MODULE, error, { action: "pasteImage" });
    showToast(`Could not save the pasted image: ${formatError(error)}`, "error");
  }
}

/** A lone DOI or arXiv id as a citation of its library paper, imported first when the library lacks it; on failure the text as pasted. */
async function writeIdentifier(view: EditorView, identifier: PastedIdentifier, range: PendingRange, deps: ClipboardPasteDeps): Promise<void> {
  let paper = findPaperByIdentifier(await deps.papers(), identifier);
  if (!paper && deps.importByIdentifier) {
    const done = showToast(`Adding ${identifier.input} to the library…`);
    try {
      paper = await deps.importByIdentifier(identifier.input);
    } catch (error) {
      insertPasted(view, range, identifier.input);
      showToast(`Could not add ${identifier.input}: ${formatError(error)}`, "error");
      return;
    } finally {
      done();
    }
  }
  if (!paper) {
    insertPasted(view, range, identifier.input);
    return;
  }
  await writeCitation(view, [paper.citeKey], range, deps, [paper]);
  showToast(`Cited ${paper.citeKey}`, "ok");
}

/** The first image file of a paste or drop, of a type a figure can show. */
const imageFileOf = (data: PasteData): File | undefined => Array.from(data.files ?? []).find((file) => isPastedImageType(file.type));

/** The items written one after another at the range; blocks are set apart from what is around them by a blank line. */
async function writeClip(view: EditorView, clip: LabshelfClip, range: PendingRange, deps: ClipboardPasteDeps): Promise<void> {
  const { items } = clip;
  if (items.every((item) => item.kind === "paper")) {
    await writePapers(view, items.map((item) => item.paper), range, deps);
    return;
  }
  const isBlock = (item: ClipItem | undefined): boolean => item !== undefined && item.kind !== "quote" && item.kind !== "paper";
  for (const [index, item] of items.entries()) {
    if (index > 0) {
      const head = view.state.selection.main.head;
      range.from = head;
      range.to = head;
      if (isBlock(item) || isBlock(items[index - 1])) insertPasted(view, range, "\n\n");
      range.from = view.state.selection.main.head;
      range.to = range.from;
    }
    if (item.kind === "quote") await writeQuote(view, item, range, deps);
    else if (item.kind === "paper") await writePapers(view, [item.paper], range, deps);
    else insertPasted(view, range, writeTextItem(view, item, deps.language));
  }
}

/** Whether pasted plain text defines a label of the file's language, so its labels are checked against the document. */
const hasLabel = (text: string, language: SourceLanguage): boolean => (language === "latex" ? text.includes("\\label{") : TYPST_LABEL.test(text));

/** The source editor's paste and drop of LabShelf's payload, and the right-click Paste through the same conversion. */
export function createClipboardPaste(deps: ClipboardPasteDeps): ClipboardPaste {
  const pending = new WeakMap<EditorView, Set<PendingRange>>();
  // Text typed while a paste waits for the library stays before the paste, which goes where the selection was.
  const tracker = EditorView.updateListener.of((update) => {
    if (!update.docChanged) return;
    for (const range of pending.get(update.view) ?? []) {
      range.from = update.changes.mapPos(range.from, 1);
      range.to = Math.max(range.from, update.changes.mapPos(range.to, -1));
    }
  });

  /** Runs an async write at a range that follows the edits made until it lands. */
  const run = (view: EditorView, at: { from: number; to: number }, write: (range: PendingRange) => Promise<void>): void => {
    const range: PendingRange = { ...at };
    const ranges = pending.get(view) ?? new Set<PendingRange>();
    pending.set(view, ranges);
    ranges.add(range);
    void write(range)
      .catch((error: unknown) => { void deps.logger.error(MODULE, error, { action: "paste" }); })
      .finally(() => { ranges.delete(range); });
  };

  // A citation field is converted while the paste event lasts, so the papers are read ahead, on focus.
  const cache: PaperCache = { papers: undefined, at: 0, loading: false };
  const prefetch = (): void => {
    if (cache.loading || (cache.papers && Date.now() - cache.at < PAPERS_TTL_MS)) return;
    cache.loading = true;
    deps.papers().then((papers) => { cache.papers = papers; cache.at = Date.now(); }, () => undefined).finally(() => { cache.loading = false; });
  };

  /** Word or Google Docs HTML, an image file, then a lone DOI or arXiv id; false leaves the paste to what follows. */
  const pasteExternal = (view: EditorView, data: PasteData, at: { from: number; to: number }, preventDefault: () => void): boolean => {
    const html = data.getData("text/html");
    if (html && detectOfficeSource(html) !== "other") {
      preventDefault();
      // Without the papers read yet, no citation field is resolved.
      run(view, at, (range) => writeOffice(view, html, range, deps, cache.papers ?? []));
      return true;
    }
    const image = imageFileOf(data);
    const { saveAsset } = deps;
    if (image && saveAsset) {
      preventDefault();
      run(view, at, (range) => writeImage(view, image, range, deps, saveAsset));
      return true;
    }
    const identifier = parsePastedIdentifier(data.getData("text/plain"));
    if (!identifier) return false;
    const known = cache.papers && findPaperByIdentifier(cache.papers, identifier);
    // With the papers read and no importer, an identifier the library lacks is plain text.
    if (!known && !deps.importByIdentifier && cache.papers) return false;
    preventDefault();
    run(view, at, (range) => writeIdentifier(view, identifier, range, deps));
    return true;
  };

  /** Writes the payload, the conversion of another application's paste or the label-renamed text at the range; false leaves the paste to CodeMirror. */
  const paste = (view: EditorView, data: PasteData, at: { from: number; to: number }, preventDefault: () => void): boolean => {
    const clip = readClip(data);
    if (clip) {
      preventDefault();
      run(view, at, (range) => writeClip(view, clip, range, deps));
      return true;
    }
    if (pasteExternal(view, data, at, preventDefault)) return true;
    const text = data.getData("text/plain");
    if (text && hasLabel(text, deps.language)) {
      const renamed = renameClashingLabels(text, view.state.doc.toString(), deps.language);
      if (renamed !== text) {
        preventDefault();
        insertPasted(view, at, renamed);
        return true;
      }
    }
    return false;
  };

  const handlers = EditorView.domEventHandlers({
    paste(event, view) {
      const data = event.clipboardData;
      if (!data) return false;
      const { from, to } = view.state.selection.main;
      return paste(view, data, { from, to }, () => event.preventDefault());
    },
    drop(event, view) {
      const data = event.dataTransfer;
      if (!data || !(readClip(data) || (deps.saveAsset && imageFileOf(data)))) return false;
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (at === null) return false;
      return paste(view, data, { from: at, to: at }, () => event.preventDefault());
    },
    focus() { prefetch(); return false; },
  });

  return {
    extension: [tracker, handlers],
    async pasteFromMenu(view, text) {
      let html: string | undefined;
      try {
        // Chromium does not hand a page custom clipboard types, so the payload is read from the HTML flavour that carries it.
        const items = await navigator.clipboard.read();
        const item = items.find((candidate) => candidate.types.includes("text/html"));
        html = item ? await (await item.getType("text/html")).text() : "";
      } catch {
        html = undefined;
      }
      // The menu is open while the clipboard is read, so the selection is still the one it was opened on.
      const { from, to } = view.state.selection.main;
      const range = { from, to };
      const data = { getData: (type: string): string => (type === "text/html" ? html ?? "" : type === "text/plain" ? text : "") };
      if (html === undefined || !paste(view, data, range, () => undefined)) insertPasted(view, range, text);
    },
  };
}
