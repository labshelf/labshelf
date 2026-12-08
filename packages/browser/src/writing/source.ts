// Edits a source file from its title bar and tab: insertions and wrapping, symbol, table, image and citation actions, the shared-file modes and read-only notices.
import {
  IMAGE_EXTENSIONS, IMAGE_FOLDER, MATH_SYMBOLS, MAX_PASTED_IMAGE_BYTES,
  createFilledTableSnippet, createImageSnippet, deriveImageBaseFolder, deriveSymbolSource,
  findFreeImageName, firstFreeAssetName, formatError, isSafeAssetName, pastedAssetFolder, posixPathOps, readFileText, readShareIndexDocFiles,
  type ILogger, type LibraryFileSystem, type ProjectEntry,
} from "@labshelf/core";
import { pickQuickEntry, renderElement, renderIcon, showToast, type EditorTabAction, type IconName, type QuickPickEntry } from "@labshelf/core/dom";
import { runTableDialog, type SourceLanguage, type SourceToolbarButton, type SourceUpdates } from "@labshelf/core/sourceEditor";
import type { PageShare } from "../collab";
import type { TabContext } from "../libraryUi/editorArea";
import type { SourceEditorDeps } from "./session";
import type { NoteLinkActions } from "./noteLinks";
import type { CodeLinkActions } from "@labshelf/core/sourceEditor";
import type { ConsultKind } from "@labshelf/core";

// The text updates and the source language live in core; these keep the browser's import path.
export { deriveCodeMirrorTemplate, deriveSourceLanguage, type SourceLanguage, type SourceUpdates } from "@labshelf/core/sourceEditor";

/** Every symbol as a pick item, a category heading before its first one. */
export function listSymbolEntries(language: SourceLanguage): QuickPickEntry<string>[] {
  const entries: QuickPickEntry<string>[] = [];
  let category: string | undefined;
  for (const symbol of MATH_SYMBOLS) {
    if (symbol.category !== category) {
      category = symbol.category;
      entries.push({ kind: "separator", label: category });
    }
    const source = deriveSymbolSource(symbol, language);
    entries.push({ label: symbol.glyph, description: source, value: source });
  }
  return entries;
}

export async function addSymbol(edits: SourceUpdates, language: SourceLanguage): Promise<void> {
  const source = await pickQuickEntry(listSymbolEntries(language), { title: "Insert Symbol", placeholder: "Search by name, e.g. alpha or arrow" });
  if (source !== undefined) edits.insertText(source);
}

/** Opens the table dialog, where the size, the cells or a CSV are set, then inserts the table. */
export async function addTable(edits: SourceUpdates, language: SourceLanguage): Promise<void> {
  const table = await runTableDialog();
  if (table) edits.insertSnippet(createFilledTableSnippet(language, table));
}

const MODULE = "tabs.source";

export interface AddImageDeps {
  edits: SourceUpdates;
  language: SourceLanguage;
  entry: Extract<ProjectEntry, { kind: "ready" }>;
  /** The edited file, relative to the project folder. */
  path: string;
  fs: LibraryFileSystem;
  logger: ILogger;
}

// PLATFORM: browsers open the file dialog only from the user's click, so the input is clicked before any await.
function pickImage(language: SourceLanguage): Promise<File | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = IMAGE_EXTENSIONS[language].map((extension) => `.${extension}`).join(",");
    input.addEventListener("change", () => resolve(input.files?.[0]));
    input.addEventListener("cancel", () => resolve(undefined));
    input.click();
  });
}

async function copyIntoProject({ edits, language, entry, path, fs, logger }: AddImageDeps, file: File): Promise<void> {
  const { join, dirname, relative } = posixPathOps;
  const target = await findFreeImageName(posixPathOps, join(entry.folder, IMAGE_FOLDER), file.name, (candidate) => fs.exists(candidate));
  await fs.ensureDir(dirname(target));
  await fs.writeFile(target, new Uint8Array(await file.arrayBuffer()));
  void logger.log("INFO", MODULE, "copied an image into the project", { source: path, image: target });
  const base = deriveImageBaseFolder(language, entry.folder, entry.main, join(entry.folder, path), posixPathOps);
  edits.insertSnippet(createImageSnippet(language, relative(base, target)));
}

export async function addImage(insertion: AddImageDeps): Promise<void> {
  const file = await pickImage(insertion.language);
  if (!file) return;
  try {
    await copyIntoProject(insertion, file);
  } catch (error) {
    void insertion.logger.error(MODULE, error, { source: insertion.path, folder: insertion.entry.folder, action: "insertImage" });
    showToast(`Could not copy the image into the project: ${formatError(error)}`, "error");
  }
}

/**
 * Writes a pasted image into figures/ beside the project-relative `path`, under the first free form of `name`; a write the store
 * refuses (the trial store's limits among them) rejects with its own error, which the editor's toast shows.
 * @returns the image's project-relative path
 */
export async function savePastedImage(fs: LibraryFileSystem, entry: ProjectEntry, path: string, name: string, bytes: Uint8Array): Promise<string> {
  if (!isSafeAssetName(name)) throw new Error(`"${name}" is not a plain file name.`);
  if (bytes.length > MAX_PASTED_IMAGE_BYTES) throw new Error(`The image is larger than ${MAX_PASTED_IMAGE_BYTES / 1024 / 1024} MB.`);
  const folder = pastedAssetFolder(path);
  const full = posixPathOps.join(entry.folder, folder);
  await fs.ensureDir(full);
  const free = firstFreeAssetName(name, new Set(await fs.listDir(full)));
  await fs.writeFile(posixPathOps.join(full, free), bytes);
  return `${folder}/${free}`;
}

/** What the actions edit once the editor and its project have loaded. */
interface ActionTarget {
  edits: SourceUpdates;
  entry: ProjectEntry;
  /** The note-link commands of the editor; undefined when it has no notes to read. */
  noteLinks?: NoteLinkActions | undefined;
  /** The code-link commands of the editor; undefined when it has no code files to read. */
  codeLinks?: CodeLinkActions | undefined;
  /** Link output…, the popup of the editor; undefined when the editor has no project files to link into. */
  outputLinks?: { insert(): Promise<void> } | undefined;
  /** Cite from Library, the popup of the editor; undefined when the editor has no library to cite from. */
  citeFromLibrary?: (() => Promise<void>) | undefined;
  /** Opens the Consult chooser, on a kind when given; undefined without the page's live files, where the popups above stand in. */
  consult?: ((kind?: ConsultKind) => void) | undefined;
  /** Insert symbol table, Update and Show differences of the editor; undefined when the editor has no project glossary to build from (Typst never has one). */
  symbolTable?: { insert(): Promise<void> } | undefined;
  /** Opens the project Glossary panel in the tab's side area; undefined when the project has no folder to keep a glossary in. */
  openGlossary?: (() => void) | undefined;
}

export interface SourceActionDeps {
  projectId: string;
  path: string;
  language: SourceLanguage;
  fs: LibraryFileSystem;
  logger: ILogger;
  /** Undefined until the editor and project have loaded; an action that needs them then does nothing. */
  target(): ActionTarget | undefined;
  openHistory(): void;
  openSearch(): void;
}

export function createSourceActions({ path, language, fs, logger, target, openHistory, openSearch }: SourceActionDeps): EditorTabAction[] {
  const withEdits = (act: (edits: SourceUpdates) => void): (() => void) => () => {
    const current = target();
    if (current) act(current.edits);
  };
  const withNoteLinks = (act: (links: NoteLinkActions) => Promise<void>): (() => void) => () => {
    const links = target()?.noteLinks;
    if (links) void act(links);
  };
  return [
    { id: "history", icon: "history", label: "Show Project History", run: openHistory },
    { id: "insertSymbol", icon: "symbol-operator", label: "Insert Symbol", run: withEdits((edits) => void addSymbol(edits, language)) },
    { id: "insertTable", icon: "table", label: "Insert Table", run: withEdits((edits) => void addTable(edits, language)) },
    { id: "insertImage", icon: "file-media", label: "Insert Image", run: () => {
      const current = target();
      if (current?.entry.kind === "ready") void addImage({ edits: current.edits, language, entry: current.entry, path, fs, logger });
    } },
    { id: "searchInProject", icon: "search", label: "Search in Project", run: openSearch },
    // Consult is the one way in: its windows cite, list code and link outputs. Cite from Library and Insert code open it on their kind.
    { id: "consult", icon: "book", label: "Consult", run: () => {
      const current = target();
      if (current?.consult) current.consult(); else void current?.citeFromLibrary?.();
    } },
    { id: "citeFromLibrary", icon: "quote", label: "Cite from Library", overflow: true, run: () => {
      const current = target();
      if (current?.consult) current.consult("paper"); else void current?.citeFromLibrary?.();
    } },
    ...(language === "latex" ? [{ id: "indentDocument", icon: "indent", label: "Indent Document", run: withEdits((edits) => edits.indentDocument()) } satisfies EditorTabAction] : []),
    { id: "bold", icon: "bold", label: "Bold", overflow: true, run: withEdits((edits) => edits.wrap("bold")) },
    { id: "italic", icon: "italic", label: "Italic", overflow: true, run: withEdits((edits) => edits.wrap("italic")) },
    ...(language === "latex" ? [{ id: "insertFromNote", icon: "symbol-operator", label: "Insert from note", overflow: true, run: withNoteLinks((links) => links.insert()) } satisfies EditorTabAction] : []),
    { id: "insertCode", icon: "code", label: "Insert code", overflow: true, run: () => {
      const current = target();
      if (current?.consult) current.consult("code"); else if (current?.codeLinks) void current.codeLinks.insert();
    } },
    { id: "linkOutput", icon: "chart", label: "Link output", overflow: true, run: () => { const links = target()?.outputLinks; if (links) void links.insert(); } },
    // A symbol table is LaTeX only: Typst sources get the glossary panel but no table.
    ...(language === "latex" ? [{ id: "insertSymbolTable", icon: "sigma", label: "Insert symbol table", overflow: true, run: () => { const table = target()?.symbolTable; if (table) void table.insert(); } } satisfies EditorTabAction] : []),
    { id: "projectGlossary", icon: "book-open", label: "Project glossary", overflow: true, run: () => target()?.openGlossary?.() },
    { id: "updateFromNote", icon: "refresh", label: "Update from note", overflow: true, run: withNoteLinks((links) => links.update()) },
    { id: "showNoteDifferences", icon: "replace", label: "Show differences", overflow: true, run: withNoteLinks((links) => links.showDifferences()) },
  ];
}

/**
 * The ids of the actions the in-editor toolbar shows, in groups like the VS Code editor's: formatting, the inserts that type LaTeX
 * structure, the ones that bring in something from outside the file, then the project's tools; the other actions stay in the tab's menu.
 */
const TOOLBAR_GROUPS: readonly (readonly string[])[] = [
  ["bold", "italic"],
  ["insertSymbol", "insertTable", "insertImage"],
  ["consult"],
  ["searchInProject", "indentDocument", "history"],
];

/** Splits the source actions into the toolbar's button groups and the actions left for the tab strip. */
export function splitSourceActions(actions: readonly EditorTabAction[]): { toolbar: SourceToolbarButton[][]; tab: EditorTabAction[] } {
  const byId = new Map(actions.map((action) => [action.id, action]));
  const shown = new Set(TOOLBAR_GROUPS.flat());
  return {
    toolbar: TOOLBAR_GROUPS.map((ids) => ids.flatMap((id) => byId.get(id) ?? []).map(({ label, icon, run }) => ({ label, glyph: icon, run }))),
    tab: actions.filter((action) => !shown.has(action.id)),
  };
}

function readOnlyNotice(iconName: IconName, text: string, action: { label: string; icon: IconName; run: () => void }): HTMLElement {
  const button = renderElement("button", { type: "button", class: "ls-btn ls-button-soft", html: renderIcon(action.icon) }, action.label);
  button.addEventListener("click", () => { button.disabled = true; action.run(); });
  return renderElement("div", { class: "ls-source-notice", role: "status" },
    renderElement("span", { class: "ls-source-notice-icon", "aria-hidden": "true", html: renderIcon(iconName) }),
    renderElement("span", { class: "ls-source-notice-text" }, text),
    button);
}

export function renderUnresolvedNotice(retry: () => void): HTMLElement {
  return readOnlyNotice("cloud-off", "This shared file is not ready to edit. It stays read-only until sharing is ready.", { label: "Retry", icon: "refresh", run: retry });
}

export function renderObservingNotice(useHere: () => void): HTMLElement {
  return readOnlyNotice("external", "This shared project is open in another tab. This file is read-only here until you use it here or that tab closes.", { label: "Use here", icon: "target", run: useHere });
}


/** `observing` and `unresolved` keep a shared file out of local edits: a write outside the share would never reach the collaborators. */
export type SourceFileMode =
  | { kind: "local" }
  | { kind: "shared"; collab: NonNullable<SourceEditorDeps["collab"]> }
  | { kind: "observing"; shareId: string }
  | { kind: "unresolved" };

/** `retried`: the user asked to try again, which reconnects the share from its stored key. */
export async function readSourceFileMode(sharing: Pick<PageShare, "liveShare" | "shares">, entry: ProjectEntry, path: string, logger: ILogger, retried: boolean): Promise<SourceFileMode> {
  if (entry.kind !== "ready" || entry.settings.shared === undefined) return { kind: "local" };
  const context = { projectId: entry.settings.id, shareId: entry.settings.shared, path, note: "the file opens read-only until the share connects in this tab" };
  try {
    const live = await sharing.liveShare(entry, retried);
    if (live) {
      if (readShareIndexDocFiles(live.session.index).get(path)?.kind !== "text") {
        void logger.log("INFO", MODULE, "Kept a shared file read-only until its index entry arrives", context);
        return { kind: "unresolved" };
      }
      return { kind: "shared", collab: { text: readFileText(live.session.openDoc(path)), presence: live.presence, name: sharing.shares.name() } };
    }
    void logger.log("WARN", MODULE, "A shared file opened while its share is not connected in this tab", context);
  } catch (error) {
    void logger.error(MODULE, error, { action: "connect the share of a source file", ...context });
  }
  // CONTRACT: documents/contracts/collaboration.md#mirror-ownership
  if (sharing.shares.state(entry.settings.shared)?.kind === "observer") return { kind: "observing", shareId: entry.settings.shared };
  return { kind: "unresolved" };
}


interface TabFile { projectId: string; path: string }

export async function openSharedProjectHere(
  { logger, project }: TabContext, { projectId, path }: TabFile, observing: SourceFileMode, reopen: () => Promise<void>,
): Promise<void> {
  if (observing.kind !== "observing") return;
  void logger.log("INFO", MODULE, "taking a shared project over from another tab", { projectId, path, shareId: observing.shareId });
  // The share's state change remounts this tab once the takeover connects.
  await project().sharing.shares.takeOver(observing.shareId).catch((error: unknown) => {
    void logger.error(MODULE, error, { action: "take a shared project over from another tab", projectId, path, shareId: observing.shareId });
    showToast("Could not use the shared project here. Try again, or close the other tab.", "error");
    void reopen();
  });
}

/** A takeover in either direction flips the tab between running the share and observing it, so `remount` runs; returns the function that stops watching. */
export function mountOnTakeover(
  { project }: TabContext, current: () => { loaded: ProjectEntry | undefined; mode: SourceFileMode | undefined; disposed: boolean }, remount: () => void,
): () => void {
  return project().sharing.shares.onChange(() => {
    const { loaded, mode, disposed } = current();
    const shareId = loaded?.kind === "ready" ? loaded.settings.shared : mode?.kind === "observing" ? mode.shareId : undefined;
    if (shareId === undefined || disposed) return;
    const connected = project().sharing.shares.state(shareId)?.kind === "connected";
    if (connected !== (mode?.kind === "shared")) remount();
  });
}
