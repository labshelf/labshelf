// The sections of one item editor as the Format tab's Structure edits them: a section is a top-level heading and every block up to the next heading
// of its level or higher. Moving one moves it whole past a sibling; promoting or demoting one shifts every heading inside it.
import type { Node as ProseNode } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { qmdSchema } from "../editor/index.js";

export interface SectionEntry {
  /** The heading's position, which names the section until the document changes. */
  readonly pos: number;
  readonly level: number;
  readonly text: string;
  /** Where the section ends: the next heading of its level or higher, else the end of the document. */
  readonly end: number;
  /** The section has a sibling before / after it under the same parent, so it can move that way. */
  readonly canUp: boolean;
  readonly canDown: boolean;
  /** Every heading inside can go one level up / down and stay between 1 and 6. */
  readonly canPromote: boolean;
  readonly canDemote: boolean;
}

/** The sections of `doc`, in order. */
export function sectionsOf(doc: ProseNode): SectionEntry[] {
  const heads: { pos: number; level: number; text: string }[] = [];
  doc.forEach((node, pos) => { if (node.type.name === "heading") heads.push({ pos, level: node.attrs.level as number, text: node.textContent }); });
  return heads.map((head, index) => {
    const after = heads.slice(index + 1);
    const next = after.find((other) => other.level <= head.level);
    const inside = [head, ...after.slice(0, next ? after.indexOf(next) : after.length)];
    const before = heads.slice(0, index).reverse().find((other) => other.level <= head.level);
    return {
      ...head,
      end: next?.pos ?? doc.content.size,
      canUp: before?.level === head.level,
      canDown: next?.level === head.level,
      canPromote: inside.every((entry) => entry.level > 1),
      canDemote: inside.every((entry) => entry.level < 6),
    };
  });
}

const sectionAt = (view: EditorView, pos: number): SectionEntry | undefined => sectionsOf(view.state.doc).find((entry) => entry.pos === pos);

/**
 * Moves the blocks [from, to) to `target` (outside them); @returns whether it moved. The blocks at the three seams (the moved first block, the block
 * after it, the block that closed the gap left behind) take the canonical gap, as their old gaps were about neighbours they no longer have.
 */
function moveRange(view: EditorView, from: number, to: number, target: number): boolean {
  if (target >= from && target <= to) return false;
  const { tr } = view.state;
  const content = view.state.doc.slice(from, to).content;
  tr.delete(from, to);
  const at = tr.mapping.map(target);
  tr.insert(at, content);
  const seams = new Set([at, at + content.size, tr.mapping.slice(1).map(from)]);
  tr.doc.forEach((node, pos) => {
    if (seams.has(pos) && node.attrs.gap !== null && node.attrs.gap !== undefined) tr.setNodeMarkup(pos, undefined, { ...node.attrs, gap: null });
  });
  view.dispatch(tr.scrollIntoView());
  return true;
}

/** Moves the section at `pos` past its sibling before (-1) or after (1). */
export function moveSection(view: EditorView, pos: number, dir: -1 | 1): boolean {
  const sections = sectionsOf(view.state.doc);
  const section = sections.find((entry) => entry.pos === pos);
  if (!section) return false;
  if (dir < 0) {
    if (!section.canUp) return false;
    const sibling = sections.filter((entry) => entry.pos < pos && entry.level <= section.level).at(-1)!;
    return moveRange(view, section.pos, section.end, sibling.pos);
  }
  if (!section.canDown) return false;
  const sibling = sections.find((entry) => entry.pos === section.end)!;
  return moveRange(view, section.pos, section.end, sibling.end);
}

/** Moves the section at `pos` to just before the section at `target` (a drop); never into itself. */
export function moveSectionBefore(view: EditorView, pos: number, target: number): boolean {
  const section = sectionAt(view, pos);
  return section !== undefined && pos !== target && moveRange(view, section.pos, section.end, target);
}

/** Moves the section at `pos` to the end of the document. */
export function moveSectionToEnd(view: EditorView, pos: number): boolean {
  const section = sectionAt(view, pos);
  return section !== undefined && section.end !== view.state.doc.content.size && moveRange(view, section.pos, section.end, view.state.doc.content.size);
}

/** Shifts every heading of the section at `pos` one level up (-1, promote) or down (1, demote), when all stay between 1 and 6. */
export function shiftSection(view: EditorView, pos: number, delta: -1 | 1): boolean {
  const section = sectionAt(view, pos);
  if (!section || !(delta < 0 ? section.canPromote : section.canDemote)) return false;
  const { tr } = view.state;
  view.state.doc.nodesBetween(section.pos, section.end, (node, at) => {
    if (node.type.name === "heading") tr.setNodeMarkup(at, undefined, { ...node.attrs, level: (node.attrs.level as number) + delta });
    return false;
  });
  view.dispatch(tr);
  return true;
}

/** Sets the text of the heading at `pos` to `text` (plain: its marks are dropped only when the text changed). */
export function renameHeading(view: EditorView, pos: number, text: string): void {
  const node = view.state.doc.nodeAt(pos);
  const next = text.trim();
  if (node?.type.name !== "heading" || node.textContent === next) return;
  const content = next === "" ? [] : [qmdSchema.text(next)];
  view.dispatch(view.state.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, content));
}
