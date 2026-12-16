// The file port of the project notes store: a project's `notes/*.qmd` files on the project disk, and every .qmd of a notebook project.
import { listProjectFiles, type IProjectNoteFiles, type ReadyProject } from "@labshelf/core";
import type { WritingProjects } from "./session.js";

const NOTES_DIR = "notes";

export function createProjectNoteFiles(projects: Pick<WritingProjects, "fs" | "paths" | "list">): IProjectNoteFiles {
  const { fs, paths } = projects;
  const projectOf = (projectId: string): ReadyProject => {
    const project = projects.list().find((entry): entry is ReadyProject => entry.kind === "ready" && entry.settings.id === projectId);
    if (project === undefined) { throw new Error(`No open project has the id ${projectId}`); }
    return project;
  };
  const folderOf = (projectId: string): string => projectOf(projectId).folder;
  return {
    // Recursive, since a source's note file keeps the source's folders (`notes/chapters/intro.tex.qmd`).
    async list(projectId) {
      if (projectOf(projectId).settings.kind === "notebook") { return listProjectFiles({ fs, paths }, folderOf(projectId)); }
      const walk = async (relative: string): Promise<string[]> => {
        const dir = paths.join(folderOf(projectId), relative);
        if (!(await fs.exists(dir))) { return []; }
        const found: string[] = [];
        for (const name of await fs.listDir(dir)) {
          if (name.startsWith(".")) { continue; }
          const path = `${relative}/${name}`;
          if (name.endsWith(".qmd")) { found.push(path); } else if ((await fs.stat(paths.join(dir, name)))?.isDirectory) { found.push(...await walk(path)); }
        }
        return found;
      };
      return walk(NOTES_DIR);
    },
    async read(projectId, path) {
      const file = paths.join(folderOf(projectId), path);
      return (await fs.exists(file)) ? await fs.readText(file) : null;
    },
    async write(projectId, path, text) {
      const file = paths.join(folderOf(projectId), path);
      await fs.ensureDir(paths.dirname(file));
      await fs.writeText(file, text);
    },
  };
}
