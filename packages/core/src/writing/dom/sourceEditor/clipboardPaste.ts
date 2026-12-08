// A paste or drop of LabShelf's clipboard payload into a LaTeX or Typst source, written in the form the file needs: a
// quote or a paper as a citation with its scope saved, an equation as an equation environment, a note fragment as
// source; pasted labels the document already has are renamed. Anything else is CodeMirror's own paste.
import { EditorSelection, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { randomHex } from "../../../encoding/bytes.js";
import { readClip, type ClipboardDataLike, type ClipItem, type ClipPaper, type LabshelfClip } from "../../../clipboard/index.js";
import type { ILogger, PaperRecord } from "../../../index.js";
import { deriveScopedCitationSpec, recordCitationScope, type CitationScope, type CitationScopeRecord } from "../../citations/citationScopes.js";
import { placeCitation, type CitationSpec } from "../../citations/citationWriter.js";
import { createCitationSnippet } from "../../citations/citeKeys.js";
import { markdownToLatex, markdownToTypst, renameClashingLabels } from "../../clipboard/index.js";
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
  logger: ILogger;
}

export interface ClipboardPaste {
  extension: Extension;
  /** The right-click Paste: the payload carried on the clipboard's HTML when the browser can read it, else the text as it is. */
  pasteFromMenu(view: EditorView, text: string): Promise<void>;
}

/** A range waiting for an async paste, moved by the edits made meanwhile. */
interface PendingRange { from: number; to: number }

const MODULE = "editor.clipboardPaste";
const PASTE = "input.paste";
const TYPST_LABEL = /<[\p{L}\p{N}_][\p{L}\p{N}_:.-]*>/u;

/**
 * The hook for a paste from other applications (Word or Google Docs HTML, images), which a later package fills in.
 * @returns true when it wrote the paste; false leaves it to CodeMirror
 */
function pasteExternal(_view: EditorView, _data: Pick<ClipboardDataLike, "getData">): boolean {
  return false;
}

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

/** One citation of every pasted paper at the range (`\cite{a,b}`, Typst `@a @b`), each paper's scope saved and the bibliography refreshed. */
async function writePapers(view: EditorView, papers: readonly ClipPaper[], range: PendingRange, deps: ClipboardPasteDeps): Promise<void> {
  const keys = [...new Set(papers.map((paper) => paper.citeKey))];
  const found = deps.citation ? (await Promise.all(papers.map((paper) => findPaper(deps, paper)))).filter((paper): paper is PaperRecord => paper !== undefined) : [];
  const { language } = deps;
  const command = deriveEditorCiteCommand(view, language);
  const placed = language === "latex"
    ? placeCitation(language, view.state.doc.toString(), range, { key: keys.join(",") }, { command })
    : placeCitation(language, view.state.doc.toString(), range, { key: keys[0]! });
  const insert = language === "latex" ? placed.insert : `${placed.insert}${keys.slice(1).map((key) => ` @${key}`).join("")}`;
  insertPasted(view, { from: placed.from, to: placed.to }, insert);
  if (!deps.citation || found.length === 0) return;
  const anchor = { start: placed.command.start, end: placed.from + insert.length };
  const text = view.state.doc.toString();
  const createdAt = new Date().toISOString();
  const records: CitationScopeRecord[] = [...new Map(found.map((paper) => [paper.citeKey, paper])).values()]
    .map((paper) => recordCitationScope(text, anchor, { id: randomHex(8), file: deps.path, key: paper.citeKey, scope: { kind: "paper" }, createdAt }));
  await saveCitationScopes(deps.citation, records, deps.logger);
}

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

  const run = (view: EditorView, clip: LabshelfClip, at: { from: number; to: number }): void => {
    const range: PendingRange = { ...at };
    const ranges = pending.get(view) ?? new Set<PendingRange>();
    pending.set(view, ranges);
    ranges.add(range);
    void writeClip(view, clip, range, deps)
      .catch((error: unknown) => { void deps.logger.error(MODULE, error, { action: "paste" }); })
      .finally(() => { ranges.delete(range); });
  };

  /** Writes the payload or the label-renamed text of the data at the range; false leaves the paste to CodeMirror. */
  const paste = (view: EditorView, data: Pick<ClipboardDataLike, "getData">, at: { from: number; to: number }, preventDefault: () => void): boolean => {
    const clip = readClip(data);
    if (clip) {
      preventDefault();
      run(view, clip, at);
      return true;
    }
    const text = data.getData("text/plain");
    if (text && hasLabel(text, deps.language)) {
      const renamed = renameClashingLabels(text, view.state.doc.toString(), deps.language);
      if (renamed !== text) {
        preventDefault();
        insertPasted(view, at, renamed);
        return true;
      }
    }
    return pasteExternal(view, data);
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
      if (!data || !readClip(data)) return false;
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (at === null) return false;
      return paste(view, data, { from: at, to: at }, () => event.preventDefault());
    },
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
