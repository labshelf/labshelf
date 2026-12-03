/** Plans a migration without writing anything: which items are new, already held, attach a PDF to a held paper or have a problem, and the 'From …' folder tree they go to. */
import { extractDoi, normalizeArxivIdentifier } from "../../import/identifiers/index.js";
import { deriveSurname, findInLibrary } from "../../import/samePaper.js";
import { normalizeTags, normalizeTitleForMatch } from "../../library/index.js";
import type { PaperRecord } from "../../model/index.js";
import type { MigrationCollection, MigrationItem, MigrationLibrary } from "../model.js";
import { deriveRootFolderName, deriveSafeFolderName, deriveUniqueName } from "./folderNames.js";

export type PlannedState = "new" | "held" | "attach-pdf" | "problem";

export interface PlannedItem { itemKey: string; title: string; state: PlannedState; folder: string; tags: string[]; heldPaperId?: string | undefined; pdfPath?: string | undefined; problem?: string | undefined }

export interface MigrationPlan { rootFolder: string; folders: string[]; items: PlannedItem[]; counts: { new: number; held: number; attachPdf: number; withoutPdf: number; problems: number } }

interface PlannedCollection { path: string; tag: string; order: number }

/** Walks the tree depth-first in source order; each collection gets its folder path (safe, unique among siblings) and its tag name. */
function planCollections(tree: readonly MigrationCollection[], rootFolder: string): { byKey: Map<string, PlannedCollection>; folders: string[] } {
  const byKey = new Map<string, PlannedCollection>();
  const folders = [rootFolder];
  const walk = (nodes: readonly MigrationCollection[], parentPath: string, parentTag: string): void => {
    const siblings = new Set<string>();
    for (const node of nodes) {
      const name = deriveUniqueName(deriveSafeFolderName(node.name), siblings);
      siblings.add(name.toLowerCase());
      const path = `${parentPath}/${name}`;
      const tag = parentTag ? `${parentTag} / ${node.name}` : node.name;
      folders.push(path);
      if (!byKey.has(node.key)) byKey.set(node.key, { path, tag, order: folders.length });
      walk(node.children, path, tag);
    }
  };
  walk(tree, rootFolder, "");
  return { byKey, folders };
}

function isPdf(attachment: MigrationItem["attachments"][number]): boolean {
  return attachment.mime.toLowerCase() === "application/pdf" || /\.pdf$/i.test(attachment.sourcePath);
}

/** The DOI in lower case; a malformed one (short registrant) is kept as typed, minus any resolver prefix. */
function normalizeDoi(raw: string | undefined): string | undefined {
  const text = raw?.trim();
  return text ? (extractDoi(text) ?? text.replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, "")).toLowerCase() : undefined;
}

/** The papers an item can match: the live library papers, then the earlier new items of the same import. */
function createMatcher(papers: readonly PaperRecord[]) {
  const candidates: PaperRecord[] = [];
  const byTitle = new Map<string, PaperRecord[]>();
  const fromImport = new Set<PaperRecord>();
  const add = (record: PaperRecord): void => {
    candidates.push(record);
    const key = normalizeTitleForMatch(record.title);
    if (key) byTitle.set(key, [...(byTitle.get(key) ?? []), record]);
  };
  for (const paper of papers) if (!paper.trashedAt) add(paper);

  const queryOf = (item: MigrationItem) => ({
    doi: normalizeDoi(item.fields.doi),
    arxivId: item.fields.arxiv ? normalizeArxivIdentifier(item.fields.arxiv) : undefined,
  });
  return {
    /** @returns the paper (or earlier import item) with the item's DOI, arXiv id, or title, year and first author */
    find(item: MigrationItem): PaperRecord | undefined {
      const query = queryOf(item);
      const byId = query.doi || query.arxivId ? findInLibrary(candidates, query) : undefined;
      if (byId) return byId;
      const { title, year, authors } = item.fields;
      const surname = authors[0] ? deriveSurname(authors[0]) : "";
      if (year === undefined || !surname) return undefined;
      return byTitle.get(normalizeTitleForMatch(title))?.find((r) => r.year === year && r.authors?.[0] !== undefined && deriveSurname(r.authors[0]) === surname);
    },
    isFromImport: (record: PaperRecord): boolean => fromImport.has(record),
    /** Makes a later repeat of this new item match it. */
    remember(item: MigrationItem): void {
      const { arxivId } = queryOf(item);
      const record: PaperRecord = {
        id: `import:${item.key}`, title: item.fields.title, path: "", citeKey: item.key, status: "unread",
        doi: queryOf(item).doi, year: item.fields.year, authors: item.fields.authors,
        ...(arxivId ? { url: `https://arxiv.org/abs/${arxivId}` } : {}),
      };
      fromImport.add(record);
      add(record);
    },
  };
}

/** @returns the preview of importing `library` into a library holding `papers`: per-item state, target folder and tags, the folders to create, and the counts. Pure; the caller supplies the papers and the root names already taken. */
export function planMigration(library: MigrationLibrary, papers: readonly PaperRecord[], options: { takenRootNames: Iterable<string> }): MigrationPlan {
  const rootFolder = deriveRootFolderName(library.source, options.takenRootNames);
  const { byKey, folders } = planCollections(library.collections, rootFolder);
  const matcher = createMatcher(papers);
  const problemOf = new Map<string, string>();
  for (const problem of library.problems) if (problem.itemKey !== undefined && !problemOf.has(problem.itemKey)) problemOf.set(problem.itemKey, problem.message);

  const counts = { new: 0, held: 0, attachPdf: 0, withoutPdf: 0, problems: 0 };
  const items = library.items.map((item): PlannedItem => {
    const own = [...new Set(item.collectionKeys)].flatMap((key) => byKey.get(key) ?? []).sort((a, b) => a.order - b.order);
    const planned: PlannedItem = {
      itemKey: item.key,
      title: item.fields.title.trim(),
      state: "new",
      folder: own[0]?.path ?? rootFolder,
      tags: normalizeTags([...item.tags, ...own.slice(1).map((c) => c.tag)]),
    };
    const pdf = item.attachments.find(isPdf);
    const message = problemOf.get(item.key);
    if (message !== undefined) {
      planned.state = "problem";
      planned.problem = message;
      counts.problems++;
      return planned;
    }
    const match = matcher.find(item);
    if (match) {
      planned.state = "held";
      counts.held++;
      if (!matcher.isFromImport(match)) {
        planned.heldPaperId = match.id;
        if (match.hasPdf === false && pdf) {
          planned.state = "attach-pdf";
          planned.pdfPath = pdf.sourcePath;
          counts.held--;
          counts.attachPdf++;
        }
      }
    } else if (!planned.title) {
      planned.state = "problem";
      planned.problem = "No title";
      counts.problems++;
    } else {
      counts.new++;
      if (!pdf) counts.withoutPdf++;
      matcher.remember(item);
    }
    return planned;
  });
  return { rootFolder, folders, items, counts };
}
