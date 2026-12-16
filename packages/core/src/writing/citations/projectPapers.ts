/** Finds the papers of a project: the keys its sources cite, the papers its labshelf.yaml lists and those of its linked library folders. */

import type { PaperRecord } from "../../model/index.js";
import { deriveSourceMarkup, type ProjectReadContext, type OpenSources, type SourceMarkup } from "../project/index.js";
import { derivePapersByCiteKey, scanCiteKeys } from "./citeKeys.js";
import { DISK_ONLY, walkProjectSources } from "./projectSources.js";
import { listListedCiteKeys } from "./citeFromReader.js";
import { listFolderCiteKeys, type CitingProject } from "./papersSync.js";

/** Keys cited anywhere in the project's sources; hidden folders and node_modules are not sources. */
export async function listProjectCiteKeys(
  context: Pick<ProjectReadContext, "fs" | "paths">, folder: string, format: SourceMarkup, open: OpenSources = DISK_ONLY,
): Promise<string[]> {
  const keys = new Set<string>();
  for await (const source of walkProjectSources(context, folder, format, open)) {
    for (const key of scanCiteKeys(format, source.text)) { keys.add(key); }
  }
  return [...keys];
}

/** The cite keys of a project in the order labshelf.bib lists them: cited first, then the others. */
export interface ProjectKeys {
  cited: string[];
  /** Listed and folder keys that name a library paper; a key may also be cited. */
  others: string[];
}

export async function listProjectKeys(
  context: Pick<ProjectReadContext, "fs" | "paths">, project: Pick<CitingProject, "folder" | "settings">,
  papers: readonly PaperRecord[], open: OpenSources = DISK_ONLY,
): Promise<ProjectKeys> {
  const cited = await listProjectCiteKeys(context, project.folder, deriveSourceMarkup(project.settings), open);
  const listed = listListedCiteKeys(project.settings.papers, derivePapersByCiteKey(papers));
  return { cited, others: [...listed, ...listFolderCiteKeys(papers, project.settings.libraryFolders)] };
}

/**
 * The ids of the library papers of a project: those its sources cite in order of first appearance, then the listed ones
 * and those of its linked library folders. A paper cited and listed appears only in `cited`, and no id twice.
 */
export async function listProjectPaperIds(
  context: Pick<ProjectReadContext, "fs" | "paths">, project: Pick<CitingProject, "folder" | "settings">,
  papers: readonly PaperRecord[], open: OpenSources = DISK_ONLY,
): Promise<{ cited: string[]; others: string[] }> {
  const keys = await listProjectKeys(context, project, papers, open);
  const library = derivePapersByCiteKey(papers);
  const seen = new Set<string>();
  const idsOf = (list: readonly string[]): string[] => list.flatMap((key) => {
    const id = library.get(key)?.id;
    if (id === undefined || seen.has(id)) { return []; }
    seen.add(id);
    return [id];
  });
  const cited = idsOf(keys.cited);
  return { cited, others: idsOf(keys.others) };
}
