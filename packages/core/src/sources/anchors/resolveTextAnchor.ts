/** Finds the lines of a text anchor again in another version of the source, and says how certain that is. */
// INVARIANT: only an unchanged file, or identical text with evidence that it is the same passage, has confidence 1.
// CONTRACT: documents/contracts/qmd-items.md#anchors
import type { AnchorResolution, AnchorSearchScope } from "./anchorResolution.js";
import { alignDeclarationStart } from "./declarationStart.js";
import { findEditedRename } from "./editedRename.js";
import { coversDeclaration, createIdenticalSearch, isNamedDeclaration } from "./identicalPlaces.js";
import type { OutlineSymbol } from "./outlineSymbol.js";
import { outlineSymbols } from "./outlineSymbols.js";
import { findResemblingPlace, RESEMBLANCE_MIN } from "./resemblingPlace.js";
import { createSimilarity } from "./similarity.js";
import { CONTEXT_LENGTH, deriveAnchorHash, type TextAnchor } from "./textAnchor.js";
import { isSameText, linesOf, splitLines, type LineRange } from "./textLines.js";

export interface AnchorTarget {
  /** The text of a file of the version searched; undefined when it has no such file. A failed read rejects. */
  files: (path: string) => Promise<string | undefined>;
  /** The same for the anchor's own version. With it an unchanged file is told at once, and a copy that was already there is never certain. */
  oldFiles?: (path: string) => Promise<string | undefined>;
  /** New path by old path, for the files renamed since the anchor's version; ignored for a path that is still there. */
  renamedPaths?: ReadonlyMap<string, string>;
  /** Every text file of the version searched. Without it only the anchor's own file and its renamed path are read. */
  paths?: readonly string[];
}

interface TargetFile { path: string; lines: readonly string[]; text: string }

export async function resolveTextAnchor(anchor: TextAnchor, target: AnchorTarget): Promise<AnchorResolution> {
  if (!anchor.quote.truncated && await deriveAnchorHash([anchor.quote.exact]) !== anchor.hash) {
    throw new Error(`Text anchor: the quote is not the text of the anchor in "${anchor.path}"`);
  }
  const { path: ownPath, lines: ownLines } = anchor;
  const oldText = await target.oldFiles?.(ownPath);
  const ownText = await target.files(ownPath);
  const renamed = ownText === undefined ? await findRenamed(ownPath, oldText, target) : undefined;
  const path = renamed ?? ownPath;
  const text = renamed === undefined ? ownText : await target.files(renamed);
  const file: TargetFile | undefined = text === undefined ? undefined : { path, lines: splitLines(text), text };
  if (file && isUnchanged(anchor, file.text, oldText)) {
    return renamed === undefined
      ? { state: "exact", path, lines: { ...ownLines }, confidence: 1, method: "lines" }
      : { state: "moved", path, lines: { ...ownLines }, confidence: 1, method: "same-file", searched: "own-files" };
  }
  const identical = createIdenticalSearch(anchor, oldText);
  if (file) { await identical.add(file); }
  const found = identical.decide("own-files");
  if (found) { return found; }
  const { place: changed, isClose } = file ? findChanged(anchor, file) : {};
  // While its declaration or an edit of it stands there, the same words in another file are a coincidence, not a move. Only
  // a whole declaration whose name is gone may have left, with a sibling much like it in its place.
  if (changed && (changed.method === "symbol" || !identical.isTelling || (isClose && !isNamedDeclaration(anchor)))) { return changed; }
  const elsewhere = target.paths && await searchOtherFiles(anchor, target, target.paths.filter((other) => other !== ownPath && other !== path), oldText);
  if (elsewhere?.found) { return elsewhere.found; }
  const searched = elsewhere?.searched ?? "own-files";
  return changed ? { ...changed, searched } : { state: "lost", method: file ? "no-match" : "no-file", searched };
}

/** The file's new path: the one it has unchanged, or one that holds most of it under the same file name. */
async function findRenamed(path: string, oldText: string | undefined, { files, oldFiles, renamedPaths, paths }: AnchorTarget): Promise<string | undefined> {
  return renamedPaths?.get(path) ?? (oldText !== undefined && oldFiles && paths ? findEditedRename(path, oldText, paths, files, oldFiles) : undefined);
}

/** Whether the file is the one the anchor was made on, which the anchor itself tells when its surroundings reach both ends. */
function isUnchanged({ quote }: TextAnchor, text: string, oldText: string | undefined): boolean {
  if (oldText !== undefined) { return isSameText(oldText, text); }
  // A cut context may be one short of its length, to keep a surrogate pair whole.
  const reachesEnds = Math.max(quote.prefix.length, quote.suffix.length) < CONTEXT_LENGTH - 1;
  return reachesEnds && !quote.truncated && isSameText(quote.prefix + quote.exact + quote.suffix, text);
}

// ---- The other files

/** The search of `paths` stops after this many files, or after the file that brings the text read past this many UTF-16 units. */
const SEARCH_FILES_MAX = 2000;
const SEARCH_CHARACTERS_MAX = 50_000_000;
/** The text was in that file before too, so the anchor's own may have been deleted. */
const WAS_THERE_CONFIDENCE = 0.6;

const extensionOf = (path: string): string => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";

async function hadText(anchor: TextAnchor, oldText: string | undefined): Promise<boolean> {
  if (oldText === undefined) { return false; }
  const search = createIdenticalSearch(anchor);
  await search.add({ path: "", lines: splitLines(oldText) });
  return search.decide("own-files") !== undefined;
}

/** Looks in the listed files for the same text, then for the declaration of the same full name. */
async function searchOtherFiles(
  anchor: TextAnchor, { files: read, oldFiles }: AnchorTarget, paths: readonly string[], oldText: string | undefined,
): Promise<{ searched: AnchorSearchScope; found?: AnchorResolution }> {
  const extension = extensionOf(anchor.path);
  const listed = [...new Set(paths)];
  const ordered = [...listed.filter((path) => extensionOf(path) === extension), ...listed.filter((path) => extensionOf(path) !== extension)];
  const identical = createIdenticalSearch(anchor, oldText);
  // Most files hold neither of these, and then need no further reading.
  const probe = anchor.quote.exact.split("\n").reduce((longest, line) => line.length > longest.length ? line : longest);
  const word = anchor.symbol?.match(/[\p{L}\p{N}_]+/gu)?.at(-1) ?? "";
  const score = createSimilarity(anchor.quote.exact);
  const declared: (Found & { path: string })[] = [];
  let searched: AnchorSearchScope = "all-files";
  let filesRead = 0;
  let characters = 0;
  for (const path of ordered) {
    if (filesRead >= SEARCH_FILES_MAX || characters >= SEARCH_CHARACTERS_MAX || identical.isFull()) { searched = "some-files"; break; }
    const text = await read(path);
    filesRead++;
    if (text === undefined) { searched = "some-files"; continue; }
    characters += text.length;
    const hasText = text.includes(probe);
    const hasName = anchor.symbol !== undefined && text.includes(word);
    if (!hasText && !hasName) { continue; }
    const lines = splitLines(text);
    if (hasText) { await identical.add({ path, lines }); }
    if (!hasName) { continue; }
    const measure = createMeasure(lines, score);
    // Only Lean names are global; elsewhere the same name (`main`, "Introduction") needs a similar text as well.
    const least = extension === "lean" && extensionOf(path) === "lean" ? 0 : RESEMBLANCE_MIN;
    const symbols = outlineSymbols(path, text).filter((symbol) => symbol.name === anchor.symbol);
    declared.push(...findInSymbols(anchor, lines, symbols, undefined, measure).filter((each) => each.similarity >= least).map((each) => ({ ...each, path })));
  }
  const moved = identical.decide(searched);
  if (moved) {
    const wasThere = moved.method === "unique" && moved.confidence === 1 && await hadText(anchor, await oldFiles?.(moved.path));
    return { searched, found: wasThere ? { ...moved, confidence: WAS_THERE_CONFIDENCE } : moved };
  }
  const most = declared.reduce((value, each) => Math.max(value, each.similarity), 0);
  const best = declared.filter((each) => each.similarity === most);
  if (best.length === 0) { return { searched }; }
  if (best.length > 1) { return { searched, found: { state: "changed", confidence: 0, method: "ambiguous", candidates: best.map(({ path, lines }) => ({ path, lines })), searched } }; }
  return { searched, found: { state: "changed", path: best[0]!.path, lines: best[0]!.lines, confidence: deriveSymbolConfidence(most), method: "symbol", searched } };
}

// ---- Other text in its place

const BETWEEN_MIN = 0.4;
// With the anchor's neighbours now side by side its text was deleted, so only a near copy elsewhere counts.
const WINDOW_MIN_AFTER_DELETION = 0.85;

interface Found { lines: LineRange; similarity: number }
type Measure = (range: LineRange) => Found;
type ChangedPlace = Extract<AnchorResolution, { state: "changed"; method: "symbol" | "similar" }>;

const createMeasure = (lines: readonly string[], score: (text: string) => number): Measure =>
  (range) => ({ lines: range, similarity: score(linesOf(lines, range).join("\n")) });
const deriveSymbolConfidence = (similarity: number): number => 0.5 + 0.45 * similarity;

/** `isClose`: the place closely resembles the anchored text and has its neighbours around it. */
function findChanged(anchor: TextAnchor, { path, lines, text }: TargetFile): { place?: ChangedPlace; isClose?: boolean } {
  const measure = createMeasure(lines, createSimilarity(anchor.quote.exact));
  const between = findBetweenContext(anchor, lines, measure);
  const declared = anchor.symbol === undefined ? [] : findInSymbols(anchor, lines, outlineSymbols(path, text).filter((symbol) => symbol.name === anchor.symbol), between, measure);
  // Equal names that fit equally well give no answer.
  if (declared.length === 1) {
    return { place: { state: "changed", path, lines: declared[0]!.lines, confidence: deriveSymbolConfidence(declared[0]!.similarity), method: "symbol", searched: "own-files" } };
  }
  const similar = findSimilar(anchor, lines, between, measure);
  if (!similar) { return {}; }
  return { place: { state: "changed", path, lines: similar.lines, confidence: 0.4 + 0.45 * similar.similarity, method: "similar", searched: "own-files" }, isClose: similar.isClose };
}

function findSimilar(anchor: TextAnchor, lines: readonly string[], between: Found | "deleted" | undefined, measure: Measure): Found & { isClose: boolean } | undefined {
  const resembling = findResemblingPlace(anchor, lines, between === "deleted" ? WINDOW_MIN_AFTER_DELETION : RESEMBLANCE_MIN);
  if (between && between !== "deleted" && between.similarity >= BETWEEN_MIN && between.similarity >= (resembling?.similarity ?? 0)) {
    return { ...between, isClose: between.similarity >= RESEMBLANCE_MIN };
  }
  // Both its place and its name are gone, so what resembles it is another declaration.
  if (between === "deleted" && anchor.symbol !== undefined) { return undefined; }
  if (resembling) { return { ...resembling, isClose: true }; }
  const window = findWindow(anchor, lines, { start: 1, end: lines.length }, measure);
  return window && window.similarity >= (between === "deleted" ? WINDOW_MIN_AFTER_DELETION : RESEMBLANCE_MIN) ? { ...window, isClose: false } : undefined;
}

/** The lines inside each declaration of the anchor's name most like the quote, for the declarations that fit it best. */
function findInSymbols(
  anchor: TextAnchor, lines: readonly string[], symbols: readonly OutlineSymbol[], between: Found | "deleted" | undefined, measure: Measure,
): Found[] {
  if (symbols.length === 0) { return []; }
  const length = anchor.lines.end - anchor.lines.start;
  const isWhole = coversDeclaration(anchor);
  const found = symbols.map((symbol) => {
    const range = alignDeclarationStart(anchor, lines, symbol.lines);
    if (isWhole) { return measure(range); }
    const { start, end } = range;
    const options = [measure(range), measure({ start, end: Math.min(end, start + length) })];
    if (between && between !== "deleted" && between.lines.start >= start && between.lines.end <= end) { options.push(between); }
    const window = findWindow(anchor, lines, symbol.lines, measure);
    if (window) { options.push(window); }
    return options.reduce((best, option) => option.similarity > best.similarity ? option : best);
  });
  const most = found.reduce((value, each) => Math.max(value, each.similarity), 0);
  return found.filter((each) => each.similarity === most);
}

const CONTEXT_LINES = 3;
const CONTEXT_PLACES_MAX = 50;

/** The text now between the lines that stood before and after the anchor; "deleted" when nothing is. */
function findBetweenContext(anchor: TextAnchor, lines: readonly string[], measure: Measure): Found | "deleted" | undefined {
  const { prefix, suffix } = anchor.quote;
  const isText = (line: string): boolean => line.trim() !== "";
  // The outermost line of a full context may be cut, so it only counts when it is the only one.
  const isCut = (context: string, count: number): boolean => count > 1 && context.length >= CONTEXT_LENGTH - 1;
  const above = prefix.split("\n").filter(isText);
  const below = suffix.split("\n").filter(isText);
  const before = above.slice(isCut(prefix, above.length) ? 1 : 0).slice(-CONTEXT_LINES);
  const after = below.slice(0, isCut(suffix, below.length) ? -1 : undefined).slice(0, CONTEXT_LINES);
  const numbered = lines.flatMap((line, index) => isText(line) ? [{ line, number: index + 1 }] : []);
  const matchesAt = (at: number, wanted: readonly string[]): boolean => wanted.every((line, offset) => numbered[at + offset]?.line === line);
  const tops: number[] = [];
  const bottoms: number[] = [];
  if (before.length === 0) { tops.push(0); }
  if (after.length === 0) { bottoms.push(numbered.length); }
  for (let at = 0; at < numbered.length; at++) {
    if (before.length > 0 && matchesAt(at, before)) { tops.push(at + before.length); }
    if (after.length > 0 && matchesAt(at, after)) { bottoms.push(at); }
  }
  if (tops.length > CONTEXT_PLACES_MAX || bottoms.length > CONTEXT_PLACES_MAX) { return undefined; }
  let best: Found | undefined;
  let deleted = false;
  for (const top of tops) {
    const bottom = bottoms.find((at) => at >= top);
    if (bottom === undefined) { continue; }
    if (bottom === top) { deleted = true; continue; }
    const found = measure(alignDeclarationStart(anchor, lines, { start: numbered[top]!.number, end: numbered[bottom - 1]!.number }));
    if (!best || found.similarity > best.similarity) { best = found; }
  }
  return best && best.similarity >= BETWEEN_MIN ? best : deleted ? "deleted" : best;
}

const REPEATS_MAX = 4;

/** The stretch of the anchor's length that holds the most of its lines in their order. */
function findWindow(anchor: TextAnchor, lines: readonly string[], within: LineRange, measure: Measure): Found | undefined {
  const positions = new Map<string, number[]>();
  anchor.quote.exact.split("\n").forEach((line, index) => {
    const key = line.trim();
    if (key !== "") { positions.set(key, [...(positions.get(key) ?? []).slice(0, REPEATS_MAX), index]); }
  });
  const votes = new Map<number, number>();
  for (let number = within.start; number <= within.end; number++) {
    const matched = positions.get(lines[number - 1]!.trim());
    // A line the quote repeats often says nothing about where it starts.
    if (!matched || matched.length > REPEATS_MAX) { continue; }
    for (const index of matched) { votes.set(number - index, (votes.get(number - index) ?? 0) + 1); }
  }
  let most = 0;
  let starts: number[] = [];
  for (const [start, count] of votes) {
    if (count > most) { most = count; starts = [start]; } else if (count === most) { starts.push(start); }
  }
  if (starts.length !== 1) { return undefined; }
  const start = Math.max(within.start, starts[0]!);
  return measure({ start, end: Math.max(start, Math.min(within.end, starts[0]! + anchor.lines.end - anchor.lines.start)) });
}
