// Finds the PDF a build root shows and tells talk and poster files from articles; both the build preview and the focus follower read them.
import { buildTypstPreviewPdf, deriveBuiltPdfPath, deriveRootFormat, isDeckFileCandidate, readDeckFileKind } from "@labshelf/core";
import type { ReadyProject, WritingProjects } from "../projects/index.js";

/** Finds the PDF the preview shows for a root: for LaTeX the one its last successful build left next to the root file, for Typst the last live compile; `undefined` when there is no root or it has not been built. */
export async function readBuiltPdf(projects: Pick<WritingProjects, "data" | "paths" | "fs">, project: ReadyProject | undefined, root: string | undefined): Promise<string | undefined> {
  if (!project || !root) { return undefined; }
  // INVARIANT: `root` is project-relative with "/" separators on every platform.
  const pdf = expectedPdf(projects, project, root);
  if (!pdf) { return undefined; }
  return await projects.fs.exists(pdf).then((found) => (found ? pdf : undefined), () => undefined);
}

/** The PDF a root builds to, whether or not it exists yet. */
export function expectedPdf(projects: Pick<WritingProjects, "data" | "paths">, project: ReadyProject, root: string): string | undefined {
  return deriveRootFormat(project.settings.format, root) === "typst"
    ? buildTypstPreviewPdf(project, root, projects.data, projects.paths)
    : deriveBuiltPdfPath(projects.paths, project, root);
}

/** Whether a file is a talk or poster, read from its content on disk; a file that cannot be read is not one. */
export async function isDeckFile(projects: Pick<WritingProjects, "fs">, file: string): Promise<boolean> {
  if (!isDeckFileCandidate(file)) { return false; }
  try {
    return readDeckFileKind(file, await projects.fs.readText(file)) !== undefined;
  } catch {
    return false;
  }
}
