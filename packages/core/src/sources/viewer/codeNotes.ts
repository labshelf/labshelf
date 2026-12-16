/** Reads the notes on lines from a source's notes file, for the page and for bringing them to another version. */
// CONTRACT: documents/contracts/qmd-items.md#anchors
import type { ItemFile, ItemSegment } from "../../qmd/item/index.js";
import { restoreTextAnchor, type TextAnchorRef } from "../anchors/index.js";
import type { AnchoredNote } from "../bringNotes.js";
import type { ViewerNote } from "./protocol.js";

/** `stored` is the body as the file holds it, against which an edit is checked. */
export interface CodeNote extends AnchoredNote { stored: string }

const COPIED_FROM = "copied-from";

const itemsOf = (file: ItemFile): ItemSegment[] => file.segments.flatMap((segment) => (segment.kind === "item" ? [segment] : []));

/** The notes on lines, in file order; the others of the file are not the viewer's. */
export function listCodeNotes(file: ItemFile): CodeNote[] {
  return itemsOf(file).flatMap(({ id, anchor, body, author, created }): CodeNote[] => {
    if (anchor.kind !== "code") { return []; }
    const { kind: _kind, ...ref } = anchor;
    return [{ id, anchor: ref, body: body.replace(/(?:\r\n|\n|\r)$/, ""), stored: body, ...(author && { author }), ...(created && { created }) }];
  });
}

/** Which notes of which version the file already has a copy of, as `copied-from` writes them. */
export function listCopiedFrom(file: ItemFile): Set<string> {
  return new Set(itemsOf(file).flatMap(({ attrs }) => attrs.filter(([key]) => key === COPIED_FROM).map(([, value]) => value)));
}

/** @param readText the pinned text of a file; undefined when it has none or cannot be read */
export async function describeCodeNotes(notes: readonly CodeNote[], readText: (path: string) => Promise<string | undefined>): Promise<ViewerNote[]> {
  const texts = new Map<string, string | undefined>();
  for (const path of new Set(notes.map(({ anchor }) => anchor.path))) { texts.set(path, await readText(path)); }
  return Promise.all(notes.map(async ({ id, anchor, body, author, created }) => ({
    id, path: anchor.path, lines: { ...anchor.lines }, ...(anchor.symbol && { symbol: anchor.symbol }), body, ...(author && { author }), ...(created && { created }),
    attached: await isAttached(anchor, texts.get(anchor.path)),
  })));
}

async function isAttached(anchor: TextAnchorRef, text: string | undefined): Promise<boolean> {
  return text !== undefined && await restoreTextAnchor(anchor, text) !== undefined;
}
