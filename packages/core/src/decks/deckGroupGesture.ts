// Multi-block gestures of an HTML deck (A8): one move or resize of the union of the selected blocks, the edits it gives each block, and the marquee with its group expansion.
import { DECK_MIN_BLOCK_PX, type DeckEdit } from "./deckEdit.js";
import type { DeckRect } from "./deckParse.js";
import { snapDeckRect, type DeckSnapInput, type DeckSnapResult, type ResizeHandle } from "./deckSnap.js";

export interface DeckGroupGesture { kind: "move" | "resize"; handle?: ResizeHandle; members: readonly { id: string; rect: DeckRect }[]; start: DeckRect; origin: { x: number; y: number } }

const round2 = (value: number): number => {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
};

/** The smallest rect holding every rect; a zero rect for none. */
export function unionRect(rects: readonly DeckRect[]): DeckRect {
  if (rects.length === 0) return { left: 0, top: 0, width: 0, height: 0 };
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  const right = Math.max(...rects.map((rect) => rect.left + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.top + rect.height));
  return { left, top, width: right - left, height: bottom - top };
}

export function groupGesture(kind: "move" | "resize", members: readonly { id: string; rect: DeckRect }[], origin: { x: number; y: number }, handle?: ResizeHandle): DeckGroupGesture {
  const gesture: DeckGroupGesture = { kind, members, start: unionRect(members.map((member) => member.rect)), origin };
  return handle ? { ...gesture, handle } : gesture;
}

/** One axis of a resize: moves the start or end edge by delta, keeping the size at least 8 px with the other edge fixed. */
function resizeAxis(start: number, size: number, delta: number, movesStart: boolean, movesEnd: boolean): [number, number] {
  if (movesStart) {
    const end = start + size;
    const next = Math.min(start + delta, end - DECK_MIN_BLOCK_PX);
    return [next, end - next];
  }
  if (movesEnd) return [start, Math.max(size + delta, DECK_MIN_BLOCK_PX)];
  return [start, size];
}

/** The union rect under the pointer, snapped like a single block (others must not hold the members). */
export function groupRect(gesture: DeckGroupGesture, pointer: { x: number; y: number }, options: { scale: number; snap: Omit<DeckSnapInput, "rect" | "moving" | "scale"> }): DeckSnapResult {
  const dx = (pointer.x - gesture.origin.x) / options.scale;
  const dy = (pointer.y - gesture.origin.y) / options.scale;
  const { start } = gesture;
  const handle = gesture.kind === "resize" ? gesture.handle : undefined;
  let rect: DeckRect;
  if (handle) {
    const [left, width] = resizeAxis(start.left, start.width, dx, handle.includes("w"), handle.includes("e"));
    const [top, height] = resizeAxis(start.top, start.height, dy, handle.includes("n"), handle.includes("s"));
    rect = { left, top, width, height };
  } else {
    rect = { ...start, left: start.left + dx, top: start.top + dy };
  }
  return snapDeckRect({ ...options.snap, rect, moving: handle ?? "move", scale: options.scale });
}

/**
 * One axis of a union resize: the union's start and the scale of its members. The scale stops where the smallest member would go under
 * the minimum size (a member already under it is not shrunk); the union then keeps its fixed edge, the end when the start edge moves.
 */
function scaledAxis(start: number, size: number, targetStart: number, targetSize: number, memberSizes: readonly number[], movesStart: boolean): [number, number] {
  if (size === 0) return [targetStart, 1];
  const asked = targetSize / size;
  const least = Math.max(0, ...memberSizes.filter((member) => member > 0).map((member) => Math.min(1, DECK_MIN_BLOCK_PX / member)));
  if (asked >= least) return [targetStart, asked];
  return [movesStart ? targetStart + targetSize - size * least : targetStart, least];
}

const sameRect = (a: DeckRect, b: DeckRect): boolean => a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;

/**
 * The members' rects, unrounded, when the gesture's union becomes `target`: one member takes the target, several are moved by a move and
 * scaled by a resize, no further than the minimum size allows (scaledAxis). The live preview and the released edits both come from it.
 */
export function groupMemberRects(gesture: DeckGroupGesture, target: DeckRect): Array<{ id: string; rect: DeckRect }> {
  const { start, members } = gesture;
  if (members.length === 1) return [{ id: members[0]!.id, rect: target }];
  if (gesture.kind === "move") return members.map(({ id, rect }) => ({ id, rect: { ...rect, left: rect.left + target.left - start.left, top: rect.top + target.top - start.top } }));
  const handle = gesture.handle ?? "se";
  const [left, sx] = scaledAxis(start.left, start.width, target.left, target.width, members.map(({ rect }) => rect.width), handle.includes("w"));
  const [top, sy] = scaledAxis(start.top, start.height, target.top, target.height, members.map(({ rect }) => rect.height), handle.includes("n"));
  return members.map(({ id, rect }) => ({ id, rect: { left: left + (rect.left - start.left) * sx, top: top + (rect.top - start.top) * sy, width: rect.width * sx, height: rect.height * sy } }));
}

/** The edits of a released gesture: a place edit for one member on a cell, else one move or resize edit per changed member. */
export function groupEdits(gesture: DeckGroupGesture, result: DeckSnapResult): DeckEdit[] {
  const { start, members } = gesture;
  const target = result.rect;
  if (sameRect(start, target)) return [];
  if (members.length === 1) {
    const block = members[0]!.id;
    if (result.cell) return [{ kind: "place", block, cell: result.cell }];
    if (gesture.kind === "move") return [{ kind: "move", block, left: round2(target.left), top: round2(target.top) }];
    return [{ kind: "resize", block, left: round2(target.left), top: round2(target.top), width: round2(target.width), height: round2(target.height) }];
  }
  const edits: DeckEdit[] = [];
  groupMemberRects(gesture, target).forEach(({ id, rect: scaled }, index) => {
    const rect = members[index]!.rect;
    const next = { left: round2(scaled.left), top: round2(scaled.top), width: round2(scaled.width), height: round2(scaled.height) };
    if (gesture.kind === "move") {
      if (next.left !== rect.left || next.top !== rect.top) edits.push({ kind: "move", block: id, left: next.left, top: next.top });
    } else if (!sameRect(rect, next)) edits.push({ kind: "resize", block: id, ...next });
  });
  return edits;
}

/** Whether two rects overlap with a positive area; touching edges do not count. */
const overlaps = (a: DeckRect, b: DeckRect): boolean =>
  Math.min(a.left + a.width, b.left + b.width) > Math.max(a.left, b.left) && Math.min(a.top + a.height, b.top + b.height) > Math.max(a.top, b.top);

/** The blocks with a rect the marquee overlaps, in input order, with every block of a hit group. */
export function marqueeBlocks(blocks: readonly { id: string; rect: DeckRect | null; group?: string }[], marquee: DeckRect): string[] {
  const hits = blocks.filter((block) => block.rect !== null && overlaps(block.rect, marquee)).map((block) => block.id);
  return expandGroups(blocks, hits);
}

/** The ids plus every block that shares a group with one of them, in blocks' order, without duplicates. */
export function expandGroups(blocks: readonly { id: string; group?: string }[], ids: readonly string[]): string[] {
  const wanted = new Set(ids);
  const groups = new Set(blocks.filter((block) => wanted.has(block.id) && block.group).map((block) => block.group));
  const result: string[] = [];
  for (const block of blocks) {
    if ((wanted.has(block.id) || (block.group && groups.has(block.group))) && !result.includes(block.id)) result.push(block.id);
  }
  return result;
}
