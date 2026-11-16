/**
 * The places that use a paper, as the detail pane's Used in section lists them: writing projects that cite it, notes that
 * link to it with `labshelf:<cite key>` and Spaces that hold it. Hosts give the IO; reading the notes and deriving happen here.
 */
import { formatError } from "../../errors/index.js";
import { findPaperLinkMatches } from "../../library/record.js";
import type { PaperRecord } from "../../model/index.js";
import { stemOf } from "../../path/index.js";
import { listDeskItems, placeOfSpace, type Space, type SpaceReadResult } from "../../spaces/space.js";
import type { SpaceNotesStore } from "../../spaces/spaceNotesStore.js";
import type { ReadyProject } from "../../writing/project/index.js";
import type { Backlink } from "../../writing/index.js";

/** Which note: a paper's notes, or a note file of a project or a Space (`file` relative to its folder). */
export type NoteRef =
  | { kind: "paper"; id: string }
  | { kind: "project"; id: string; file: string }
  | { kind: "space"; id: string; file: string };

/** One note a host read; `place` names what it belongs to (a project, a Space, "Paper notes"). */
export interface NoteText {
  ref: NoteRef;
  title: string;
  place: string;
  text: string;
}

/** A note that links to a paper, with how many links it holds. */
export interface NoteUse {
  ref: NoteRef;
  title: string;
  place: string;
  links: number;
}

/** A Space that holds a paper: the folders it sits in (empty at the root), whether it is on the desk, the reading dates naming it. */
export interface SpaceUse {
  id: string;
  name: string;
  folders: string[];
  desk: boolean;
  reading: string[];
  archived: boolean;
}

export interface PaperUses {
  projects: Backlink[];
  notes: NoteUse[];
  spaces: SpaceUse[];
}

/** Cite key → the notes that link to it, in the order the notes were given. */
export type NoteLinkIndex = ReadonlyMap<string, readonly NoteUse[]>;

export function indexNoteLinks(notes: readonly NoteText[]): NoteLinkIndex {
  const index = new Map<string, NoteUse[]>();
  for (const note of notes) {
    const counts = new Map<string, number>();
    for (const { link } of findPaperLinkMatches(note.text)) counts.set(link.citeKey, (counts.get(link.citeKey) ?? 0) + 1);
    for (const [key, links] of counts) index.set(key, [...index.get(key) ?? [], { ref: note.ref, title: note.title, place: note.place, links }]);
  }
  return index;
}

/** The notes that link to the paper, leaving out the paper's own notes. */
export function deriveNoteUses(index: NoteLinkIndex, citeKey: string, paperId: string): NoteUse[] {
  return (index.get(citeKey) ?? []).filter((use) => !(use.ref.kind === "paper" && use.ref.id === paperId));
}

/** What collecting the notes reads; hosts build it from their consult IO, project files and Space store. */
export interface NoteSource {
  papers(): Promise<readonly PaperRecord[]>;
  paperIdsWithNotes(): Promise<readonly string[]>;
  paperNotesText(paperId: string): Promise<string | null>;
  projects(): Promise<readonly ReadyProject[]>;
  /** The project's note files, project-relative. */
  projectNotes(project: ReadyProject): Promise<readonly string[]>;
  readProjectFile(project: ReadyProject, file: string): Promise<string>;
  spaces(): readonly SpaceReadResult<unknown>[];
  spaceNotes: Pick<SpaceNotesStore, "list" | "read">;
  /** Called once per note that cannot be read; the note is left out. */
  warn(message: string): void;
}


// The first non-empty line, without its heading marks, names a project note; the file name stands in when it is empty.
function firstLine(text: string, fallback: string): string {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean);
  return line?.replace(/^#{1,6}\s+/, "") || fallback;
}

/** Reads every paper, project and Space note that holds a link; a note that fails to read is warned about and skipped. */
export async function collectNoteTexts(source: NoteSource): Promise<NoteText[]> {
  const notes: NoteText[] = [];
  const keep = (note: NoteText): void => { if (note.text.includes("labshelf:")) notes.push(note); };
  const attempt = async (what: string, read: () => Promise<void>): Promise<void> => {
    try { await read(); } catch (error) { source.warn(`Used in: could not read ${what}: ${formatError(error)}`); }
  };
  const titles = new Map((await source.papers()).map((p) => [p.id, p.title]));
  for (const id of await source.paperIdsWithNotes()) {
    await attempt(`the notes of paper ${id}`, async () => {
      const text = await source.paperNotesText(id);
      if (text) keep({ ref: { kind: "paper", id }, title: titles.get(id) ?? id, place: "Paper notes", text });
    });
  }
  for (const project of await source.projects()) {
    const place = project.settings.title ?? project.settings.id;
    await attempt(`the notes of ${place}`, async () => {
      for (const file of await source.projectNotes(project)) {
        const text = await source.readProjectFile(project, file);
        keep({ ref: { kind: "project", id: project.settings.id, file }, title: firstLine(text, stemOf(file)), place, text });
      }
    });
  }
  for (const result of source.spaces()) {
    if (result.state !== "ready" || placeOfSpace(result.space) === "trash") continue;
    const { id, name } = result.space;
    await attempt(`the notes of Space ${name}`, async () => {
      for (const entry of await source.spaceNotes.list(id)) {
        const text = (await source.spaceNotes.read(id, entry.path)).map((item) => item.body).join("\n\n");
        keep({ ref: { kind: "space", id, file: entry.path }, title: entry.title, place: name, text });
      }
    });
  }
  return notes;
}

function folderPath(space: Space, id: string | undefined): string | null {
  if (id === undefined) return null;
  const names: string[] = [];
  const seen = new Set<string>();
  for (let folder = space.folders.find((f) => f.id === id); folder && !seen.has(folder.id); folder = space.folders.find((f) => f.id === folder!.parent)) {
    seen.add(folder.id);
    names.unshift(folder.name);
  }
  return names.length ? names.join(" › ") : null;
}

/** The Spaces outside Trash that hold the paper in a folder, on the desk or in a reading date, by name. */
export function deriveSpaceUses(results: readonly SpaceReadResult<unknown>[], paperId: string): SpaceUse[] {
  const uses: SpaceUse[] = [];
  for (const result of results) {
    if (result.state !== "ready") continue;
    const { space } = result;
    const place = placeOfSpace(space);
    if (place === "trash") continue;
    const refs = space.papers.filter((p) => p.id === paperId);
    const desk = listDeskItems(space).some((item) => item.kind === "paper" && item.ref === paperId);
    const reading = space.dates.flatMap((d) => d.kind === "read" && d.paperIds?.includes(paperId) ? [d.title] : []);
    if (!refs.length && !desk && !reading.length) continue;
    const folders = refs.map((r) => folderPath(space, r.folder)).filter((f): f is string => f !== null);
    uses.push({ id: space.id, name: space.name, folders, desk, reading, archived: place === "archived" });
  }
  return uses.sort((a, b) => a.name.localeCompare(b.name));
}

export function countPaperUses(uses: PaperUses): number {
  return uses.projects.length + uses.notes.length + uses.spaces.length;
}
