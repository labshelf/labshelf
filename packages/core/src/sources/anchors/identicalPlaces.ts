/** Finds every place that holds an anchor's text unchanged and decides which one, if any, is the anchor's. */
// INVARIANT: confidence 1 needs evidence that this is the same passage, never only the same characters.
// CONTRACT: documents/contracts/qmd-items.md#anchors
import type { AnchorPlace, AnchorResolution, AnchorSearchScope } from "./anchorResolution.js";
import { outlineSymbols } from "./outlineSymbols.js";
import { deriveAnchorHash, type TextAnchor } from "./textAnchor.js";
import { linesOf, splitLines, type LineRange } from "./textLines.js";

// Past this many places that start like a truncated quote, checking each one's hash costs too much.
const TRUNCATED_PLACES_MAX = 100;
const PLACES_MAX = 1000;
const CONTEXT_MIN = 0.5;
const CONTEXT_MARGIN = 0.2;
const CONTEXT_CONFIDENCE = 0.95;
const ONLY_FOUND_CONFIDENCE = 0.9;
/** Fewer characters than this, white space apart, are too common to tell one passage from another. */
const DISTINCTIVE_CHARACTERS = 20;

/** The share of the anchor's prefix and of its suffix found around a place, each from 0 to 1. */
interface Surroundings { before: number; after: number }
interface FoundPlace extends Surroundings { place: AnchorPlace }

export interface IdenticalSearch {
  /** Whether the text alone tells the passage: it is distinctive and stood once in its old file. */
  isTelling: boolean;
  add(file: { path: string; lines: readonly string[] }): Promise<void>;
  /** More places than are worth telling apart; the answer is ambiguous whatever follows. */
  isFull(): boolean;
  /** Says which of the places is the anchor's; undefined without any. */
  decide(searched: AnchorSearchScope): AnchorResolution | undefined;
}

const countCharacters = (text: string): number => text.replace(/\s/g, "").length;
export const isShortText = (text: string): boolean => countCharacters(text) < DISTINCTIVE_CHARACTERS;
const average = ({ before, after }: Surroundings): number => (before + after) / 2;

/** Collects the places file by file. @param oldText the anchor's whole file at its own version, when known */
export function createIdenticalSearch(anchor: TextAnchor, oldText?: string): IdenticalSearch {
  const places: FoundPlace[] = [];
  let checked = 0;
  // One copy left of several may be another than the one the anchor was on.
  const wasRepeated = oldText !== undefined && findIdenticalStarts(anchor, splitLines(oldText)).length > 1;
  const isTelling = !wasRepeated && isDistinctive(anchor);
  const isOwnPlace = ({ place }: FoundPlace): boolean => place.path === anchor.path && place.lines.start === anchor.lines.start;
  const decideOnly = (found: FoundPlace, searched: AnchorSearchScope): AnchorResolution => {
    if (isOwnPlace(found) && (!wasRepeated || isSurrounded(found))) { return toExact(found); }
    if (searched === "some-files") { return { state: "moved", ...found.place, confidence: ONLY_FOUND_CONFIDENCE, method: "only-found", searched }; }
    const isCertain = agreesInFull(anchor, found) || isTelling;
    return { state: "moved", ...found.place, confidence: isCertain ? 1 : 0.5 + 0.4 * average(found), method: "unique", searched };
  };
  return {
    isTelling,
    async add(file) {
      for (const start of findIdenticalStarts(anchor, file.lines)) {
        const place = { path: file.path, lines: { start: start + 1, end: start + 1 + anchor.lines.end - anchor.lines.start } };
        if (anchor.quote.truncated) {
          if (++checked > TRUNCATED_PLACES_MAX) { return; }
          if (await deriveAnchorHash(linesOf(file.lines, place.lines)) !== anchor.hash) { continue; }
        }
        places.push({ place, ...compareSurroundings(anchor, file.lines, place.lines) });
      }
    },
    isFull: () => checked > TRUNCATED_PLACES_MAX || places.length > PLACES_MAX,
    decide(searched) {
      const isUnchecked = checked > TRUNCATED_PLACES_MAX;
      if (places.length === 0 && !isUnchecked) { return undefined; }
      const ambiguous = (): AnchorResolution => ({ state: "moved", confidence: 0, method: "ambiguous", candidates: places.map(({ place }) => place), searched });
      // Common words in a file that is not the anchor's are no sign that the passage went there.
      if (searched !== "own-files" && !isTelling) { return ambiguous(); }
      if (places.length === 1 && !isUnchecked) { return decideOnly(places[0]!, searched); }
      const best = isUnchecked ? undefined : pickBest(places, places.find(isOwnPlace));
      if (best) { return isOwnPlace(best) ? toExact(best) : { state: "moved", ...best.place, confidence: CONTEXT_CONFIDENCE * average(best), method: "context", searched }; }
      return ambiguous();
    },
  };
}

const toExact = ({ place }: FoundPlace): AnchorResolution => ({ state: "exact", ...place, confidence: 1, method: "lines" });
const isSurrounded = ({ before, after }: Surroundings): boolean => before >= CONTEXT_MIN && after >= CONTEXT_MIN;

/**
 * The place whose surroundings are clearly the anchor's; undefined when none stands out.
 * @param own the place on the anchor's own lines
 */
function pickBest(places: readonly FoundPlace[], own: FoundPlace | undefined): FoundPlace | undefined {
  const best = places.reduce((most, each) => average(each) > average(most) ? each : most);
  if (average(best) < CONTEXT_MIN) { return undefined; }
  for (const each of places) {
    if (each === best) { continue; }
    if (average(best) - average(each) < CONTEXT_MARGIN) { return undefined; }
    // A copy put next to the original leaves each of them one side of the old surroundings.
    if (each.before - best.before > CONTEXT_MARGIN || each.after - best.after > CONTEXT_MARGIN) { return undefined; }
  }
  if (best === own) { return isSurrounded(best) ? best : undefined; }
  // What stands above the old lines is unchanged too, so the copy may as well have been put below them.
  return own?.before === 1 ? undefined : best;
}

/** Whether all the text around the anchor is there, and is enough to tell the passage by. */
const agreesInFull = ({ quote }: TextAnchor, { before, after }: Surroundings): boolean => before === 1 && after === 1 && !isShortText(quote.prefix + quote.suffix);

/** Whether the text alone tells the passage: two lines that are not short, or a whole declaration with its name. */
function isDistinctive(anchor: TextAnchor): boolean {
  return (anchor.lines.end > anchor.lines.start && !isShortText(anchor.quote.exact)) || isNamedDeclaration(anchor);
}

/** Whether the anchor holds a whole declaration with its name; the same heading stands in many files, so it is none. */
export function isNamedDeclaration(anchor: TextAnchor): boolean {
  return anchor.symbol !== undefined && coversDeclaration(anchor) && outlineSymbols(anchor.path, anchor.quote.exact)[0]?.kind !== "heading";
}

/** Whether the anchor holds a declaration from its first line to its last: what follows is indented no deeper than it. */
export function coversDeclaration(anchor: TextAnchor): boolean {
  const { exact, suffix } = anchor.quote;
  if (!outlineSymbols(anchor.path, exact).some((symbol) => symbol.lines.start === 1)) { return false; }
  const indentOf = (line: string): number => line.length - line.trimStart().length;
  const next = suffix.split("\n").find((line) => line.trim() !== "");
  return next === undefined || indentOf(next) <= indentOf(exact);
}

/** The 0-based lines where the quote's whole lines occur in a row (Knuth-Morris-Pratt, so repeated lines stay linear). */
function findIdenticalStarts(anchor: TextAnchor, lines: readonly string[]): number[] {
  const count = anchor.lines.end - anchor.lines.start + 1;
  const quoted = anchor.quote.exact.split("\n");
  const partial = anchor.quote.truncated ? quoted.pop()! : undefined;
  const found: number[] = [];
  const accept = (start: number): void => {
    if (start + count <= lines.length && (partial === undefined || lines[start + quoted.length]!.startsWith(partial))) { found.push(start); }
  };
  if (quoted.length === 0) { lines.forEach((_, index) => { accept(index); }); return found; }
  const fallback = [0];
  for (let i = 1, matched = 0; i < quoted.length; i++) {
    while (matched > 0 && quoted[i] !== quoted[matched]) { matched = fallback[matched - 1]!; }
    if (quoted[i] === quoted[matched]) { matched++; }
    fallback.push(matched);
  }
  for (let i = 0, matched = 0; i < lines.length; i++) {
    while (matched > 0 && (matched === quoted.length || lines[i] !== quoted[matched])) { matched = fallback[matched - 1]!; }
    if (lines[i] === quoted[matched]) { matched++; }
    if (matched === quoted.length) { accept(i - matched + 1); }
  }
  return found;
}

/** Counts outwards from the lines. An anchor without text on one side was at that end of its file. */
function compareSurroundings(anchor: TextAnchor, lines: readonly string[], range: LineRange): Surroundings {
  const { prefix, suffix } = anchor.quote;
  let before = 0;
  for (let number = range.start - 1; number >= 1 && before < prefix.length; number--) {
    const line = `${lines[number - 1]!}\n`;
    let shared = 0;
    while (shared < line.length && before + shared < prefix.length && prefix[prefix.length - 1 - before - shared] === line[line.length - 1 - shared]) { shared++; }
    before += shared;
    if (shared < line.length) { break; }
  }
  let after = 0;
  for (let number = range.end + 1; number <= lines.length && after < suffix.length; number++) {
    const line = `\n${lines[number - 1]!}`;
    let shared = 0;
    while (shared < line.length && after + shared < suffix.length && suffix[after + shared] === line[shared]) { shared++; }
    after += shared;
    if (shared < line.length) { break; }
  }
  return {
    before: prefix === "" ? Number(range.start === 1) : before / prefix.length,
    after: suffix === "" ? Number(range.end === lines.length) : after / suffix.length,
  };
}
