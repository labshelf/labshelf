// Lists the items and loose texts of a shared .qmd doc in order, sets a loose text, and tells when that list changes.
// CONTRACT: documents/contracts/collaboration.md#docs
import * as Y from "yjs";
import { parseItemFile, type ItemSegment } from "./item/index.js";
import { readQmdDoc } from "./sharedQmdDoc.js";

/** One item of the doc: `key` is its doc key (the id, or `id~n` for a repeated id), `fence` its exact fence line. */
export interface QmdDocItem { key: string; id: string; fence: string; fragment: Y.XmlFragment }

/** The item a fence line opens (id, author, created), or undefined when the line opens no item. */
export function parseQmdFence(fence: string): ItemSegment | undefined {
  const line = /[\r\n]$/.test(fence) ? fence : `${fence}\n`;
  const segment = parseItemFile(`${line}:::\n`).segments[0];
  return segment?.kind === "item" ? segment : undefined;
}

/** One segment of the doc in order: an item, or a loose text (`key` is `loose-<n>`, `text` its exact bytes). */
export type QmdDocSegment = ({ kind: "item" } & QmdDocItem) | { kind: "loose"; key: string; text: string };

/** The segments in doc order: the first copy of each key, without keys missing a fence line, or an item's fragment. */
export function listQmdSegments(doc: Y.Doc): QmdDocSegment[] {
  const map = readQmdDoc(doc);
  const order = map.get("order");
  const attrs = map.get("attrs");
  const bodies = map.get("bodies");
  if (!(order instanceof Y.Array) || !(attrs instanceof Y.Map) || !(bodies instanceof Y.Map)) { return []; }
  const seen = new Set<string>();
  const segments: QmdDocSegment[] = [];
  for (const key of order.toArray() as string[]) {
    if (seen.has(key)) { continue; }
    seen.add(key);
    const fence: unknown = attrs.get(key);
    const fragment: unknown = bodies.get(key);
    if (typeof fence !== "string") { continue; }
    // A loose text is held as attrs text with no fragment.
    if (fragment === undefined) { segments.push({ kind: "loose", key, text: fence }); continue; }
    if (!(fragment instanceof Y.XmlFragment)) { continue; }
    const segment = parseQmdFence(fence);
    if (!segment) { continue; }
    segments.push({ kind: "item", key, id: segment.id, fence, fragment });
  }
  return segments;
}

/** The items in doc order: the first copy of each key, without loose segments or keys missing a fence line or a fragment. */
export function listQmdItems(doc: Y.Doc): QmdDocItem[] {
  return listQmdSegments(doc).flatMap((segment) => (segment.kind === "item" ? [{ key: segment.key, id: segment.id, fence: segment.fence, fragment: segment.fragment }] : []));
}

/** Sets the exact text of the doc's loose segment `key`; a key that is not a loose segment is left alone. */
export function setQmdLooseText(doc: Y.Doc, key: string, text: string): void {
  const map = readQmdDoc(doc);
  const attrs = map.get("attrs");
  const bodies = map.get("bodies");
  if (!(attrs instanceof Y.Map) || typeof attrs.get(key) !== "string" || attrs.get(key) === text) { return; }
  if (bodies instanceof Y.Map && bodies.has(key)) { return; }
  attrs.set(key, text);
}

/** Calls `listener` after a transaction that adds, removes, moves or re-fences an item or swaps its fragment; edits inside a fragment do not count. Returns the unsubscribe. */
export function observeQmdItems(doc: Y.Doc, listener: () => void): () => void {
  const map = readQmdDoc(doc);
  const changesItems = (event: Y.YEvent<Y.AbstractType<unknown>>): boolean => {
    const { target } = event;
    return target === map || target === map.get("order") || target === map.get("attrs") || target === map.get("bodies");
  };
  const observer = (events: Y.YEvent<Y.AbstractType<unknown>>[]): void => { if (events.some(changesItems)) { listener(); } };
  map.observeDeep(observer);
  return () => { map.unobserveDeep(observer); };
}
