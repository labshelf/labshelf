/**
 * Counts and rewrites the uses of a cite key the Details tab renames: citations in project sources, labshelf: links in
 * paper, project and Space notes, and the `papers` entries of labshelf.yaml; then labshelf.bib of each touched project.
 * Hosts give only the IO; a file that fails is reported and the rest go on (no rollback).
 */
import { formatError } from "../errors/index.js";
import type { PaperRecord } from "../model/index.js";
import type { PaperNotesStore } from "../qmd/index.js";
import { placeOfSpace } from "../spaces/space.js";
import type { SpaceNotesStore } from "../spaces/spaceNotesStore.js";
import { renameInListedPapers, renameInNoteText, renameInSource, updateProjectBibliography, walkProjectSources } from "../writing/citations/index.js";
import { deriveSourceMarkup, updateProjectSettings, type OpenSources, type ProjectReadContext, type ReadyProject } from "../writing/project/index.js";
import { collectNoteTexts, type NoteSource } from "./protocol/paperUses.js";

export interface CiteKeyRenameIo {
  /** The file system project sources, project notes and labshelf.yaml are read and written through. */
  project: ProjectReadContext;
  /** Open editors: their unsaved text is what counts and what gets rewritten. */
  open: OpenSources;
  /** Reads the notes to count; its `spaceNotes` must be the store `spaceNotesStore` edits. */
  notes: NoteSource;
  /** Edits a paper's notes item by item; without it paper notes are left as they are. */
  paperNotes?: Pick<PaperNotesStore, "read" | "editItem"> | undefined;
  spaceNotes?: Pick<SpaceNotesStore, "list" | "read" | "editItem"> | undefined;
  /** Writes a project note (project-relative path); a host may write through an open editor. */
  writeProjectFile(project: ReadyProject, file: string, text: string): Promise<void>;
}

export interface CiteKeyUses {
  citations: number;
  files: number;
  notes: number;
}

export interface CiteKeyRenameReport extends CiteKeyUses {
  /** What could not be updated, one line each. */
  failed: string[];
}

const placeOf = (project: ReadyProject): string => project.settings.title ?? project.settings.id;

/** How many citations of `key` the project sources hold, in how many files, and how many notes link to it. */
export async function countCiteKeyUses(io: CiteKeyRenameIo, key: string): Promise<CiteKeyUses> {
  let citations = 0;
  let files = 0;
  for (const project of await io.notes.projects()) {
    try {
      for await (const source of walkProjectSources(io.project, project.folder, deriveSourceMarkup(project.settings), io.open)) {
        const { count } = renameInSource(source.text, deriveSourceMarkup(project.settings), key, key);
        citations += count;
        if (count) { files += 1; }
      }
    } catch (error) { io.notes.warn(`Cite key uses: could not read ${placeOf(project)}: ${formatError(error)}`); }
  }
  const notes = (await collectNoteTexts(io.notes)).filter((note) => renameInNoteText(note.text, key, key).count > 0).length;
  return { citations, files, notes };
}

async function renameInProject(io: CiteKeyRenameIo, project: ReadyProject, oldKey: string, newKey: string, papers: readonly PaperRecord[], report: CiteKeyRenameReport): Promise<void> {
  const format = deriveSourceMarkup(project.settings);
  let touched = false;
  for await (const source of walkProjectSources(io.project, project.folder, format, io.open)) {
    const cited = renameInSource(source.text, format, oldKey, newKey);
    // A notebook is a source and a note at once: its `labshelf:` links change in the same write as its `@` citations.
    const linked = format === "qmd" ? renameInNoteText(cited.text, oldKey, newKey) : { text: cited.text, count: 0 };
    const result = { text: linked.text, count: cited.count + linked.count };
    if (!result.count) { continue; }
    try {
      if (!await io.open.replace(source.file, result.text)) { await io.project.fs.writeText(source.file, result.text); }
      report.citations += result.count;
      report.files += 1;
      touched = true;
    } catch (error) { report.failed.push(`${placeOf(project)}: ${source.relative} (${formatError(error)})`); }
  }
  const listed = renameInListedPapers(project.settings.papers ?? [], oldKey, newKey);
  let settings = project.settings;
  if (listed) {
    try {
      await updateProjectSettings(io.project, project.folder, { papers: listed });
      settings = { ...settings, papers: listed };
      touched = true;
    } catch (error) { report.failed.push(`${placeOf(project)}: labshelf.yaml (${formatError(error)})`); }
  }
  if (touched) {
    try { await updateProjectBibliography(io.project, { folder: project.folder, settings, main: project.main }, papers, io.open); }
    catch (error) { report.failed.push(`${placeOf(project)}: bibliography (${formatError(error)})`); }
  }
}

async function attempt(report: CiteKeyRenameReport, what: string, run: () => Promise<boolean>): Promise<void> {
  try { if (await run()) { report.notes += 1; } } catch (error) { report.failed.push(`${what} (${formatError(error)})`); }
}

async function renameInNotes(io: CiteKeyRenameIo, oldKey: string, newKey: string, report: CiteKeyRenameReport): Promise<void> {
  const { notes } = io;
  const paperNotes = io.paperNotes;
  if (paperNotes) {
    for (const id of await notes.paperIdsWithNotes()) {
      await attempt(report, `the notes of paper ${id}`, async () => {
        let changed = false;
        for (const segment of (await paperNotes.read(id)).segments) {
          if (segment.kind !== "item") { continue; }
          const result = renameInNoteText(segment.body, oldKey, newKey);
          if (result.count) { await paperNotes.editItem(id, segment.id, result.text); changed = true; }
        }
        return changed;
      });
    }
  }
  for (const project of await notes.projects()) {
    let files: readonly string[] = [];
    try { files = await notes.projectNotes(project); } catch (error) { report.failed.push(`${placeOf(project)}: notes (${formatError(error)})`); }
    for (const file of files) {
      await attempt(report, `${placeOf(project)}: ${file}`, async () => {
        const result = renameInNoteText(await notes.readProjectFile(project, file), oldKey, newKey);
        if (result.count) { await io.writeProjectFile(project, file, result.text); }
        return result.count > 0;
      });
    }
  }
  const spaceNotes = io.spaceNotes;
  if (!spaceNotes) { return; }
  for (const space of notes.spaces()) {
    if (space.state !== "ready" || placeOfSpace(space.space) === "trash") { continue; }
    const { id, name } = space.space;
    let entries: { path: string }[] = [];
    try { entries = await spaceNotes.list(id); } catch (error) { report.failed.push(`Space ${name}: notes (${formatError(error)})`); }
    for (const entry of entries) {
      await attempt(report, `Space ${name}: ${entry.path}`, async () => {
        let changed = false;
        for (const item of await spaceNotes.read(id, entry.path)) {
          const result = renameInNoteText(item.body, oldKey, newKey);
          if (result.count) { await spaceNotes.editItem(id, entry.path, item.id, result.text); changed = true; }
        }
        return changed;
      });
    }
  }
}

/**
 * Rewrites every use of `oldKey` to `newKey`; call it after the paper record holds the new key. `papers` is the library
 * with the new key, for labshelf.bib. A failed file is listed in `failed` and the others still change.
 */
export async function renameCiteKeyUses(io: CiteKeyRenameIo, oldKey: string, newKey: string, papers: readonly PaperRecord[]): Promise<CiteKeyRenameReport> {
  const report: CiteKeyRenameReport = { citations: 0, files: 0, notes: 0, failed: [] };
  for (const project of await io.notes.projects()) {
    try { await renameInProject(io, project, oldKey, newKey, papers, report); }
    catch (error) { report.failed.push(`${placeOf(project)} (${formatError(error)})`); }
  }
  await renameInNotes(io, oldKey, newKey, report);
  await io.project.logger.log("INFO", "libraryUi", "cite key uses renamed", { oldKey, newKey, citations: report.citations, files: report.files, notes: report.notes, failed: report.failed.length });
  return report;
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "N citations in M files and K notes", as the dialog and the notice say it. */
export function formatCiteKeyUses(uses: CiteKeyUses): string {
  const parts = [
    ...uses.citations ? [`${plural(uses.citations, "citation")} in ${plural(uses.files, "file")}`] : [],
    ...uses.notes ? [plural(uses.notes, "note")] : [],
  ];
  return parts.join(" and ") || "nothing";
}

/** The notice after a rename: what was updated, then every file that could not be. */
export function formatRenameNotice(report: CiteKeyRenameReport): { kind: "ok" | "error"; text: string } {
  const done = `Updated ${formatCiteKeyUses(report)}.`;
  return report.failed.length
    ? { kind: "error", text: `${done} Could not update: ${report.failed.join("; ")}` }
    : { kind: "ok", text: done };
}
