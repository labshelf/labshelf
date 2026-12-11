// The extension host's side of the talk and poster workspace in the LabShelf Editor: pdf.js assets, the built PDF of the file's root,
// builds and their state with the build's page map, writes of included files, an image pick and Export PDF.
import * as vscode from "vscode";

import {
  POSTER_PDF_CHOICES, TALK_PDF_CHOICES, addPrintMarks, bytesToBase64, checkRelativePath, deckExportFileName, deckExportName, describeSourceDeck, formatError, isInside, keepDeckExportFolder, lastDeckExportFolder, keepDeckPageMap, lastDeckPageMap, layoutTalkPdf, readSourceDeckKind, readTalkPages, sourceDeckGraphics,
  type DeckOverflowMark, type DeckPageMap, type FinishedBuild, type ILogger, type PrintMarksOptions, type ReadyProject, type TalkPdfLayout, type TalkPdfNotes,
} from "@labshelf/core";
import type { PdfjsLocator } from "../../reader/index.js";
import { announceExported } from "../../ui/index.js";
import { openSourceAt } from "../openSourceAt.js";
import { readBuiltPdf } from "../preview/index.js";
import { findOwningProject, type WritingProjects } from "../projects/index.js";
import { copyImageIntoFolder } from "./deckImageCopy.js";
import type { DeckKitsHandler, WireKitImage } from "./deckKits.js";
import type { StylePreviewHandler } from "./stylePreviewTypes.js";

/** What the workspace reaches beyond its file; given once the writing view registers its builds. */
export interface DeckWorkspaceServices {
  projects: Pick<WritingProjects, "list" | "paths" | "data" | "fs">;
  logger: ILogger;
  recompile(folder: string, root: string): Promise<unknown>;
  locatePdfjs?: PdfjsLocator;
  /** What the Style panel's build copies compile with; absent, the panel shows swatches. */
  stylePreview?: StylePreviewHandler;
  /** The library's deck Kits, shared with the HTML deck editor; absent, the kits requests reject. */
  kits?: DeckKitsHandler;
  /** Reads the page map a root's last full build left in its build folder; absent, only this session's maps link pages. */
  readPageMap?(project: ReadyProject, root: string): Promise<DeckPageMap | undefined>;
}

const MODULE = "writing/deckWorkspace";

/** The workspace's DeckBuildState, restated so this node-side file does not load the DOM deck workspace. */
type BuildState = { state: "none" | "building" | "succeeded" | "failed"; errors: number; overflow?: DeckOverflowMark[]; pageMap?: DeckPageMap; problems?: BuildStateProblem[] };
/** The workspace's DeckBuildProblem: `file` relative to the project folder, absent for the root itself. */
interface BuildStateProblem { file?: string; line?: number; severity: "error" | "warning"; message: string; hint?: string }
interface BuildEvent { folder: string; root: string; state: BuildState }

let services: DeckWorkspaceServices | undefined;
const buildEvents = new vscode.EventEmitter<BuildEvent>();
const lastStates = new Map<string, BuildState>();
/** One root of one project folder, as the build state map keys it. */
const keyOf = (folder: string, root: string): string => `${folder}\n${root}`;

/** Gives the workspace its services; returns the disposable that takes them back. */
export function provideDeckWorkspace(next: DeckWorkspaceServices): vscode.Disposable {
  services = next;
  return new vscode.Disposable(() => { if (services === next) { services = undefined; } });
}

/** The kits handler the writing view provided, for the HTML deck editor that shares it. */
export function deckWorkspaceKits(): DeckKitsHandler | undefined {
  return services?.kits;
}

/** The build listener half the writing view calls, so open workspaces show the state of their root's builds. */
export const deckWorkspaceBuilds = {
  building(folder: string, root: string): void {
    const state: BuildState = { state: "building", errors: 0 };
    lastStates.set(keyOf(folder, root), state);
    buildEvents.fire({ folder, root, state });
  },
  finished(project: ReadyProject, root: string, result: FinishedBuild): void {
    const errors = result.status === "failed" ? result.problems.filter((problem) => problem.severity === "error").length : 0;
    const pageMap = "pageMap" in result ? result.pageMap : undefined;
    // A failed or preview build leaves the last full build's map in place for Present and handouts.
    if (pageMap) keepDeckPageMap(project.folder, root, pageMap);
    const state: BuildState = { state: result.status === "failed" ? "failed" : "succeeded", errors, overflow: overflowMarks(project.folder, result), ...(pageMap && { pageMap }), problems: deckProblems(project.folder, root, result) };
    lastStates.set(keyOf(project.folder, root), state);
    buildEvents.fire({ folder: project.folder, root, state });
  },
};

/** The located Overfull \\vbox problems of a build, with their files relative to the project folder ('/' separated). */
function overflowMarks(folder: string, result: FinishedBuild): DeckOverflowMark[] {
  const paths = services?.projects.paths;
  if (!paths) return [];
  return result.problems.flatMap((problem) => (problem.kind === "overfullPage" && problem.line !== undefined && isInside(paths, folder, problem.file)
    ? [{ file: paths.relative(folder, problem.file).split(paths.sep).join("/"), line: problem.line }] : []));
}

/**
 * The build's errors and warnings as the workspace lists them (the same problems the Problems view gets), with their files relative to
 * the project folder ('/' separated). The root's own carry no file; one in a file outside the project carries neither file nor line.
 */
function deckProblems(folder: string, root: string, result: Pick<FinishedBuild, "problems">): BuildStateProblem[] {
  const paths = services?.projects.paths;
  return result.problems.flatMap((problem) => {
    if (problem.severity !== "error" && problem.severity !== "warning") return [];
    const inside = paths !== undefined && isInside(paths, folder, problem.file);
    const file = inside ? paths.relative(folder, problem.file).split(paths.sep).join("/") : undefined;
    return [{
      severity: problem.severity, message: problem.message, ...(problem.hint !== undefined && { hint: problem.hint }),
      ...(file !== undefined && file !== root && { file }), ...(inside && problem.line !== undefined && { line: problem.line }),
    }];
  });
}

/** Whether the document is a talk or poster source the workspace opens. */
export function isDeckSource(document: vscode.TextDocument): boolean {
  return document.uri.scheme === "file" && readSourceDeckKind(document.uri.path, document.getText()) !== undefined;
}

/** The pdf.js install the writing view located, for every LabShelf Editor page; null before it registers or without pdf.js. */
export function currentPdfjs(): ReturnType<PdfjsLocator> {
  return services?.locatePdfjs?.() ?? null;
}

const stringOf = (params: unknown, key: string): string | undefined => {
  const value = (params as Record<string, unknown> | null)?.[key];
  return typeof value === "string" ? value : undefined;
};

/** The file of a project-relative posix path; a path that leaves the project throws. */
function insideProject(folder: string, path: string): vscode.Uri {
  if (checkRelativePath(path) !== undefined) throw new Error("outside the project");
  return vscode.Uri.joinPath(vscode.Uri.file(folder), ...path.split("/"));
}

/** Replaces a project file's whole text through a workspace edit, so an open editor of it stays in sync, then saves it. */
async function writeProjectFile(target: vscode.Uri, text: string): Promise<void> {
  const key = target.toString();
  const document = vscode.workspace.textDocuments.find((open) => open.uri.toString() === key) ?? await vscode.workspace.openTextDocument(target);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(target, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), text);
  if (!await vscode.workspace.applyEdit(edit)) throw new Error(`Could not write ${target.fsPath}.`);
  if (!await document.save()) throw new Error(`Could not save ${target.fsPath}.`);
}

export interface DeckWorkspaceBridge {
  /** Answers a workspace request; undefined when `method` is not one. */
  handle(method: string, params: unknown): Promise<unknown> | undefined;
  /**
   * Posts the root's build state now and on each change, and the cursor of every other file of the project a VS Code editor moves
   * (project-relative posix path, 1-based line), so Split selects the slide under it.
   */
  watch(post: (message: DeckWorkspaceMessage) => void): vscode.Disposable;
}

type DeckWorkspaceMessage =
  | { type: "deckBuild" } & BuildState
  | { type: "deckCursor"; path: string; line: number };

interface LocatedDeck { project: ReadyProject; root: string; services: DeckWorkspaceServices }

/** The deck of one panel's file: its owning project and root, and its built PDF. */
interface PanelDeck {
  file: string;
  located(): LocatedDeck;
  pdfPath(): Promise<string | undefined>;
}

function panelDeckOf(document: vscode.TextDocument): PanelDeck {
  const file = document.uri.fsPath;
  const located = (): LocatedDeck => {
    if (!services) throw new Error("builds are not ready");
    const project = findOwningProject(services.projects, file);
    if (!project) throw new Error("This file is not in a writing project.");
    const root = services.projects.paths.relative(project.folder, file).split(services.projects.paths.sep).join("/");
    return { project, root, services };
  };
  const pdfPath = async (): Promise<string | undefined> => { const { project, root, services: s } = located(); return await readBuiltPdf(s.projects, project, root); };
  return { file, located, pdfPath };
}

/** The map of the root's last full build: the one kept this session, else the one its build folder holds; none when unreadable. */
async function lastPageMap(deck: PanelDeck): Promise<DeckPageMap | undefined> {
  try {
    const { project, root, services: s } = deck.located();
    return lastDeckPageMap(project.folder, root) ?? await s.readPageMap?.(project, root);
  } catch {
    return undefined;
  }
}

type Answers = Record<string, (params: unknown) => Promise<unknown>>;

/** The built PDF and the build request of a panel; the pdf.js assets are the bridges' pdfAssets, which every page has. */
function buildAnswers({ located, pdfPath }: PanelDeck): Answers {
  return {
    deckPdf: async () => {
      const path = await pdfPath();
      return path ? bytesToBase64(await vscode.workspace.fs.readFile(vscode.Uri.file(path))) : null;
    },
    deckBuild: async () => {
      const { project, root, services: s } = located();
      await s.recompile(project.folder, root);
      return null;
    },
  };
}

/** The file writes and image picks of a panel. */
function fileAnswers(document: vscode.TextDocument, { file, located }: PanelDeck): Answers {
  return {
    writeFile: async (params) => {
      const path = stringOf(params, "path"); const text = stringOf(params, "text");
      if (path === undefined || text === undefined) throw new Error("missing path or text");
      await writeProjectFile(insideProject(located().project.folder, path), text);
      return null;
    },
    // Open file of an included slide: in the group beside the talk's, so the talk's tab stays open and visible.
    deckOpenFile: async (params) => {
      const path = stringOf(params, "path");
      if (path === undefined) throw new Error("missing path");
      const line = (params as { line?: unknown } | null)?.line;
      await openSourceAt(insideProject(located().project.folder, path), typeof line === "number" ? line : undefined, { viewColumn: vscode.ViewColumn.Beside });
      return null;
    },
    // The dialog's filter can be bypassed, so the format's rule is checked on what was picked.
    deckPickImage: async () => {
      const { project } = located();
      const rule = sourceDeckGraphics(file);
      const picked = await vscode.window.showOpenDialog({ defaultUri: vscode.Uri.file(project.folder), canSelectMany: false, openLabel: "Use image", filters: { Images: [...rule.extensions] } });
      if (!picked?.[0]) return null;
      if (!rule.accepts(picked[0].fsPath)) { void vscode.window.showWarningMessage(rule.refusal(picked[0].fsPath)); return null; }
      return await placeImage(document, file, located(), picked[0]);
    },
    // An image dropped from the Explorer or the desktop: the first file uri the format can include; when none is, a warning names the first file.
    deckDropImage: async (params) => {
      const uris = (params as { uris?: unknown } | null)?.uris;
      if (!Array.isArray(uris)) return null;
      const rule = sourceDeckGraphics(file);
      const dropped = uris.flatMap((raw) => (typeof raw === "string" ? [vscode.Uri.parse(raw)] : [])).filter((uri) => uri.scheme === "file");
      const image = dropped.find((uri) => rule.accepts(uri.fsPath));
      if (image) return await placeImage(document, file, located(), image);
      if (dropped[0]) void vscode.window.showWarningMessage(rule.refusal(dropped[0].fsPath));
      return null;
    },
  };
}

/**
 * The path a figure of `image` gets in the deck's source, relative to the deck file's folder: the file's own when it is in the project;
 * a file from elsewhere is copied into figures/ beside the deck file first, so the source builds on another machine too.
 */
async function placeImage(document: vscode.TextDocument, file: string, { project, services: s }: LocatedDeck, image: vscode.Uri): Promise<string> {
  const { paths } = s.projects;
  if (isInside(paths, project.folder, image.fsPath)) return paths.relative(paths.dirname(file), image.fsPath).split(paths.sep).join("/");
  return `figures/${await copyImageIntoFolder(image, vscode.Uri.joinPath(document.uri, "..", "figures"))}`;
}

/** Export PDF and the Style panel's preview build of a panel. */
function exportAnswers(document: vscode.TextDocument, deck: PanelDeck): Answers {
  const { file, located, pdfPath } = deck;
  const exportPdf = async (): Promise<null> => {
    const path = await pdfPath();
    if (!path) { void vscode.window.showInformationMessage("Build the file first, then export its PDF."); return null; }
    let marks: PrintMarksOptions | null = null;
    let talk: { layout: TalkPdfLayout; notes: TalkPdfNotes } | null = null;
    const format = file.endsWith(".typ") ? "typst" : "latex";
    const text = document.getText();
    const kind = readSourceDeckKind(file, text);
    if (kind === "poster") {
      const items = POSTER_PDF_CHOICES.map((choice) => ({ label: choice.label, detail: choice.detail, marks: choice.marks }));
      const picked = await vscode.window.showQuickPick(items, { title: "Export poster PDF" });
      if (!picked) return null;
      marks = picked.marks;
    } else if (kind === "talk") {
      const items = TALK_PDF_CHOICES.map((choice) => ({ label: choice.label, detail: choice.detail, layout: choice.layout }));
      const picked = await vscode.window.showQuickPick(items, { title: "Export talk PDF" });
      if (!picked) return null;
      const { root } = located();
      const source = describeSourceDeck(format, root, text);
      // Without the build's page map no page is placed: the notes stay off the pages rather than land on the wrong ones.
      const pages = readTalkPages(await lastPageMap(deck), root, text) ?? { slideOfPage: [] };
      if (picked.layout) talk = { layout: picked.layout, notes: { notes: source?.notes ?? [], ...pages, format } };
    }
    // The default is the variant's own name beside the main file (or where this deck's last export went), never the build's PDF.
    const { paths } = located().services.projects;
    const fileName = deckExportFileName(deckExportName(file), { format: "pdf", layout: talk?.layout, marks });
    const folder = vscode.Uri.file(lastDeckExportFolder(file) ?? paths.dirname(file));
    const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.joinPath(folder, fileName), filters: { PDF: ["pdf"] }, saveLabel: "Export PDF" });
    if (!target) return null;
    if (target.fsPath === path) throw new Error("The build's own PDF cannot be the export; choose another name.");
    keepDeckExportFolder(file, paths.dirname(target.fsPath));
    if (marks || talk) {
      const built = await vscode.workspace.fs.readFile(vscode.Uri.file(path));
      await vscode.workspace.fs.writeFile(target, talk ? await layoutTalkPdf(built, talk.layout, talk.notes) : await addPrintMarks(built, marks!));
    } else await vscode.workspace.fs.copy(vscode.Uri.file(path), target, { overwrite: true });
    announceExported(target);
    return null;
  };
  return {
    deckExportPdf: () => exportPdf().catch((error: unknown) => {
      void vscode.window.showErrorMessage(`Export failed: ${formatError(error)}`);
      throw error;
    }),
    deckStylePreview: async (params) => {
      const { project, root } = located();
      const text = (params as { text?: unknown } | null)?.text;
      const key = (params as { key?: unknown } | null)?.key;
      const from = (params as { path?: unknown } | null)?.path;
      const stylePreview = services?.stylePreview;
      if (!stylePreview || typeof text !== "string" || typeof key !== "string") return null;
      const pdf = await stylePreview({ project, root, path: typeof from === "string" ? from : file, text, key });
      return pdf ?? null;
    },
  };
}

/** The library's Kits and the Problems view; Kits belong to the library, not the project, so their answers never call located(). */
function kitsAnswers(): Answers {
  const kits = (): DeckKitsHandler => {
    if (!services?.kits) throw new Error("Kits are not available.");
    return services.kits;
  };
  return {
    deckKits: async () => await kits().list(),
    deckSaveKit: async (params) => {
      const { kit, logo } = (params ?? {}) as { kit?: unknown; logo?: WireKitImage };
      return await kits().save(kit, logo);
    },
    deckPickKitImage: async () => await kits().pickImage(),
    showProblems: async () => { await vscode.commands.executeCommand("workbench.actions.view.problems"); return null; },
  };
}

/** Present from the workspace: the talk's Present command, starting at the page selected there (the presenter steps by page, 0-based). */
function presentAnswers(document: vscode.TextDocument): Answers {
  return {
    deckPresent: async (params) => {
      const page = (params as { page?: unknown } | null)?.page;
      await vscode.commands.executeCommand("labshelf.decks.present", document.uri, typeof page === "number" && Number.isInteger(page) && page >= 1 ? { slide: page - 1 } : undefined);
      return null;
    },
  };
}

/** The workspace requests a panel answers, by method. */
function deckAnswers(document: vscode.TextDocument, deck: PanelDeck): Answers {
  return { ...buildAnswers(deck),...fileAnswers(document, deck), ...exportAnswers(document, deck), ...kitsAnswers(), ...presentAnswers(document) };
}

/** The bridge of one LabShelf Editor panel on `document`; a failed request is logged, as the page drops the errors of its background requests. */
export function createDeckWorkspaceBridge(document: vscode.TextDocument, logger: ILogger): DeckWorkspaceBridge {
  const deck = panelDeckOf(document);
  const answers = deckAnswers(document, deck);
  /** The project-relative posix path of another file of this file's project; undefined for this file, a file outside the project, or before builds are ready. */
  const projectPathOf = (other: vscode.TextDocument): string | undefined => {
    if (other.uri.scheme !== "file" || other.uri.toString() === document.uri.toString() || !services) return undefined;
    const project = findOwningProject(services.projects, deck.file);
    const { paths } = services.projects;
    if (!project || !isInside(paths, project.folder, other.uri.fsPath)) return undefined;
    const path = paths.relative(project.folder, other.uri.fsPath).split(paths.sep).join("/");
    return checkRelativePath(path) === undefined ? path : undefined;
  };
  return {
    handle: (method, params) => answers[method]?.(params).catch((error: unknown) => {
      void logger.error(MODULE, error, { action: method, file: deck.file });
      throw error;
    }),
    watch(post) {
      let current: { folder: string; root: string } | undefined;
      try { const { project, root } = deck.located(); current = { folder: project.folder, root }; } catch { current = undefined; }
      const send = (state: BuildState): void => post({ type: "deckBuild", ...state });
      // The first state carries the last full build's map, so a PDF built before this panel opened is linked too.
      let built = false;
      if (current) {
        const last = lastStates.get(keyOf(current.folder, current.root)) ?? { state: "none", errors: 0 };
        void lastPageMap(deck).then((pageMap) => { if (!built) send(pageMap ? { ...last, pageMap } : last); });
      }
      const builds = buildEvents.event((event) => { if (current && event.folder === current.folder && event.root === current.root) { built = true; send(event.state); } });
      const cursors = vscode.window.onDidChangeTextEditorSelection((event) => {
        const path = projectPathOf(event.textEditor.document);
        const head = event.selections[0]?.active;
        if (path !== undefined && head) post({ type: "deckCursor", path, line: head.line + 1 });
      });
      return vscode.Disposable.from(builds, cursors);
    },
  };
}
