/** Plans and applies bringing the notes of another version of a repo to the one in view. The other version is only read. */
// CONTRACT: documents/contracts/qmd-items.md#anchors
import { findRenames } from "../anchors/index.js";
import { splitLines } from "../anchors/textLines.js";
import { createBroughtNote, planBroughtNotes, type AnchoredNote, type BroughtNote } from "../bringNotes.js";
import { describeSourceError } from "../errorCode.js";
import { listCodeNotes, listCopiedFrom } from "./codeNotes.js";
import type { ViewerItemPort, ViewerListing } from "./port.js";
import type { BringCandidate, ViewerFile, ViewerPlace } from "./protocol.js";

/** A place the user may choose, with the text it held when the plan was made. */
interface OfferedPlace extends ViewerPlace { text: string }

export interface BringPlan {
  fromId: string;
  /** The commit the notes are copied from. */
  commit: string;
  notes: ReadonlyMap<string, AnchoredNote>;
  offered: ReadonlyMap<string, readonly OfferedPlace[]>;
  candidates: BringCandidate[];
  searchedAll: boolean;
}

/** Hashing more files than this costs more than a missed rename, which the search by text still finds. */
const MAX_HASHED = 2000;
// Listed files are not told apart by content; one of these would make every search look incomplete.
const BINARY_NAME = /\.(?:png|jpe?g|gif|webp|bmp|ico|tiff?|pdf|zip|gz|bz2|xz|7z|tar|jar|woff2?|ttf|otf|eot|mp[34]|mov|avi|wav|ogg|exe|dll|so|dylib|a|o|class|pyc|olean|wasm|npy|npz|parquet|h5|sqlite|db)$/i;

type Ready = Extract<ViewerListing, { status: "ready" }>;

async function readListing(port: ViewerItemPort, signal: AbortSignal): Promise<Ready> {
  const listing = await port.listFiles(signal);
  if (listing.status === "failed") { throw new Error(describeSourceError(listing.code, listing.error)); }
  return listing;
}

/** Reads a listed file's text once; `skipped` hears of a text file that is too large to search. */
function createTextReader(port: ViewerItemPort, listing: Ready, signal: AbortSignal, skipped: () => void = () => undefined): (path: string) => Promise<string | undefined> {
  const known = new Set(listing.files.map(({ path }) => path));
  const texts = new Map<string, Promise<string | undefined>>();
  const read = async (path: string): Promise<string | undefined> => {
    signal.throwIfAborted();
    if (!listing.truncated && !known.has(path)) { return undefined; }
    const content = await port.readFile(path, signal);
    if (content.status === "failed") { throw new Error(describeSourceError(content.code, content.error)); }
    if (content.status === "too-large") { skipped(); }
    return content.status === "text" ? content.text : undefined;
  };
  return (path) => {
    const text = texts.get(path) ?? read(path);
    texts.set(path, text);
    return text;
  };
}

/** The renames of the files the notes are on, from the content of the files that have the same size as one of them. */
async function findNotedRenames(port: ViewerItemPort, old: ViewerItemPort, files: { new: Ready; old: Ready }, noted: ReadonlySet<string>, signal: AbortSignal): Promise<ReadonlyMap<string, string>> {
  // A listing cut short cannot say that a file is gone.
  if (files.new.truncated || files.old.truncated) { return new Map(); }
  const current = new Set(files.new.files.map(({ path }) => path));
  const sizes = new Set(files.old.files.filter(({ path }) => noted.has(path) && !current.has(path)).map(({ bytes }) => bytes));
  const sameSize = (list: readonly ViewerFile[]): string[] => list.filter(({ bytes }) => sizes.has(bytes)).map(({ path }) => path);
  const [before, after] = [sameSize(files.old.files), sameSize(files.new.files)];
  if (before.length === 0 || after.length === 0 || before.length + after.length > MAX_HASHED) { return new Map(); }
  return findRenames(await old.hashFiles(before, signal), await port.hashFiles(after, signal), current);
}

const takeLines = (text: string, { start, end }: ViewerPlace["lines"]): string => splitLines(text).slice(start - 1, end).join("\n");

export async function planBring(port: ViewerItemPort, old: ViewerItemPort, signal: AbortSignal): Promise<BringPlan> {
  const { commit } = old.source;
  if (!commit) { throw new Error("Notes can only be brought from another version of a repository."); }
  const notes = listCodeNotes(await old.readNotes());
  const plan = { fromId: old.source.id, commit, notes: new Map(notes.map((note) => [note.id, note])) };
  if (notes.length === 0) { return { ...plan, offered: new Map(), candidates: [], searchedAll: true }; }
  const files = { new: await readListing(port, signal), old: await readListing(old, signal) };
  let isWhole = !files.new.truncated;
  const newFile = createTextReader(port, files.new, signal, () => { isWhole = false; });
  const found = await planBroughtNotes({
    notes, newFile, oldFile: createTextReader(old, files.old, signal),
    paths: files.new.files.map(({ path }) => path).filter((path) => !BINARY_NAME.test(path)),
    renamedPaths: await findNotedRenames(port, old, files, new Set(notes.map(({ anchor }) => anchor.path)), signal),
  });
  const copied = listCopiedFrom(await port.readNotes());
  const offered = new Map<string, OfferedPlace[]>();
  const candidates: BringCandidate[] = [];
  for (const { noteId, group, from, to, oldText, newText, candidates: places, preselected, caution, partial } of found) {
    if (partial) { isWhole = false; }
    const offers: OfferedPlace[] = [];
    for (const place of to ? [to] : places) { offers.push({ ...place, text: takeLines(await newFile(place.path) ?? "", place.lines) }); }
    offered.set(noteId, offers);
    const alreadyBrought = copied.has(`${commit} ${noteId}`);
    candidates.push({
      noteId, group, body: plan.notes.get(noteId)!.body, from, ...(to && { to }), candidates: [...places], ...(oldText !== undefined && { oldText }),
      ...(newText !== undefined && { newText }), preselected: preselected && !alreadyBrought, alreadyBrought, ...(caution && { caution }),
    });
  }
  return { ...plan, offered, candidates, searchedAll: isWhole };
}

const isSamePlace = (a: ViewerPlace, b: ViewerPlace): boolean => a.path === b.path && a.lines.start === b.lines.start && a.lines.end === b.lines.end;

/**
 * Makes the copies of the chosen notes, leaving out those the file already has. Throws, so that nothing is written, when a
 * place is not one the plan offered or no longer holds the text the user saw.
 */
export async function createChosenNotes(port: ViewerItemPort, plan: BringPlan, chosen: readonly { noteId: string; to: ViewerPlace }[], signal: AbortSignal): Promise<BroughtNote[]> {
  const readText = createTextReader(port, await readListing(port, signal), signal);
  const copied = listCopiedFrom(await port.readNotes());
  const brought: BroughtNote[] = [];
  for (const { noteId, to } of chosen) {
    const note = plan.notes.get(noteId);
    const offer = plan.offered.get(noteId)?.find((place) => isSamePlace(place, to));
    if (!note || !offer) { throw new Error("One of the notes has a place that was not offered. Look for the notes again."); }
    const text = await readText(to.path);
    const copy = text !== undefined && takeLines(text, to.lines) === offer.text ? await createBroughtNote(note, plan.commit, to, text) : undefined;
    if (!copy) { throw new Error(`The text in ${to.path} is not the one shown any more. Look for the notes again.`); }
    if (!copied.has(`${plan.commit} ${noteId}`)) { brought.push(copy); }
  }
  return brought;
}
