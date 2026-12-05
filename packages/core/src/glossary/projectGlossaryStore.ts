// Stores the project glossary, .labshelf/glossary.json under a writing project's folder, shared with coauthors.
// CONTRACT: documents/contracts/library-format.md#project-folder-labshelf
import { createGlossaryFileStore } from "./paperGlossaryStore.js";

/** The project glossary, relative (POSIX) to the project folder; collab/sharedFiles.ts lists it among the shared tool files. */
export const PROJECT_GLOSSARY_PATH = ".labshelf/glossary.json";

/** Joins the glossary path to a project root with the root's own separator (a Windows root without "/" uses "\\"). */
function projectGlossaryPath(root: string): string {
  const sep = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  const base = root.endsWith(sep) ? root.slice(0, -1) : root;
  return [base, ...PROJECT_GLOSSARY_PATH.split("/")].join(sep);
}

/** The project glossary store, keyed by project root. */
export function createProjectGlossaryStore(deps: import("./paperGlossaryStore.js").GlossaryFileDeps): import("./paperGlossaryStore.js").GlossaryStore<string> {
  return createGlossaryFileStore(deps, async (root) => projectGlossaryPath(root), (root) => `Project ${root} has no folder.`);
}
