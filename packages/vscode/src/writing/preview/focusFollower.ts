// Keeps a project's inline build preview on the focused file's build root.
import type * as vscode from "vscode";

import { deriveRootFormat, type ProjectFormat } from "@labshelf/core";
import type { ActiveSource } from "../activeSource.js";
import { findOwningProject, type BuildRootOf, type ReadyProject, type WritingHost, type WritingProjects } from "../projects/index.js";
import { isDeckFile, readBuiltPdf } from "./builtPdf.js";
import { PREVIEW_LOG_MODULE, type BuildPreviews } from "./panel.js";

/** What the focus follower reads and drives. */
export interface FocusFollowerDeps {
  session: { readonly project: ReadyProject | undefined };
  projects: Pick<WritingProjects, "list" | "paths" | "data" | "fs">;
  buildRootOf: BuildRootOf;
  builders: Record<ProjectFormat, { request(projectFolder: string, root: string, trigger: "focus"): Promise<unknown> }>;
  previews: Pick<BuildPreviews, "showRoot" | "hasPreview">;
  host: Pick<WritingHost, "current">;
  /** The focused source editor, native or LabShelf; its changes are what the preview follows. */
  activeSource: Pick<ActiveSource, "onDidChange">;
}

/**
 * Keeps a project's inline preview on the PDF of the focused file's build root, building the root only when it has no PDF; a talk or poster is left alone, as its own workspace shows its PDF.
 * It follows the open project, and any project whose article tabs show a preview: the project's files can be opened without opening the project.
 */
export class FocusFollower implements vscode.Disposable {
  private readonly subscription: vscode.Disposable;

  constructor(private readonly deps: FocusFollowerDeps) {
    this.subscription = deps.activeSource.onDidChange((source) => {
      const uri = source?.uri;
      if (uri?.scheme === "file") { void this.follow(uri.fsPath); }
    });
  }

  /** Shows the PDF of the root the file belongs to; asks for a build only when that root has none. */
  async follow(file: string): Promise<void> {
    const { session, projects, previews } = this.deps;
    const project = findOwningProject(projects, file);
    if (!project?.main || (project.folder !== session.project?.folder && !previews.hasPreview(project.folder))) { return; }
    if (await isDeckFile(projects, file)) { return; }
    try {
      const root = await this.deps.buildRootOf(project.folder, project.main, file);
      const pdf = await readBuiltPdf(projects, project, root);
      if (pdf) {
        previews.showRoot(project, root, pdf);
        return;
      }
      const mainPdf = await readBuiltPdf(projects, project, project.main);
      if (mainPdf) { previews.showRoot(project, project.main, mainPdf); }
      void this.deps.host.current()?.logger.log("INFO", PREVIEW_LOG_MODULE, "Building the focused root", { projectFolder: project.folder, root });
      await this.deps.builders[deriveRootFormat(project.settings.format, root)].request(project.folder, root, "focus");
    } catch (error) {
      void this.deps.host.current()?.logger.error(PREVIEW_LOG_MODULE, error, { projectFolder: project.folder, file });
    }
  }

  dispose(): void {
    this.subscription.dispose();
  }
}
