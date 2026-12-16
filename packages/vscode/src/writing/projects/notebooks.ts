// Notebook projects in VS Code: creating one (empty, from a Jupyter file or from the note being read), opening its .qmd files in the notes editor and exporting one to Jupyter.
import * as vscode from "vscode";

import {
  createBlankNotebook, createImportedNotebook, createNotebookFromNote, deriveNotebookTitle, deriveNoteHeading, exportJupyterNotebook, importJupyterNotebook, isInside, isNotebookRoot,
  type ListedPaper, type NotebookFiles, type PaperRecord, type ProjectEntry,
} from "@labshelf/core";
import { runSafely } from "../../command/index.js";
import { openInNotesEditor } from "../notesEditor/index.js";
import { findOwningProject, readActiveTabUri, type ProjectFinder } from "./commands.js";
import { OPEN_PROJECT_COMMAND, type WritingHost, type WritingProjects, type WritingSession } from "./session.js";

const NEW_COMMAND = "labshelf.notebook.new";
const IMPORT_COMMAND = "labshelf.notebook.importJupyter";
const EXPORT_COMMAND = "labshelf.notebook.exportJupyter";
const FROM_NOTE_COMMAND = "labshelf.notebook.fromNote";

/** Opens a project file where LabShelf shows it: a .qmd of a notebook project, wherever it sits, in the notes editor and anything else as VS Code would. */
export async function openProjectFile(projects: ProjectFinder, uri: vscode.Uri, ...options: unknown[]): Promise<void> {
  if (isNotebookRoot(uri.path) && findOwningProject(projects, uri.fsPath)?.settings.kind === "notebook") {
    await openInNotesEditor(uri);
    return;
  }
  await vscode.commands.executeCommand("vscode.open", uri, ...options);
}

export interface NotebookCommandsDeps {
  context: Pick<vscode.ExtensionContext, "subscriptions">;
  host: WritingHost;
  projects: WritingProjects;
  /** The paper whose notes file `uri` is, when it is one. */
  paperOf: (uri: vscode.Uri) => Promise<string | undefined>;
  listPapers: () => Promise<PaperRecord[]>;
}

async function askTitle(value: string): Promise<string | undefined> {
  return (await vscode.window.showInputBox({
    prompt: "Notebook title", value, placeHolder: "Training curves", validateInput: (text) => (text.trim() === "" ? "Enter a title." : undefined),
  }))?.trim() || undefined;
}

async function install({ projects }: NotebookCommandsDeps, session: WritingSession, title: string, notebook: NotebookFiles, papers?: ListedPaper[]): Promise<ProjectEntry> {
  const { template, files } = notebook;
  const entry = await projects.data.createProjectFromTemplate(session.root, { title, template, files });
  if (papers) { await projects.data.updateProjectSettings(entry.folder, { papers }); }
  await projects.reload();
  await vscode.commands.executeCommand(OPEN_PROJECT_COMMAND, projects.list().find((candidate) => candidate.folder === entry.folder) ?? entry);
  return entry;
}

async function newNotebook(deps: NotebookCommandsDeps): Promise<void> {
  const session = await deps.host.require();
  if (!session) { return; }
  await runSafely(session.logger, NEW_COMMAND, async () => {
    const title = await askTitle("");
    if (title) { await install(deps, session, title, createBlankNotebook(title)); }
  });
}

async function pickJupyterFile(): Promise<vscode.Uri | undefined> {
  return (await vscode.window.showOpenDialog({ canSelectMany: false, openLabel: "Import", title: "Import a Jupyter notebook", filters: { "Jupyter notebooks": ["ipynb"] } }))?.[0];
}

async function importNotebook(deps: NotebookCommandsDeps, given: vscode.Uri | undefined): Promise<void> {
  const session = await deps.host.require();
  if (!session) { return; }
  await runSafely(session.logger, IMPORT_COMMAND, async () => {
    const file = given ?? await pickJupyterFile();
    if (!file) { return; }
    const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(file));
    const imported = await importJupyterNotebook(text);
    const title = await askTitle(imported.title ?? deriveNotebookTitle(file.path.split("/").pop() ?? ""));
    if (!title) { return; }
    const entry = await install(deps, session, title, createImportedNotebook(imported, title));
    await session.logger.log("INFO", "writing.notebook", "Jupyter notebook imported", { folder: entry.folder, assets: imported.assets.length, notes: imported.notes.length });
    const data = "Copy the data files its cells read into the project folder.";
    void vscode.window.showInformationMessage([`Imported "${title}".`, ...imported.notes, data].join(" "));
  });
}

/** The .qmd the command acts on: the one it was given, else the active tab's. */
function activeQmd(given: vscode.Uri | undefined): vscode.Uri | undefined {
  const uri = given instanceof vscode.Uri ? given : readActiveTabUri();
  return uri && isNotebookRoot(uri.path) ? uri : undefined;
}

/** The file as the editor shows it, unsaved changes included. */
const readShownText = async (uri: vscode.Uri): Promise<string> => (await vscode.workspace.openTextDocument(uri)).getText();

async function exportNotebook(deps: NotebookCommandsDeps, given: vscode.Uri | undefined): Promise<void> {
  const uri = activeQmd(given);
  if (!uri) { await vscode.window.showInformationMessage("Open a notebook or a note to export it."); return; }
  const session = await deps.host.require();
  if (!session) { return; }
  await runSafely(session.logger, EXPORT_COMMAND, async () => {
    const destination = await vscode.window.showSaveDialog({ defaultUri: uri.with({ path: uri.path.replace(/\.qmd$/i, ".ipynb") }), filters: { "Jupyter notebooks": ["ipynb"] } });
    if (!destination) { return; }
    await vscode.workspace.fs.writeFile(destination, new TextEncoder().encode(exportJupyterNotebook(await readShownText(uri))));
  });
}

async function notebookFromNote(deps: NotebookCommandsDeps, given: vscode.Uri | undefined): Promise<void> {
  const uri = activeQmd(given);
  if (!uri) { await vscode.window.showInformationMessage("Open the note to make a notebook from it."); return; }
  const session = await deps.host.require();
  if (!session) { return; }
  await runSafely(session.logger, FROM_NOTE_COMMAND, async () => {
    const paperId = await deps.paperOf(uri);
    const paper = paperId === undefined ? undefined : (await deps.listPapers()).find((candidate) => candidate.id === paperId);
    const text = await readShownText(uri);
    const title = await askTitle(paper ? `Notes on ${paper.citeKey.trim() || paper.title}` : deriveNoteHeading(text) ?? deriveNotebookTitle(uri.path.split("/").pop() ?? ""));
    if (!title) { return; }
    const paperKey = paper?.citeKey.trim() || undefined;
    const { paths } = deps.projects;
    const folder = paths.dirname(uri.fsPath);
    // A note may come from a shared project, so what it shows is copied from its own project or folder and never from elsewhere on the disk.
    const root = findOwningProject(deps.projects, uri.fsPath)?.folder ?? folder;
    const notebook = await createNotebookFromNote({
      text, title, paperKey,
      read: async (path) => {
        const file = paths.join(folder, ...path.split("/"));
        if (!isInside(paths, root, file)) { return null; }
        try { return await vscode.workspace.fs.readFile(vscode.Uri.file(file)); } catch { return null; }
      },
    });
    await install(deps, session, title, notebook, paperKey === undefined ? undefined : [{ key: paperKey, ...(paper?.doi ? { doi: paper.doi } : {}) }]);
    if (notebook.missing.length > 0) { void vscode.window.showWarningMessage(`These files of the note were not found and were not copied: ${notebook.missing.join(", ")}`); }
  });
}

export function registerNotebookCommands(deps: NotebookCommandsDeps): void {
  // The editor's menus pass a file, the project menus the project, whose main notebook is meant.
  const uriOf = (value: unknown): vscode.Uri | undefined => {
    if (value instanceof vscode.Uri) { return value; }
    const entry = value as Partial<Extract<ProjectEntry, { kind: "ready" }>> | undefined;
    return entry?.kind === "ready" && entry.folder && entry.main ? vscode.Uri.file(deps.projects.paths.join(entry.folder, entry.main)) : undefined;
  };
  deps.context.subscriptions.push(
    vscode.commands.registerCommand(NEW_COMMAND, () => newNotebook(deps)),
    vscode.commands.registerCommand(IMPORT_COMMAND, (file?: unknown) => importNotebook(deps, uriOf(file))),
    vscode.commands.registerCommand(EXPORT_COMMAND, (file?: unknown) => exportNotebook(deps, uriOf(file))),
    vscode.commands.registerCommand(FROM_NOTE_COMMAND, (file?: unknown) => notebookFromNote(deps, uriOf(file))),
  );
}
