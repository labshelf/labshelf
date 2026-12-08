// LabShelf's clipboard in the rich note editor: a paste or drop of a LabShelf payload inserts the Markdown the note needs
// (a quote with its page link, a citation, a labelled equation, a note fragment with free labels, converted LaTeX), and a
// copy or cut writes the selection as the file's Markdown, the payload and HTML a word processor pastes.
import { Fragment, Slice, type Node } from "prosemirror-model";
import { Plugin, TextSelection, type EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { readClip, writeClipFlavours, type ClipboardDataLike, type LabshelfClip } from "../../clipboard/payload.js";
import { parsePaperLink } from "../../library/index.js";
import { clipToMarkdown, crossRefLabelsIn } from "../clipMarkdown.js";
import { markdownToClipboardHtml, type TexToMathml } from "../clipboardHtml.js";
import { bodyToDoc, docToBody, qmdSchema } from "../editor/index.js";

/**
 * `editable` turns on the paste and drop parts (copy always works). `otherBodies` are the bodies of the note file's other
 * items, whose labels a pasted one avoids like those of this body. `loadMathml` gives the TeX to MathML converter of the
 * HTML flavour, loaded on the first focus; until it resolves (or when it fails) math is copied as its TeX.
 */
export interface ClipboardPluginOptions { editable: boolean; otherBodies?: () => readonly string[]; loadMathml?: () => Promise<TexToMathml> }

const loadCoreMathml = (): Promise<TexToMathml> => import("../../latex/hover/index.js").then((math) => math.texToMathml);

/**
 * The paste of a word processor's HTML (Word, Google Docs) without a LabShelf payload; true when it inserted something.
 * Nothing handles it yet: the editor's own paste goes on.
 */
function pasteExternal(_view: EditorView, _data: ClipboardDataLike): boolean {
  return false;
}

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
 * before) and writes all three flavours on copy and cut. A paste without a payload goes to {@link pasteExternal}, then a
 * lone paper link, then the editor's own paste.
 */
export function clipboardPlugin(options: ClipboardPluginOptions): Plugin {
  let mathml: TexToMathml | undefined;
  let loading = false;
  const loadMathml = (): void => {
    if (loading) return;
    loading = true;
    (options.loadMathml ?? loadCoreMathml)().then((convert) => { mathml = convert; }, () => { /* math stays TeX on the clipboard */ });
  };
  return new Plugin({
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
        if (pasteExternal(view, data)) { event.preventDefault(); return true; }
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
        focus() { loadMathml(); return false; },
        copy(view, event) { return copySelection(view, event, false, mathml); },
        cut(view, event) { return copySelection(view, event, true, mathml); },
      },
    },
  });
}
