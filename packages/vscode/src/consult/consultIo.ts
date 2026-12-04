// The VS Code ConsultIo a source editor panel answers its consult window with: the library's papers, their marks and notes, the writing projects' files and the workspace's code.
import * as vscode from "vscode";
import { createPaperFiles, serializeItemFile, type Annotation, type ConsultIo, type ConsultRef, type ItemFile, type PaperRecord, type ReadyProject } from "@labshelf/core";
import type { WritingProjects } from "../writing/projects/index.js";
import { browseCodeFile, listWorkspaceCodeFiles, resolveCodeFile } from "../writing/codeSource.js";
import { paperPdf } from "../writing/sourceEditor/bridges.js";

export interface VscodeConsultDeps {
  library: { listPapers(): Promise<PaperRecord[]> };
  projects: Pick<WritingProjects, "list" | "paths"> & { data: Pick<WritingProjects["data"], "listProjectFiles"> };
  /** A paper's highlights; without it a paper shows no marks. */
  highlightsOf?: ((paperId: string) => Promise<Annotation[]>) | undefined;
  /** The papers' notes: the store answers the parsed file, a plain reader its text. */
  paperNotes: { read(paperId: string): Promise<ItemFile | string> };
  /** The asking panel's project folder; absent for a reader or a file in no project, whose code then lists from the first workspace folder. */
  projectFolder?: string | undefined;
}

/**
 * The folder a consult's code paths are relative to: the panel's project, else the first workspace folder (a reader has no project), else none,
 * which lists no code and offers no Browse….
 */
export function deriveConsultCodeRoot(projectFolder: string | undefined): vscode.Uri | undefined {
  if (projectFolder !== undefined) return vscode.Uri.file(projectFolder);
  return vscode.workspace.workspaceFolders?.[0]?.uri;
}

/** A file a consult window names, with the path its init shows. */
export interface ConsultTarget { uri: vscode.Uri; path: string }

const isUnsafePath = (path: string): boolean =>
  path === "" || path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:/.test(path) || path.split(/[\\/]/).includes("..");

/** The file behind a consult window's text ref (a manuscript or project note, a paper's notes, a code file); throws for a paper or a picked file. */
export async function resolveConsultTarget(
  deps: { projects: Pick<WritingProjects, "list" | "paths">; library: { listPapers(): Promise<PaperRecord[]> }; projectFolder?: string | undefined },
  ref: ConsultRef,
): Promise<ConsultTarget> {
  switch (ref.kind) {
    case "manuscript":
    case "projectNote": {
      if (isUnsafePath(ref.path)) { throw new Error(`${ref.path} is not a path inside the project.`); }
      const project = deps.projects.list().find((entry): entry is ReadyProject => entry.kind === "ready" && entry.settings.id === ref.projectId);
      if (!project) { throw new Error("The project is not open in this workspace."); }
      return { uri: vscode.Uri.file(deps.projects.paths.join(project.folder, ...ref.path.split("/"))), path: ref.path };
    }
    case "paperNotes": {
      const paper = (await deps.library.listPapers()).find((listed) => listed.id === ref.paperId);
      if (!paper) { throw new Error("The paper is not in the library."); }
      return { uri: vscode.Uri.file(createPaperFiles(paper.path, deps.projects.paths.join).notes), path: `${paper.title} notes.qmd` };
    }
    case "code":
      return { uri: resolveCodeFile(deriveConsultCodeRoot(deps.projectFolder), ref.path), path: ref.path };
    default:
      throw new Error("This file is not opened as text.");
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(file));
    return true;
  } catch {
    return false;
  }
}

export function createVscodeConsultIo(deps: VscodeConsultDeps): ConsultIo {
  const { library, projects, paperNotes, projectFolder } = deps;
  const projectRoot = deriveConsultCodeRoot(projectFolder);
  const listFiles = (project: ReadyProject): Promise<string[]> => projects.data.listProjectFiles(project.folder);
  const io: ConsultIo = {
    listPapers: () => library.listPapers(),
    paperPdfBase64: (paper) => paperPdf({ library, citations: { store: { paths: projects.paths } } }, paper.id),
    annotationsOf: async (paperId) => (await deps.highlightsOf?.(paperId)) ?? [],
    async paperNotesText(paperId) {
      const notes = await paperNotes.read(paperId);
      const text = typeof notes === "string" ? notes : serializeItemFile(notes);
      return text === "" ? null : text;
    },
    async paperIdsWithNotes() {
      const papers = await library.listPapers();
      const found = await Promise.all(papers.map((paper) => exists(createPaperFiles(paper.path, projects.paths.join).notes)));
      return papers.filter((_, index) => found[index]).map((paper) => paper.id);
    },
    projects: async () => projects.list().filter((entry): entry is ReadyProject => entry.kind === "ready"),
    listFiles,
    projectNotes: async (project) => (await listFiles(project)).filter((file) => file.toLowerCase().endsWith(".qmd")),
    listCodeFiles: async () => (projectRoot ? listWorkspaceCodeFiles(projectRoot) : []),
    // Open shows the window's file in a full editor tab, and a paper in the PDF reader.
    async open(ref) {
      if (ref.kind === "paper") { await vscode.commands.executeCommand("labshelf.openPaperPdf", ref.paperId); return; }
      await vscode.commands.executeCommand("vscode.open", (await resolveConsultTarget({ projects, library, projectFolder }, ref)).uri);
    },
  };
  if (projectRoot) {
    io.browse = async () => {
      // The dialog names consulting: the file opens in a window and nothing is pasted.
      const path = await browseCodeFile(projectRoot, { title: "Consult a file", openLabel: "Consult" });
      return path === undefined ? null : { path, name: path.slice(path.lastIndexOf("/") + 1) };
    };
  }
  return io;
}
