/** Finds where an anchor's lines stand in an edited file when they and their neighbours were both edited. */
// CONTRACT: documents/contracts/qmd-items.md#anchors
import { createSimilarity } from "./similarity.js";
import { CONTEXT_LENGTH, type TextAnchor } from "./textAnchor.js";
import type { LineRange } from "./textLines.js";

export const RESEMBLANCE_MIN = 0.6;
const CONTEXT_MIN = 0.5;
/** How many lines with text on each side are searched for the old neighbours, since new lines may have come between. */
const CONTEXT_REACH = 15;
/** A line with more near copies than this does not tell where the anchor is. */
const PLACES_MAX = 200;

export interface ResemblingPlace { lines: LineRange; similarity: number }

const countCharacters = (text: string): number => text.replace(/\s/g, "").length;
const trimmed = (lines: readonly string[]): string[] => lines.map((line) => line.trim()).filter((line) => line !== "");

/** Whether the words of `part` stand in `whole` as words of their own: `simp` is in `simp [h]` but not in `simpa`. */
function holdsWords(whole: string, part: string): boolean {
  const isWord = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{M}\p{N}_]/u.test(char);
  for (let at = whole.indexOf(part); at >= 0; at = whole.indexOf(part, at + 1)) {
    const opens = !isWord(part[0]) || !isWord(whole[at - 1]);
    const closes = !isWord(part.at(-1)) || !isWord(whole[at + part.length]);
    if (opens && closes) { return true; }
  }
  return false;
}

/** The whole lines of the old text before and after the anchor. */
function readNeighbours({ quote: { prefix, suffix } }: TextAnchor): { above: string[]; below: string[] } {
  const isCut = (context: string): boolean => context.length >= CONTEXT_LENGTH - 1;
  return {
    above: trimmed(prefix.split("\n").slice(isCut(prefix) ? 1 : 0)),
    below: trimmed(suffix.split("\n").slice(0, isCut(suffix) ? -1 : undefined)),
  };
}

/** The share of the old neighbours, by their length, that still stand near the range, each on its side; 1 when there were none. */
function compareNeighbours({ above, below }: { above: string[]; below: string[] }, lines: readonly string[], range: LineRange): number {
  const read = (from: number, step: 1 | -1): Set<string> => {
    const near = new Set<string>();
    for (let number = from, count = 0; number >= 1 && number <= lines.length && count < CONTEXT_REACH; number += step) {
      const line = lines[number - 1]!.trim();
      if (line !== "") { near.add(line); count++; }
    }
    return near;
  };
  const nearAbove = read(range.start - 1, -1);
  const nearBelow = read(range.end + 1, 1);
  const weigh = (wanted: readonly string[]): number => wanted.reduce((sum, line) => sum + countCharacters(line), 0);
  const total = weigh(above) + weigh(below);
  return total === 0 ? 1 : (weigh(above.filter((line) => nearAbove.has(line))) + weigh(below.filter((line) => nearBelow.has(line)))) / total;
}

/**
 * The one place whose lines hold the anchored text or closely resemble it, with most of the old neighbours still near;
 * undefined when there is none or two fit equally.
 * @param least the similarity asked; above {@link RESEMBLANCE_MIN} holding the text is not enough without it
 */
export function findResemblingPlace(anchor: TextAnchor, lines: readonly string[], least: number): ResemblingPlace | undefined {
  const { exact, truncated } = anchor.quote;
  const quoted = exact.split("\n");
  const probe = quoted.reduce((longest, line) => line.trim().length > longest.trim().length ? line : longest);
  const wanted = probe.trim();
  // A line of signs alone resembles too many others.
  if (truncated || !/[\p{L}\p{N}_]{2}/u.test(wanted)) { return undefined; }
  const probeAt = quoted.indexOf(probe);
  const scoreLine = createSimilarity(wanted);
  const scoreAll = createSimilarity(exact);
  const places: LineRange[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!.trim();
    if (line === "" || (!line.includes(wanted) && scoreLine(line) < RESEMBLANCE_MIN)) { continue; }
    if (places.length === PLACES_MAX) { return undefined; }
    const start = Math.max(1, index + 1 - probeAt);
    places.push({ start, end: Math.max(start, Math.min(lines.length, index + quoted.length - probeAt)) });
  }
  const neighbours = readNeighbours(anchor);
  const isHoldEnough = quoted.length === 1 && least <= RESEMBLANCE_MIN;
  const found: (ResemblingPlace & { rank: number })[] = [];
  for (const range of places) {
    const text = lines.slice(range.start - 1, range.end).join("\n");
    const similarity = scoreAll(text);
    if (similarity < least && !(isHoldEnough && holdsWords(text, wanted))) { continue; }
    const agreement = compareNeighbours(neighbours, lines, range);
    if (agreement < CONTEXT_MIN) { continue; }
    found.push({ lines: range, similarity, rank: agreement + similarity });
  }
  const most = Math.max(...found.map(({ rank }) => rank));
  const best = found.filter(({ rank }) => rank === most);
  return best.length === 1 ? { lines: best[0]!.lines, similarity: best[0]!.similarity } : undefined;
}
