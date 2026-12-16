/**
 * Brings the notes of one version of a source to another: finds each note's lines there and says how sure that is, then makes
 * the note to write for the ones the user picked. Nothing here writes, and the old version's notes are only read.
 */
// CONTRACT: documents/contracts/qmd-items.md#anchors
import {
  createTextAnchor, resolveTextAnchor, restoreTextAnchor, type AnchorPlace, type AnchorResolution, type AnchorSearchScope, type TextAnchorRef,
} from "./anchors/index.js";
import { isShortText } from "./anchors/identicalPlaces.js";
import { splitLines } from "./anchors/textLines.js";

export interface AnchoredNote { id: string; anchor: TextAnchorRef; body: string; author?: string; created?: string }

type ReadText = (path: string) => Promise<string | undefined>;

export interface BringNotesInput {
  /** The notes of the old version that are on lines; a note on the whole source has no lines to find. */
  notes: readonly AnchoredNote[];
  /** A file's text at the old version, undefined when it has none. A failed read rejects, here and in `newFile`. */
  oldFile: ReadText;
  newFile: ReadText;
  /** Every text file of the new version; without it only a note's own file and its renamed path are searched. */
  paths?: readonly string[];
  /** New path by old path, from `findRenames`. */
  renamedPaths?: ReadonlyMap<string, string>;
}

/** `unverified`: the old version's text is not the one the note was written on, so nothing can be said about the new one. */
export type BringGroup = "exact" | "moved" | "changed" | "ambiguous" | "lost" | "unverified";

export interface BroughtNotePlan {
  noteId: string;
  group: BringGroup;
  from: AnchorPlace;
  /** The start of the text the note was written on; absent when `unverified`. */
  oldText?: string;
  /** The place found; absent when there is none or several. */
  to?: AnchorPlace;
  newText?: string;
  /** The places to choose from when `ambiguous`. */
  candidates: readonly AnchorPlace[];
  /** Whether this is certainly the same text. */
  certain: boolean;
  /** Only an exact place is ticked before the user looks. */
  preselected: boolean;
  /** What the user must know before accepting, in a sentence. */
  caution?: string;
  /** Set when files of the new version were left out of the search, so the text may be in one of them. */
  partial?: true;
}

const SHORT_MOVE = "This text is very short, so the same words here may be another passage.";
const ELSEWHERE = "The same words are only in another file, and they are too common to say that the passage went there.";
const UNSURE_MOVE = "The text around it is different or the same words were here before, so this may be another passage.";
const TOLD_APART = "The same text is in several places. This one is the most like the old one by the text around it.";
const SEARCHED: Readonly<Record<AnchorSearchScope, string | undefined>> = {
  "own-files": "Only the note's own file, and the file it was renamed to, were searched.",
  "some-files": "Only part of the files of this version were searched.",
  "all-files": undefined,
};
const UNVERIFIED = "The text under this note differs from the one it was written on.";

/** Several notes often rest on the same files, and each lost one reads many. */
function remember(read: ReadText): ReadText {
  const texts = new Map<string, Promise<string | undefined>>();
  return (path) => {
    const known = texts.get(path) ?? read(path);
    texts.set(path, known);
    return known;
  };
}

function deriveGroup(found: AnchorResolution): BringGroup {
  return found.method === "ambiguous" ? "ambiguous" : found.state;
}

async function planNote(note: AnchoredNote, input: BringNotesInput): Promise<BroughtNotePlan> {
  const from = { path: note.anchor.path, lines: note.anchor.lines };
  const oldText = await input.oldFile(from.path);
  const anchor = oldText === undefined ? undefined : await restoreTextAnchor(note.anchor, oldText);
  const common = { noteId: note.id, from, candidates: [], certain: false, preselected: false };
  if (!anchor) { return { ...common, group: "unverified", caution: UNVERIFIED }; }
  const found = await resolveTextAnchor(anchor, { files: input.newFile, oldFiles: input.oldFile, ...(input.paths && { paths: input.paths }), ...(input.renamedPaths && { renamedPaths: input.renamedPaths }) });
  const group = deriveGroup(found);
  const base = { ...common, group, oldText: anchor.quote.exact, ...(found.state !== "exact" && found.searched === "some-files" && { partial: true as const }) };
  const scope = found.state === "exact" ? undefined : SEARCHED[found.searched];
  if (found.method === "ambiguous") {
    const caution = found.candidates.length === 1 ? ELSEWHERE : scope;
    return { ...base, candidates: found.candidates, ...(caution && { caution }) };
  }
  if (found.state === "lost") { return { ...base, ...(scope && { caution: scope }) }; }
  const to = { path: found.path, lines: found.lines };
  const text = await input.newFile(to.path);
  const newText = splitLines(text ?? "").slice(to.lines.start - 1, to.lines.end).join("\n");
  const certain = found.confidence === 1;
  const caution = found.method === "context" ? TOLD_APART : found.method === "only-found" ? scope : found.method === "unique" && !certain ? (isShortText(anchor.quote.exact) ? SHORT_MOVE : UNSURE_MOVE) : undefined;
  return { ...base, to, newText, certain, preselected: group === "exact", ...(caution && { caution }) };
}

/** One plan per note, in the notes' order. */
export async function planBroughtNotes(input: BringNotesInput): Promise<BroughtNotePlan[]> {
  const shared = { ...input, oldFile: remember(input.oldFile), newFile: remember(input.newFile) };
  const plans: BroughtNotePlan[] = [];
  // One at a time: a lost note may read thousands of files.
  for (const note of input.notes) { plans.push(await planNote(note, shared)); }
  return plans;
}

/** What a notes store needs to add the copy; it gets an id of its own. */
export interface BroughtNote {
  anchor: { kind: "code" } & TextAnchorRef;
  body: string;
  author?: string;
  created?: string;
  attrs: readonly (readonly [string, string])[];
}

/**
 * The copy of `note` for the new version, with the old commit and the note's id in its `copied-from` attribute.
 * @param place the place the user accepted: the plan's `to`, or one of its `candidates`
 * @param text the new version's file at `place.path`
 * @returns undefined when the lines are not in the text or hold only white space
 */
export async function createBroughtNote(note: AnchoredNote, oldCommit: string, place: AnchorPlace, text: string): Promise<BroughtNote | undefined> {
  const anchor = await createTextAnchor(text, place.path, place.lines);
  if (!anchor) { return undefined; }
  const { quote: _quote, ...ref } = anchor;
  return {
    anchor: { kind: "code", ...ref }, body: note.body, ...(note.author && { author: note.author }), ...(note.created && { created: note.created }),
    attrs: [["copied-from", `${oldCommit} ${note.id}`]],
  };
}
