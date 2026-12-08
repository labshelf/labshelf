// What the LabShelf editor asks of the extension host besides its text: the file's diagnostics (D8), the library's papers, paper notes, note insertables and the project's files, each backed by an existing VS Code service.
import * as vscode from "vscode";

import {
  COMMENTS_PATH, MAX_PASTED_IMAGE_BYTES, SOURCE_EDITOR_ACTIONS, base64ToBytes, bytesToBase64, createPaperFiles, firstFreeAssetName, isSafeAssetName, pastedAssetFolder, parseSelectionPopupMessage, parseTypingHelpers,
  type Annotation, type CitationScopeRecord, type DictionaryStore, type ILogger, type NoteInsertSource, type PaperNotesStore, type PaperRecord, type ProjectNotesStore, type SourceEditorAction, type SourceEditorInbound, type SourceEditorOutbound, type SelectionPopupPrefs, type TypingHelpers,
} from "@labshelf/core";
import type { SourceFileComments, SourceFileSuggestions } from "../../collab/index.js";
import { appendCitationScope, readCitationScopesOf, type CitationScopeStoreDeps } from "../citations/citationScopeStore.js";
import { UPDATE_BIBLIOGRAPHY_COMMAND } from "../citations/completionItems.js";
import type { PdfjsAssets } from "./pdfjsAssets.js";
import { openSourceAt } from "../openSourceAt.js";
import { createOutputBridge, stringParam, type OutputBridgeDeps } from "./outputBridge.js";
import { browseCodeFile, listWorkspaceCodeFiles, openCodeFileAt, readCodeFile, resolveCodeFile } from "../codeSource.js";
import type { ProjectGlossary } from "../../glossary/projectGlossaryHost.js";

const MODULE = "writing/sourceEditor";
/** vscode.DiagnosticSeverity.Error and .Warning; everything else (information, hint) is shown as info. */
const SEVERITY_ERROR = 0;
const SEVERITY_WARNING = 1;
const MAX_LISTED_FILES = 5000;
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(["node_modules"]);

type ProblemsMessage = Extract<SourceEditorInbound, { type: "problems" }>;
type CommentsMessage = Extract<SourceEditorInbound, { type: "comments" }>;
type SuggestionsMessage = Extract<SourceEditorInbound, { type: "suggestions" }>;
type ReviewModeMessage = Extract<SourceEditorOutbound, { type: "reviewMode" }>;
/** The messages of the page that concern review mode: it asks to store or drop tracked changes and reports the mode it was set to. */
type ReviewMessage = Extract<SourceEditorOutbound, { type: "addSuggestions" | "removeSuggestions" | "reviewMode" }>;
/** The editor's review mode. */
export type SourceReviewMode = ReviewModeMessage["mode"];

/** Where the mode of the file's project is kept. */
export interface ReviewModeStore {
  get(): SourceReviewMode;
  set(mode: SourceReviewMode): void;
}

export interface SourceBridgeDeps {
  /** The file the editor shows, whose diagnostics it lists. */
  uri: vscode.Uri;
  /** The folder of the writing project the file belongs to; every file request is relative to it. Undefined when the file is in no project. */
  projectRoot: vscode.Uri | undefined;
  /** The open library's papers. */
  library: { listPapers(): Promise<PaperRecord[]> };
  notes: NoteInsertSource & Pick<PaperNotesStore, "read">;
  /** The owning project's note files, for the Notes panel; undefined when the file is in no project, and the panel then lists nothing. */
  projectNotes?: { store: ProjectNotesStore; projectId: string } | undefined;
  openNotes(paperId: string): void;
  /** A paper's highlights, for citing one and the cite hover. */
  highlightsOf?(paperId: string): Promise<Annotation[]>;
  /** Opens a paper in the reader, at a page when given. */
  openPaper?(paperId: string, page?: number): void;
  /** Adds the paper a pasted DOI or arXiv id names to the library; without it that request rejects. */
  importPaper?(input: string): Promise<PaperRecord>;
  /** The comment manager's port for the file's threads; undefined where it does not run (the web). */
  comments?: SourceFileComments | undefined;
  /** The suggestion store for the file's tracked changes; undefined where it does not run (the web). */
  suggestions?: SourceFileSuggestions | undefined;
  /** The review mode of the file's project; undefined for a file in no project. */
  reviewMode?: ReviewModeStore | undefined;
  /** The machine-local spelling dictionaries and the user's words; undefined where there are none. */
  dictionaries?: DictionaryStore | undefined;
  /** Where the typing helpers' switches are stored for both apps; undefined where there is none, so a switch lasts for the session. */
  editorPrefs?: { setTyping(next: TypingHelpers): Promise<void>; setSelectionPopup(next: SelectionPopupPrefs): Promise<void> } | undefined;
  /** Cite from Library and the cite hover: the project's citations.json and the page's pdf.js assets; without it those requests reject. */
  citations?: { store: CitationScopeStoreDeps; pdfAssets(): PdfjsAssets } | undefined;
  /** Linked outputs: the project's files and this machine's source port; without it (a file in no project, the web) those requests reject. */
  outputs?: OutputBridgeDeps | undefined;
  /** Opens the project's share dialog in this editor; without it, Share runs the toolbar command, which opens it in the side bar. */
  shareProject?: (() => Promise<void>) | undefined;
  /** The owning project's glossary: the panel, the hover's entries and the symbol table; without it (a file in no project) those requests reject. */
  glossary?: ProjectGlossary | undefined;
  logger: ILogger;
}

export interface SourceBridges {
  /** Answers one request of the page; a rejection becomes an error response. */
  handle(method: string, params: unknown): Promise<unknown>;
  /** The file's diagnostics from every collection, read afresh. */
  problems(): ProblemsMessage;
  /** Posts the file's comment threads now and after each change, until the result is disposed; posts nothing without a port. */
  watchComments(post: (message: CommentsMessage) => void): vscode.Disposable;
  /** What the page needs to offer review: the project's stored mode and the author; undefined without a store and a project, which leaves the page without review. */
  review(): { mode: SourceReviewMode; author: string } | undefined;
  /** Posts the file's tracked changes now and after each change, until the result is disposed; posts nothing without a store. */
  watchSuggestions(post: (message: SuggestionsMessage) => void): vscode.Disposable;
  /** Applies one review message of the page: stores or drops tracked changes, or keeps the mode it picked. */
  receiveReview(message: ReviewMessage): Promise<void>;
  /** Stops what the page left running (a linked output's command). */
  dispose(): void;
}

function numberParam(params: unknown, key: string): number {
  const value = typeof params === "object" && params !== null ? (params as Record<string, unknown>)[key] : undefined;
  if (typeof value !== "number") { throw new Error(`missing ${key}`); }
  return value;
}

function optionalNumber(params: unknown, key: string): number | undefined {
  const value = typeof params === "object" && params !== null ? (params as Record<string, unknown>)[key] : undefined;
  return typeof value === "number" ? value : undefined;
}

function severityOf(severity: number): "error" | "warning" | "info" {
  return severity === SEVERITY_ERROR ? "error" : severity === SEVERITY_WARNING ? "warning" : "info";
}

/** The segments of a project-relative path; an absolute path, or one that climbs out of the folder, throws. */
function relativeSegments(path: string): string[] {
  if (path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:/.test(path)) { throw new Error("outside the project"); }
  const segments: string[] = [];
  for (const segment of path.split(/[\\/]/)) {
    if (segment === "" || segment === ".") { continue; }
    if (segment === "..") {
      if (segments.length === 0) { throw new Error("outside the project"); }
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments;
}

function resolveInProject(projectRoot: vscode.Uri | undefined, path: string): { target: vscode.Uri; segments: string[] } {
  if (!projectRoot) { throw new Error("outside the project"); }
  const segments = relativeSegments(path);
  return { target: vscode.Uri.joinPath(projectRoot, ...segments), segments };
}

async function readProjectFile(projectRoot: vscode.Uri | undefined, path: string): Promise<string> {
  const { target } = resolveInProject(projectRoot, path);
  const key = target.toString();
  const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === key);
  if (open) { return open.getText(); }
  return new TextDecoder().decode(await vscode.workspace.fs.readFile(target));
}

/** Project-relative paths of the files under a folder of the project, without dot folders and node_modules. */
async function listProjectFiles(projectRoot: vscode.Uri | undefined, path: string): Promise<string[]> {
  const { target, segments } = resolveInProject(projectRoot, path);
  const files: string[] = [];
  const walk = async (folder: vscode.Uri, prefix: string[]): Promise<void> => {
    for (const [name, type] of await vscode.workspace.fs.readDirectory(folder)) {
      if (files.length >= MAX_LISTED_FILES) { return; }
      if (type & vscode.FileType.Directory) {
        if (name.startsWith(".") || SKIPPED_FOLDERS.has(name)) { continue; }
        await walk(vscode.Uri.joinPath(folder, name), [...prefix, name]);
      } else if (type & vscode.FileType.File) {
        files.push([...prefix, name].join("/"));
      }
    }
  };
  await walk(target, segments);
  return files.sort();
}

async function listFolder(projectRoot: vscode.Uri | undefined, params: unknown): Promise<string[]> {
  const folder = typeof params === "object" && params !== null ? (params as Record<string, unknown>).path : undefined;
  return await listProjectFiles(projectRoot, typeof folder === "string" ? folder : "");
}

/** Opens a project file at its line; `preserveFocus` (Split following the selection) opens it beside and keeps the focus in the deck. */
async function openProjectFile(projectRoot: vscode.Uri | undefined, params: unknown): Promise<void> {
  const { target } = resolveInProject(projectRoot, stringParam(params, "path"));
  const record = typeof params === "object" && params !== null ? (params as Record<string, unknown>) : {};
  const line = typeof record.line === "number" ? record.line : undefined;
  await openSourceAt(target, line, record.preserveFocus === true ? { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true } : {});
}

/** The talk and poster actions open the deck views of the editor's own file. */
const DECK_ACTIONS: Partial<Record<SourceEditorAction, string>> = { presentDeck: "labshelf.decks.present", posterPreview: "labshelf.decks.posterPreview" };

/** The Project chat toggle is the side bar view's own command. */
const HOST_COMMANDS: Partial<Record<SourceEditorAction, string>> = { toggleProjectChat: "labshelf.projectChat.toggle" };

/** Runs a toolbar action as its labshelf.writing command, which acts on the focused LabShelf editor like the editor title buttons did; a talk or poster action runs its deck command on the file, and Share opens the dialog in this editor. */
async function runAction({ uri, shareProject }: SourceBridgeDeps, params: unknown): Promise<void> {
  const action = stringParam(params, "action");
  if (!(SOURCE_EDITOR_ACTIONS as readonly string[]).includes(action)) { throw new Error(`unknown action ${action}`); }
  if (action === "shareProject" && shareProject) { await shareProject(); return; }
  const deckCommand = DECK_ACTIONS[action as SourceEditorAction];
  if (deckCommand) { await vscode.commands.executeCommand(deckCommand, uri); return; }
  const hostCommand = HOST_COMMANDS[action as SourceEditorAction];
  await vscode.commands.executeCommand(hostCommand ?? `labshelf.writing.${action as SourceEditorAction}`);
}

function problemsOf(uri: vscode.Uri): ProblemsMessage {
  return {
    type: "problems",
    problems: vscode.languages.getDiagnostics(uri).map((diagnostic) => ({
      line: diagnostic.range.start.line + 1, severity: severityOf(diagnostic.severity), message: diagnostic.message,
    })),
  };
}

async function applyReview({ uri, suggestions, reviewMode }: SourceBridgeDeps, message: ReviewMessage): Promise<void> {
  if (message.type === "reviewMode") { reviewMode?.set(message.mode); return; }
  if (!suggestions) { throw new Error("suggestions work in the desktop app"); }
  const port = suggestions.suggestionsFor(uri);
  if (message.type === "addSuggestions") { await port.add(message.suggestions); } else { await port.remove(message.ids); }
}

async function addComment({ uri, comments }: SourceBridgeDeps, params: unknown): Promise<void> {
  if (!comments) { throw new Error("comments work in the desktop app"); }
  await comments.add(uri, { from: numberParam(params, "from"), to: numberParam(params, "to") }, stringParam(params, "text"));
}

/** Stores the math preview as off for every LaTeX file and says where to turn it back on. */
async function disableMathPreview(): Promise<void> {
  await vscode.workspace.getConfiguration("labshelf.writing").update("mathPreview", false, vscode.ConfigurationTarget.Global);
  // Not awaited: the request answers at once, the message stays until dismissed.
  void vscode.window.showInformationMessage("Math preview is off. Turn it back on in Settings: LabShelf › Writing: Math Preview.", "Open Settings").then((picked) => {
    if (picked) { void vscode.commands.executeCommand("workbench.action.openSettings", "labshelf.writing.mathPreview"); }
  });
}

/** Stores proofing as off for every file and says where to turn it back on. */
async function disableSpelling(): Promise<void> {
  await vscode.workspace.getConfiguration("labshelf.writing").update("spelling", false, vscode.ConfigurationTarget.Global);
  void vscode.window.showInformationMessage("Spelling and style checks are off. Turn them back on in Settings: LabShelf › Writing: Spelling.", "Open Settings").then((picked) => {
    if (picked) { void vscode.commands.executeCommand("workbench.action.openSettings", "labshelf.writing.spelling"); }
  });
}

/** Stores the toolbar's spelling switch for every file; the editor has already turned proofing on or off. */
async function setSpelling(params: unknown): Promise<void> {
  const on = typeof params === "object" && params !== null && (params as { on?: unknown }).on === true;
  await vscode.workspace.getConfiguration("labshelf.writing").update("spelling", on, vscode.ConfigurationTarget.Global);
}

/** Stores the selection popup's settings in the library's editor-prefs.json; the page has already applied them. */
async function setSelectionPopup({ editorPrefs }: SourceBridgeDeps, params: unknown): Promise<void> {
  const popup = parseSelectionPopupMessage(typeof params === "object" && params !== null ? (params as { selectionPopup?: unknown }).selectionPopup : undefined);
  if (!popup) { throw new Error("missing selectionPopup"); }
  await editorPrefs?.setSelectionPopup(popup);
}

/** Stores the typing helpers in the library's editor-prefs.json; the page has already applied them, and the other panels hear it from the store. */
async function setTyping({ editorPrefs }: SourceBridgeDeps, params: unknown): Promise<void> {
  const typing = parseTypingHelpers(typeof params === "object" && params !== null ? (params as { typing?: unknown }).typing : undefined);
  if (!typing) { throw new Error("missing typing"); }
  await editorPrefs?.setTyping(typing);
}

function dictionariesOf({ dictionaries }: SourceBridgeDeps): DictionaryStore {
  if (!dictionaries) { throw new Error("spelling dictionaries are not available here"); }
  return dictionaries;
}

function citationsOf({ citations }: SourceBridgeDeps): NonNullable<SourceBridgeDeps["citations"]> {
  if (!citations) { throw new Error("citation scopes are not available here"); }
  return citations;
}

/** A paper's PDF as base64, as deckPdf sends the built one; a paper without one rejects with the message the popup shows. */
export async function paperPdf(deps: { library: SourceBridgeDeps["library"]; citations?: { store: Pick<CitationScopeStoreDeps, "paths"> } | undefined }, paperId: string): Promise<string> {
  if (!deps.citations) { throw new Error("citation scopes are not available here"); }
  const { store } = deps.citations;
  const paper = (await deps.library.listPapers()).find((listed) => listed.id === paperId);
  if (!paper) { throw new Error("The paper is not in the library."); }
  try {
    return bytesToBase64(await vscode.workspace.fs.readFile(vscode.Uri.file(createPaperFiles(paper.path, store.paths.join).pdf)));
  } catch {
    throw new Error(`No PDF of ${paper.title} on this device.`);
  }
}

/**
 * Writes a pasted image into figures/ beside the edited file, under the first free form of `name`.
 * @returns its project-relative path
 */
async function saveAsset(deps: SourceBridgeDeps, name: string, base64: string): Promise<{ path: string }> {
  const { projectRoot, uri } = deps;
  if (!projectRoot || !isSafeAssetName(name)) { throw new Error("outside the project"); }
  const bytes = base64ToBytes(base64);
  if (bytes.length > MAX_PASTED_IMAGE_BYTES) { throw new Error(`The image is larger than ${MAX_PASTED_IMAGE_BYTES / 1024 / 1024} MB.`); }
  const prefix = `${projectRoot.path.replace(/\/$/, "")}/`;
  if (!uri.path.startsWith(prefix)) { throw new Error("outside the project"); }
  const file = relativeSegments(uri.path.slice(prefix.length)).join("/");
  const { target: folder, segments } = resolveInProject(projectRoot, pastedAssetFolder(file));
  await vscode.workspace.fs.createDirectory(folder);
  const taken = new Set((await vscode.workspace.fs.readDirectory(folder)).map(([entry]) => entry));
  const free = firstFreeAssetName(name, taken);
  await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, free), bytes);
  return { path: [...segments, free].join("/") };
}

/**
 * Appends the record to the project's citations.json, then brings the cited paper into the bibliography; the bibliography
 * runs here only, so the page's refreshBibliography asks for nothing, and it runs even when the scope could not be written.
 */
async function saveCitationScope(deps: SourceBridgeDeps, record: CitationScopeRecord): Promise<void> {
  const { projectRoot, uri } = deps;
  try {
    if (!projectRoot) { throw new Error("outside the project"); }
    await appendCitationScope(citationsOf(deps).store, projectRoot.fsPath, record);
  } finally {
    await vscode.commands.executeCommand(UPDATE_BIBLIOGRAPHY_COMMAND, uri);
  }
}

/** The Notes panel's requests over the project's note files; the protocol has checked that every path is a note file under notes/. */
async function answerSourceNotes(notes: SourceBridgeDeps["projectNotes"], method: string, params: unknown): Promise<unknown> {
  if (method === "sourceNotesList") {
    if (!notes) { return []; }
    const paths = [...(await notes.store.list(notes.projectId)).map((entry) => entry.path), COMMENTS_PATH];
    const files = await Promise.all(paths.map(async (path) => ({ path, text: await notes.store.read(notes.projectId, path) })));
    return files.filter((file) => file.text !== null);
  }
  if (!notes) { throw new Error("This file is in no project, so its notes cannot be saved."); }
  const path = stringParam(params, "path");
  switch (method) {
    case "sourceNotesAdd": return await notes.store.addItem(notes.projectId, path, stringParam(params, "body"));
    case "sourceNotesEdit": await notes.store.editItem(notes.projectId, path, stringParam(params, "id"), stringParam(params, "body")); return undefined;
    default: await notes.store.removeItem(notes.projectId, path, stringParam(params, "id")); return undefined;
  }
}

function glossaryOf({ glossary }: SourceBridgeDeps): ProjectGlossary {
  if (!glossary) { throw new Error("This file is in no project, so it has no project glossary."); }
  return glossary;
}

/** The project glossary's requests; the protocol has rebuilt the action already. */
async function answerGlossary(deps: SourceBridgeDeps, method: string, params: unknown): Promise<unknown> {
  const glossary = glossaryOf(deps);
  switch (method) {
    case "projectGlossaryView": return await glossary.view();
    case "projectGlossaryAction": await glossary.act((params as { action: Parameters<ProjectGlossary["act"]>[0] }).action); return undefined;
    case "glossaryEntries": return await glossary.ownEntries();
    default: return await glossary.symbolTable();
  }
}

/** Answers one request of the page: the library, the notes, the project's files, comments, actions and the dictionaries. */
async function answer(deps: SourceBridgeDeps, method: string, params: unknown): Promise<unknown> {
  const { projectRoot, library, notes, openNotes, highlightsOf, openPaper } = deps;
  switch (method) {
    case "papers": return await library.listPapers();
    case "readNote": return await notes.read(stringParam(params, "paperId"));
    case "listProjectNotes": return await notes.listProjectNotes();
    case "sourceNotesList": case "sourceNotesAdd": case "sourceNotesEdit": case "sourceNotesRemove": return await answerSourceNotes(deps.projectNotes, method, params);
    case "readProjectNote": return await notes.readProjectNote(stringParam(params, "path"));
    case "listCitedPaperIds": return await notes.listCitedPaperIds();
    case "readPaperNote": return await notes.readPaperNote(stringParam(params, "paperId"));
    case "openNotes": openNotes(stringParam(params, "paperId")); return undefined;
    case "highlightsOf": return await highlightsOf?.(stringParam(params, "paperId")) ?? [];
    case "openPaper": openPaper?.(stringParam(params, "paperId"), optionalNumber(params, "page")); return undefined;
    case "pdfAssets": return citationsOf(deps).pdfAssets();
    case "paperPdf": return await paperPdf(deps, stringParam(params, "paperId"));
    case "citationScopes": return projectRoot ? await readCitationScopesOf(citationsOf(deps).store, projectRoot.fsPath, stringParam(params, "file")) : [];
    // The protocol's parser has checked the record already.
    case "saveCitationScope": await saveCitationScope(deps, (params as { record: CitationScopeRecord }).record); return undefined;
    case "saveAsset": return await saveAsset(deps, stringParam(params, "name"), stringParam(params, "base64"));
    case "importPaper": {
      if (!deps.importPaper) { throw new Error("not available: importPaper"); }
      return await deps.importPaper(stringParam(params, "input"));
    }
    case "readFile": return await readProjectFile(projectRoot, stringParam(params, "path"));
    case "listFiles": return await listFolder(projectRoot, params);
    case "listCodeFiles": return projectRoot ? await listWorkspaceCodeFiles(projectRoot) : [];
    case "readCodeFile": return await readCodeFile(projectRoot, stringParam(params, "path")) ?? null;
    case "openCodeFile": await openCodeFileAt(resolveCodeFile(projectRoot, stringParam(params, "path")), optionalNumber(params, "line")); return undefined;
    case "browseCodeFile": return projectRoot ? await browseCodeFile(projectRoot) ?? null : null;
    case "openFile": await openProjectFile(projectRoot, params); return undefined;
    case "addComment": await addComment(deps, params); return undefined;
    case "openComments": await vscode.commands.executeCommand("workbench.panel.comments.focus"); return undefined;
    case "runAction": await runAction(deps, params); return undefined;
    case "disableMathPreview": await disableMathPreview(); return undefined;
    case "disableSpelling": await disableSpelling(); return undefined;
    case "setSpelling": await setSpelling(params); return undefined;
    case "setTyping": await setTyping(deps, params); return undefined;
    case "setSelectionPopup": await setSelectionPopup(deps, params); return undefined;
    case "dictionaryList": return await dictionariesOf(deps).list();
    case "dictionaryRead": return await dictionariesOf(deps).read(stringParam(params, "tag"));
    case "dictionaryInstall": await dictionariesOf(deps).install(stringParam(params, "tag")); return undefined;
    case "userWords": return await dictionariesOf(deps).userWords();
    case "addUserWord": await dictionariesOf(deps).addUserWord(stringParam(params, "word")); return undefined;
    case "projectGlossaryView": case "projectGlossaryAction": case "glossaryEntries": case "symbolTableSource": return await answerGlossary(deps, method, params);
    default: throw new Error(`not available: ${method}`);
  }
}

export function createSourceBridges(deps: SourceBridgeDeps): SourceBridges {
  const { uri, comments, suggestions, reviewMode, logger } = deps;
  const outputs = createOutputBridge(deps.outputs);
  return {
    async handle(method, params) {
      try {
        return outputs.handles(method) ? await outputs.answer(method, params) : await answer(deps, method, params);
      } catch (error) {
        void logger.error(MODULE, error, { action: method });
        throw error;
      }
    },
    watchComments(post) {
      return comments?.subscribe(uri, (ranges) => post({ type: "comments", ranges })) ?? { dispose: () => undefined };
    },
    review: () => suggestions && reviewMode ? { mode: reviewMode.get(), author: suggestions.author() } : undefined,
    watchSuggestions(post) {
      const stop = suggestions?.suggestionsFor(uri).subscribe((list) => post({ type: "suggestions", suggestions: list }));
      return { dispose: () => stop?.() };
    },
    async receiveReview(message) {
      try {
        await applyReview(deps, message);
      } catch (error) {
        void logger.error(MODULE, error, { action: message.type });
      }
    },
    problems: () => problemsOf(uri),
    dispose: () => outputs.dispose(),
  };
}
