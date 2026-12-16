// Creates notebook projects in the browser's library folder: an empty one, one from a Jupyter file and one from a paper's or a project's note.
import {
  createBlankNotebook, createImportedNotebook, createNotebookFromNote, createPaperFiles, deriveNotebookTitle, deriveNoteHeading, importJupyterNotebook, noteFilesPortFor, posixPathOps,
  type LibraryFileSystem, type ListedPaper, type NotebookFiles, type NotebookFromNote, type PaperRecord, type ProjectContentPort, type ProjectEntry,
} from "@labshelf/core";
import { askInputBox, showToast } from "@labshelf/core/dom";
import { createBrowserNoteFileIo } from "../storage";
import type { ProjectSession } from "./session";

// The library folder is the root of the browser's file system.
const ROOT = "";

type CreateProject = Pick<ProjectContentPort, "createProjectFromTemplate">;

const askTitle = async (value: string): Promise<string | undefined> => (await askInputBox({
  title: "New notebook", prompt: "Notebook title", value, validate: (text) => (text.trim() === "" ? "Enter a title." : undefined),
}))?.trim() || undefined;

const install = (data: CreateProject, title: string, { template, files }: NotebookFiles): Promise<ProjectEntry> =>
  data.createProjectFromTemplate(ROOT, { title, template, files });

/** @returns the new project, or undefined when the user cancelled. */
export async function createEmptyNotebook(data: CreateProject): Promise<ProjectEntry | undefined> {
  const title = await askTitle("");
  return title === undefined ? undefined : install(data, title, createBlankNotebook(title));
}

/** Picks a .ipynb file and converts it. @returns the new project, or undefined when the user cancelled. */
export async function importNotebookFile(fs: LibraryFileSystem, data: CreateProject): Promise<ProjectEntry | undefined> {
  // PLATFORM: the file dialog opens only from the click itself, so nothing is awaited before it.
  const file = await createBrowserNoteFileIo(fs).pick([".ipynb"]);
  if (file === null) return undefined;
  const imported = await importJupyterNotebook(file.text);
  const title = await askTitle(imported.title ?? deriveNotebookTitle(file.name));
  if (title === undefined) return undefined;
  const entry = await install(data, title, createImportedNotebook(imported, title));
  if (imported.notes.length > 0) showToast(imported.notes.join(" "), "info");
  return entry;
}

interface NotebookDeps { data: ProjectContentPort; session: Pick<ProjectSession, "openProject"> }

/** Installs the copy of a note, lists `papers` in it, opens it and names the files that could not be copied. */
async function installNoteCopy({ data, session }: NotebookDeps, title: string, notebook: NotebookFromNote, papers?: ListedPaper[]): Promise<void> {
  const entry = await install(data, title, notebook);
  if (papers) await data.updateProjectSettings(entry.folder, { papers });
  const listed = (await data.listProjects(ROOT)).find((candidate) => candidate.folder === entry.folder);
  await session.openProject(listed ?? entry);
  if (notebook.missing.length > 0) showToast(`Not found and not copied: ${notebook.missing.join(", ")}`, "error");
}

/** Copies a paper's notes into a notebook project that lists the paper, and opens it. Throws a sentence for the user when the paper has no notes. */
export async function createNotebookFromPaper(deps: NotebookDeps & { fs: LibraryFileSystem }, paper: PaperRecord): Promise<void> {
  const { fs } = deps;
  const file = createPaperFiles(paper.path, posixPathOps.join).notes;
  const text = (await fs.stat(file))?.isFile ? await fs.readText(file) : "";
  if (text.trim() === "") throw new Error("This paper has no notes yet.");
  const paperKey = paper.citeKey.trim() || undefined;
  const title = await askTitle(`Notes on ${paperKey ?? paper.title}`);
  if (title === undefined) return;
  const files = noteFilesPortFor(createBrowserNoteFileIo(fs), paper.path);
  const notebook = await createNotebookFromNote({ text, title, paperKey, read: (path) => files.read(path) });
  await installNoteCopy(deps, title, notebook, paperKey === undefined ? undefined : [{ key: paperKey, ...(paper.doi ? { doi: paper.doi } : {}) }]);
}

/** Copies a project's note, with the images it shows, into a notebook project and opens it. `read` takes paths relative to the note and stays inside its project. */
export async function createNotebookFromProjectNote(deps: NotebookDeps, note: { text: string; path: string; read(path: string): Promise<Uint8Array | null> }): Promise<void> {
  const title = await askTitle(deriveNoteHeading(note.text) ?? deriveNotebookTitle(note.path));
  if (title === undefined) return;
  await installNoteCopy(deps, title, await createNotebookFromNote({ text: note.text, title, read: note.read }));
}
