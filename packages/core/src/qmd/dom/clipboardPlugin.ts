// LabShelf's clipboard in the rich note editor: a paste or drop of a LabShelf payload inserts the Markdown the note needs
// (a quote with its page link, a citation, a labelled equation, a note fragment with free labels, converted LaTeX), and a
// copy or cut writes the selection as the file's Markdown, the payload and HTML a word processor pastes. A paste of Word
// or Google Docs HTML becomes Markdown with its headings nested under the caret's, and a lone DOI or arXiv id a citation.
import { Fragment, Slice, type Node } from "prosemirror-model";
import { Plugin, TextSelection, type EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { readClip, writeClipFlavours, type ClipboardDataLike, type LabshelfClip } from "../../clipboard/payload.js";
import { createOfficeCitationResolver, parsePastedIdentifier, type PastedIdentifier } from "../../clipboard/libraryMatch.js";
import { detectOfficeSource, officeHtmlToMarkdown } from "../../clipboard/office/index.js";
import { formatError } from "../../index.js";
import type { PaperChoice, PaperObjectsPort } from "../../paperObjects/index.js";
import { showToast } from "../../ui/dom/index.js";
import { parsePaperLink } from "../../library/index.js";
import { clipToMarkdown, crossRefLabelsIn } from "../clipMarkdown.js";
import { markdownToClipboardHtml, type TexToMathml } from "../clipboardHtml.js";
import { bodyToDoc, docToBody, qmdSchema } from "../editor/index.js";

/**
 * `editable` turns on the paste and drop parts (copy always works). `otherBodies` are the bodies of the note file's other
 * items, whose labels a pasted one avoids like those of this body. `loadMathml` gives the TeX to MathML converter of the
 * HTML flavour, loaded on the first focus; until it resolves (or when it fails) math is copied as its TeX.
 */
export interface ClipboardPluginOptions {
  editable: boolean; otherBodies?: () => readonly string[]; loadMathml?: () => Promise<TexToMathml>;
  /** Library papers, read on focus, which a citation field of pasted Word or Google Docs HTML is resolved against by title. */
  papers?: Pick<PaperObjectsPort, "papers">;
  /** Finds or imports the paper of a pasted DOI or arXiv id; without it such a paste is text. */
  library?: NoteLibraryPort;
}

/** The library as a note's paste of an identifier reaches it: the paper it names, found or added. */
export interface NoteLibraryPort {
  /** The library paper with the identifier's DOI or arXiv id, if any. */
  findByIdentifier(input: string): Promise<{ citeKey: string } | undefined>;
  /** Adds the paper the identifier names to the library; rejects when it cannot. */
  importByIdentifier(input: string): Promise<{ citeKey: string }>;
}

/** How long papers read on focus serve a citation field before the next focus reads them again. */
const PAPERS_TTL_MS = 30_000;

const loadCoreMathml = (): Promise<TexToMathml> => import("../../latex/hover/index.js").then((math) => math.texToMathml);

/** The top-level blocks with the canonical gap (one blank line, none first), so pasted blocks sit apart from their neighbours. */
function withCanonicalGaps(content: Fragment): Fragment {
  const blocks: Node[] = [];
  content.forEach((block) => blocks.push("gap" in block.attrs ? block.type.create({ ...block.attrs, gap: null }, block.content, block.marks) : block));
  return Fragment.from(blocks);
}

/** One paragraph per line, for text the note must not read as Markdown. */
function plainTextFragment(text: string): Fragment {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  return Fragment.from(lines.map((line) => qmdSchema.nodes.paragraph!.create(null, line === "" ? undefined : qmdSchema.text(line))));
}

/** Inserts `blocks` at the selection (moved to `at` first when given): inline when it is one paragraph and the caret is in text, as blocks otherwise. */
function insertBlocks(view: EditorView, blocks: Fragment, at: number | undefined): void {
  const tr = view.state.tr;
  if (at !== undefined) tr.setSelection(TextSelection.near(tr.doc.resolve(at)));
  const { $from } = tr.selection;
  const single = blocks.childCount === 1 && blocks.firstChild!.type === qmdSchema.nodes.paragraph;
  if (single && $from.parent.inlineContent) {
    tr.replaceSelection(new Slice(blocks.firstChild!.content, 0, 0));
  } else {
    tr.deleteSelection();
    const { $from: $at } = tr.selection;
    const fragment = withCanonicalGaps(blocks);
    // An empty paragraph at the caret gives way to the blocks instead of staying above or below them.
    if ($at.parent.type === qmdSchema.nodes.paragraph && $at.parent.content.size === 0 && $at.depth > 0) tr.replaceWith($at.before(), $at.after(), fragment);
    else tr.replaceSelection(new Slice(fragment, 0, 0));
  }
  view.dispatch(tr.scrollIntoView().setMeta("uiEvent", "paste"));
}

/** The text a payload inserts: Typst stays as its text; the rest is Markdown read as the note reads it. */
function clipFragment(view: EditorView, clip: LabshelfClip, otherBodies: ClipboardPluginOptions["otherBodies"]): Fragment {
  if (clip.items.every((item) => item.kind === "source" && item.format === "typst")) {
    return plainTextFragment(clip.items.map((item) => (item.kind === "source" ? item.text : "")).join("\n\n"));
  }
  const taken = crossRefLabelsIn([docToBody(view.state.doc), ...(otherBodies?.() ?? [])]);
  return bodyToDoc(clipToMarkdown(clip, taken)).content;
}

/** A lone `labshelf:` link pasted as text becomes a link reading "key, p. N" (or the key) at the caret. */
function pastePaperLink(view: EditorView, text: string): boolean {
  const link = parsePaperLink(text);
  if (!link || !view.state.selection.$from.parent.inlineContent) return false;
  const label = link.page === undefined ? link.citeKey : `${link.citeKey}, p. ${link.page}`;
  const node = qmdSchema.text(label, [qmdSchema.marks.link!.create({ href: text.trim() })]);
  view.dispatch(view.state.tr.replaceSelectionWith(node, false).scrollIntoView().setMeta("uiEvent", "paste"));
  return true;
}

/** The level of the last heading before the caret in this item; 0 without one. */
function headingLevelBefore(view: EditorView): number {
  let level = 0;
  view.state.doc.nodesBetween(0, view.state.selection.from, (node) => {
    if (node.type === qmdSchema.nodes.heading) level = Number(node.attrs.level) || 0;
    return node.isBlock && !node.isTextblock;
  });
  return level;
}

/** Word or Google Docs HTML as note Markdown, headings nested under the caret's, citation fields of library papers cited; true when it inserted. */
function pasteOffice(view: EditorView, data: ClipboardDataLike, papers: readonly PaperChoice[], otherBodies: ClipboardPluginOptions["otherBodies"]): boolean {
  const html = data.getData("text/html");
  if (!html || detectOfficeSource(html) === "other") return false;
  const markdown = officeHtmlToMarkdown(html, { baseLevel: headingLevelBefore(view), resolveCitation: createOfficeCitationResolver(papers) });
  insertBlocks(view, clipFragment(view, { v: 1, items: [{ kind: "markdown", markdown }] }, otherBodies), undefined);
  return true;
}

/** A range waiting for an async paste, moved by the transactions applied meanwhile. */
interface PendingRange { from: number; to: number }

/** A lone DOI or arXiv id as `[@key]` of its library paper, added first when the library lacks it; on failure the text as pasted. */
async function pasteIdentifier(view: EditorView, identifier: PastedIdentifier, range: PendingRange, library: NoteLibraryPort): Promise<void> {
  const write = (blocks: Fragment): void => {
    if (view.isDestroyed) return;
    if (range.to > range.from) view.dispatch(view.state.tr.delete(range.from, range.to));
    insertBlocks(view, blocks, range.from);
  };
  let paper = await library.findByIdentifier(identifier.input).catch(() => undefined);
  if (!paper) {
    const done = showToast(`Adding ${identifier.input} to the library…`);
    try {
      paper = await library.importByIdentifier(identifier.input);
    } catch (error) {
      write(plainTextFragment(identifier.input));
      showToast(`Could not add ${identifier.input}: ${formatError(error)}`, "error");
      return;
    } finally {
      done();
    }
  }
  write(bodyToDoc(`[@${paper.citeKey}]`).content);
  showToast(`Cited ${paper.citeKey}`, "ok");
}

/**
 * The selection as the file holds it: the text of a range inside one textblock as a paragraph, otherwise the selected
 * blocks (open lists and tables included) with no blank line first and no line ending last.
 */
function selectionMarkdown(state: EditorState): string {
  const { $from, $to, from, to } = state.selection;
  const { eol } = state.doc.attrs as { eol: string };
  const wrap = (blocks: Fragment): string => docToBody(qmdSchema.nodes.doc!.create({ eol, trailing: "", unterminated: true }, withCanonicalGaps(blocks)));
  if ($from.sameParent($to) && $from.parent.isTextblock) {
    return wrap(Fragment.from(qmdSchema.nodes.paragraph!.create(null, $from.parent.content.cut($from.parentOffset, $to.parentOffset))));
  }
  try {
    return wrap(state.selection.content().content);
  } catch {
    // A slice the schema cannot hold whole (a few cells of a table) is copied as its text.
    return state.doc.textBetween(from, to, eol + eol, " ");
  }
}

/** Puts the selection on the clipboard as Markdown text, the payload and word-processor HTML; for a cut, then deletes it. */
function copySelection(view: EditorView, event: ClipboardEvent, cut: boolean, mathml: TexToMathml | undefined): boolean {
  const data = event.clipboardData;
  if (!data || view.state.selection.empty) return false;
  const markdown = selectionMarkdown(view.state);
  const safeMathml: TexToMathml | undefined = mathml && ((tex, display) => { try { return mathml(tex, display); } catch { return undefined; } });
  writeClipFlavours(data, { clip: { v: 1, items: [{ kind: "markdown", markdown }] }, html: markdownToClipboardHtml(markdown, safeMathml ? { mathml: safeMathml } : {}), plain: markdown });
  event.preventDefault();
  if (cut && view.editable) view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta("uiEvent", "cut"));
  return true;
}

/**
 * Reads LabShelf payloads on paste and drop of an editable view (image files are left to imageFilesPlugin, registered
 * before) and writes all three flavours on copy and cut. A paste without a payload goes to Word or Google Docs HTML, then
 * a lone DOI or arXiv id (with `library`), then a lone paper link, then the editor's own paste.
 */
export function clipboardPlugin(options: ClipboardPluginOptions): Plugin {
  let mathml: TexToMathml | undefined;
  let loading = false;
  const loadMathml = (): void => {
    if (loading) return;
    loading = true;
    (options.loadMathml ?? loadCoreMathml)().then((convert) => { mathml = convert; }, () => { /* math stays TeX on the clipboard */ });
  };
  // A citation field is converted while the paste event lasts, so the papers are read ahead, on focus.
  const papers = { list: [] as readonly PaperChoice[], at: 0, loading: false };
  const loadPapers = (): void => {
    if (!options.papers || papers.loading || Date.now() - papers.at < PAPERS_TTL_MS) return;
    papers.loading = true;
    options.papers.papers("").then((list) => { papers.list = list; papers.at = Date.now(); }, () => undefined).finally(() => { papers.loading = false; });
  };
  const pending = new Set<PendingRange>();
  return new Plugin({
    // Text typed while a pasted identifier is looked up stays before the citation, which goes where the selection was.
    state: {
      init: () => null,
      apply(tr) {
        if (tr.docChanged) {
          for (const range of pending) {
            range.from = tr.mapping.map(range.from, 1);
            range.to = Math.max(range.from, tr.mapping.map(range.to, -1));
          }
        }
        return null;
      },
    },
    props: {
      handlePaste(view, event) {
        const data = event.clipboardData;
        if (!options.editable || !data) return false;
        const clip = readClip(data);
        if (clip) {
          event.preventDefault();
          insertBlocks(view, clipFragment(view, clip, options.otherBodies), undefined);
          return true;
        }
        if (pasteOffice(view, data, papers.list, options.otherBodies)) { event.preventDefault(); return true; }
        const identifier = options.library && view.state.selection.$from.parent.inlineContent ? parsePastedIdentifier(data.getData("text/plain")) : undefined;
        if (identifier && options.library) {
          event.preventDefault();
          const range: PendingRange = { from: view.state.selection.from, to: view.state.selection.to };
          pending.add(range);
          void pasteIdentifier(view, identifier, range, options.library).finally(() => pending.delete(range));
          return true;
        }
        if (pastePaperLink(view, data.getData("text/plain"))) { event.preventDefault(); return true; }
        return false;
      },
      handleDrop(view, event) {
        const data = event.dataTransfer;
        // A drag inside the editor moves its own content.
        if (!options.editable || !data || view.dragging) return false;
        const clip = readClip(data);
        if (!clip) return false;
        event.preventDefault();
        insertBlocks(view, clipFragment(view, clip, options.otherBodies), view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
      handleDOMEvents: {
        focus() { loadMathml(); loadPapers(); return false; },
        copy(view, event) { return copySelection(view, event, false, mathml); },
        cut(view, event) { return copySelection(view, event, true, mathml); },
      },
    },
  });
}
