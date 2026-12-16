/** Finds what an item keeps besides its PDF (a saved page, a transcript, the files of a dataset) and says it to other tools. */
import type { MutationContext } from "../../library/mutations/paperRecordWrite.js";
import type { PaperRecord } from "../../model/index.js";
import type { MigrationAttachment, MigrationNote } from "../model.js";

/** `path` is where the library holds the file, `bundlePath` its place in the export. */
export interface ExportFile { path: string; bundlePath: string; title: string; mime: string }

const PAGE_OR_TRANSCRIPT = /^(?:page\.(?:md|html)|transcript\.(?:md|txt|json|jsonl))$/;
const MIME: Readonly<Record<string, string>> = {
  md: "text/markdown", txt: "text/plain", html: "text/html", json: "application/json", jsonl: "application/jsonl", csv: "text/csv", tsv: "text/tab-separated-values", pdf: "application/pdf",
};

const mimeOf = (name: string): string => MIME[/\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? ""] ?? "application/octet-stream";

/**
 * @param bundlePath the item's place in the export; its files go into a folder of that name
 * @returns the stored files, and the names of the dataset's files the library does not hold
 */
export async function listExportFiles(ctx: MutationContext, paper: PaperRecord, bundlePath: string): Promise<{ files: ExportFile[]; missing: string[] }> {
  const { kind, source } = paper;
  if (kind === undefined || kind === "paper") { return { files: [], missing: [] }; }
  const toFile = (name: string): ExportFile => ({ path: ctx.paths.join(paper.path, ...name.split("/")), bundlePath: `${bundlePath}/${name}`, title: name, mime: mimeOf(name) });
  const files = (await ctx.fs.listDir(paper.path)).filter((name) => PAGE_OR_TRANSCRIPT.test(name)).sort().map(toFile);
  const missing: string[] = [];
  for (const { path, stored } of source?.kind === "dataset" ? source.files : []) {
    const file = toFile(path);
    if (stored && await ctx.fs.exists(file.path)) { files.push(file); } else { missing.push(path); }
  }
  return { files, missing };
}

export const toAttachment = ({ bundlePath, title, mime }: ExportFile): MigrationAttachment => ({ sourcePath: bundlePath, mime, title });

/** What other tools have no field for: the description beside an abstract, and the version of a repo. */
export function deriveSourceNotes({ summary, description, source }: PaperRecord): MigrationNote[] {
  const notes: string[] = [];
  if (summary?.trim() && description) { notes.push(description); }
  if (source?.kind === "repo") {
    notes.push([`Repository: ${source.origin}`, `Commit: ${source.commit}`, ...(source.tag ? [`Tag: ${source.tag}`] : [])].join("\n"));
  }
  return notes.map((text) => ({ format: "markdown", text }));
}

/** The part of the README that names what the archive lacks; "" when it lacks nothing. */
export function describeMissingFiles(items: readonly { title: string; missing: readonly string[] }[]): string {
  const lines = items.filter(({ missing }) => missing.length > 0).flatMap(({ title, missing }) => [`  ${title}`, ...missing.map((name) => `    - ${name}`)]);
  return lines.length === 0 ? "" : ["", "Files that are not in this archive", "  Your library records these files but does not hold a copy of them, or they could not be read.", ...lines, ""].join("\n");
}
