/** One library item as the source viewer reads it: a repo at its commit, a page's or transcript's stored text, or a dataset's declared files. */
import { deriveSourceKind, deriveSourceUrl, listOtherVersions, type PaperRecord, type ViewerItemPort, type ViewerListing, type ViewerSource } from "@labshelf/core";
import type { SourcesPort } from "../libraryUi/index.js";

// In the order they are preferred; the HTML of a page is never shown.
const TEXT_FILES: Readonly<Partial<Record<string, readonly string[]>>> = {
  web: ["page.md", "page.txt"],
  transcript: ["transcript.md", "transcript.txt", "transcript.jsonl", "transcript.json"],
};

/** The dataset file `path` when its bytes are in the item's folder; nothing else of that folder is read. */
function findStoredFile(item: PaperRecord, path: string): { path: string; bytes: number } | undefined {
  return item.source?.kind === "dataset" ? item.source.files.find((file) => file.path === path && file.stored) : undefined;
}

const versionOf = (item: PaperRecord): { id: string; commit: string; tag?: string; year?: string } => {
  const repo = item.source?.kind === "repo" ? item.source : undefined;
  return { id: item.id, commit: repo?.commit ?? "", ...(repo?.tag && { tag: repo.tag }), ...(item.year !== undefined && { year: String(item.year) }) };
};

/** @param records the open library's items, among which the other commits of a repo are found */
function describeViewerSource(item: PaperRecord, records: readonly PaperRecord[]): ViewerSource {
  const { source } = item;
  const origin = deriveSourceUrl(source);
  return {
    id: item.id, kind: deriveSourceKind(item), title: item.title, citeKey: item.citeKey, ...(origin && { origin }),
    ...(source?.kind === "repo" && { commit: source.commit, ...(source.tag && { tag: source.tag }) }), ...(source?.kind === "web" && { capturedAt: source.capturedAt }),
    otherVersions: listOtherVersions(records, item).map(versionOf), updatable: source?.kind === "repo",
  };
}

async function listStoredText(port: SourcesPort, item: PaperRecord, names: readonly string[]): Promise<ViewerListing> {
  const [first] = await port.listItemFiles(item, names);
  return first ? { status: "ready", files: [first], truncated: false } : { status: "failed", code: "failed", error: `The stored text of "${item.title}" is not on this computer.` };
}

export function createItemPort(port: SourcesPort, item: PaperRecord, records: readonly PaperRecord[], readNotes: ViewerItemPort["readNotes"]): ViewerItemPort {
  const source = describeViewerSource(item, records);
  const isRepo = source.kind === "repo";
  return {
    source, readNotes,
    async listFiles(signal) {
      if (isRepo) { return port.listRepoFiles(item, signal); }
      if (item.source?.kind === "dataset") { return { status: "ready", files: item.source.files.map(({ path, bytes }) => ({ path, bytes })), truncated: false }; }
      return listStoredText(port, item, TEXT_FILES[source.kind] ?? []);
    },
    async readFile(path, signal) {
      if (isRepo) { return port.readRepoFile(item, path, signal); }
      return findStoredFile(item, path) || TEXT_FILES[source.kind]?.includes(path) ? port.readItemFile(item, path) : { status: "missing" };
    },
    hashFiles: async (paths, signal) => (isRepo ? port.hashRepoFiles(item, paths, signal) : new Map()),
  };
}
