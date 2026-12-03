/**
 * Formats a paper as a BibTeX entry of its own type and writes its metadata.yaml and bib.bib through an injected IFileSystem on
 * POSIX-style paths, so it runs against vscode.workspace.fs and the IndexedDB filesystem alike.
 */
import YAML from "yaml";

import type { IFileSystem } from "../../ports/index.js";
import type { PaperRecord } from "../../model/index.js";
import { PDF_FILE, joinWith, createPaperFiles, normalizeTags } from "../../library/index.js";

const posixJoin = joinWith("/");

// Braces would break the entry's own delimiters.
const esc = (value: string): string => value.replace(/[{}]/g, "");

function authorField(authors: string[] | undefined): string {
  const normalized = (authors ?? []).map((a) => a.trim()).filter(Boolean);
  return normalized.length > 0 ? normalized.join(" and ") : "Unknown";
}

// The field that carries the venue (record.journal) for each entry type; types absent here write no venue field, their
// publisher line carries it.
const VENUE_FIELD: Readonly<Record<string, string>> = {
  article: "journal", misc: "journal", inproceedings: "booktitle", incollection: "booktitle", inbook: "booktitle",
  phdthesis: "school", mastersthesis: "school", techreport: "institution",
};

/**
 * Writes the paper's own entry type (article when absent) with that type's venue field, and `keywords` from the paper's
 * keywords then its tags, only when there are any.
 * `includeFile` (default true) emits the `file = {…/paper.pdf}` line; pass false when the folder holds no paper.pdf
 * or the entry leaves this device, so it never points at a file that is not there.
 * @returns the entry text
 */
export function createBibtexEntry(paper: PaperRecord, options: { includeFile?: boolean } = {}): string {
  const type = paper.type ?? "article";
  const venueField = VENUE_FIELD[type];
  const editors = (paper.editors ?? []).map((name) => name.trim()).filter(Boolean);
  const keywords = normalizeTags([...(paper.keywords ?? []), ...(paper.tags ?? [])]);
  const fields: Array<[string, string | undefined]> = [
    ["title", paper.title], ["author", authorField(paper.authors)],
    ["editor", editors.length ? editors.join(" and ") : undefined],
    ["year", paper.year ? String(paper.year) : undefined],
    ...(venueField ? [[venueField, paper.journal] as [string, string | undefined]] : []),
    ["publisher", paper.publisher], ["volume", paper.volume], ["number", paper.issue], ["pages", paper.pages],
    ["doi", paper.doi], ["isbn", paper.isbn], ["issn", paper.issn], ["url", paper.url], ["language", paper.language],
    ["abstract", paper.summary],
    ["file", options.includeFile !== false ? createPaperFiles(paper.path, posixJoin).pdf : undefined],
    ["keywords", keywords.length ? keywords.join(", ") : undefined],
  ];
  const written = fields.flatMap(([name, value]) => (value ? [`  ${name} = {${esc(value)}}`] : []));
  return [`@${type}{${paper.citeKey},`, written.join(",\n"), "}"].join("\n");
}

// Returns the trailing name of a path, accepting both POSIX and Windows separators.
function fileNameAnySeparator(p: string): string {
  const lastSlash = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return lastSlash < 0 ? p : p.slice(lastSlash + 1);
}

// Keys writePaperArtifacts derives from the PaperRecord on every write.
const OWNED_KEYS = new Set([
  "title", "authors", "editors", "year", "type", "path", "citekey", "status", "source", "journal", "publisher", "volume",
  "issue", "pages", "doi", "url", "issn", "isbn", "language", "keywords", "summary", "textLayer",
]);

// Rewrites after import pass the library's own copy, "paper.pdf", which says
// nothing; the name the user imported is kept from the existing file.
function sourceName(existing: Record<string, unknown>, sourceFileName: string): string {
  const given = fileNameAnySeparator(sourceFileName);
  if (given !== PDF_FILE) {
    return given;
  }
  const kept = existing["source"];
  return typeof kept === "string" && kept ? kept : given;
}

// The sidecar keys derived from the record; optional fields are written only when set.
function metadataFromRecord(paper: PaperRecord, source: string): Record<string, unknown> {
  const metadata: Record<string, unknown> = { title: paper.title, authors: paper.authors ?? [] };
  if (paper.editors?.length) { metadata["editors"] = paper.editors; }
  metadata["year"] = paper.year ?? null;
  if (paper.type && paper.type !== "article") { metadata["type"] = paper.type; }
  Object.assign(metadata, {
    path: paper.path,
    citekey: paper.citeKey,
    status: paper.status,
    source,
  });

  if (paper.journal) { metadata["journal"] = paper.journal; }
  if (paper.publisher) { metadata["publisher"] = paper.publisher; }
  if (paper.volume) { metadata["volume"] = paper.volume; }
  if (paper.issue) { metadata["issue"] = paper.issue; }
  if (paper.pages) { metadata["pages"] = paper.pages; }
  if (paper.doi) { metadata["doi"] = paper.doi; }
  if (paper.url) { metadata["url"] = paper.url; }
  if (paper.issn) { metadata["issn"] = paper.issn; }
  if (paper.isbn) { metadata["isbn"] = paper.isbn; }
  if (paper.language) { metadata["language"] = paper.language; }
  // metadata.yaml is what the index is rebuilt from on every activation, so
  // a field left out here is a field silently dropped on the next start.
  if (paper.keywords?.length) { metadata["keywords"] = paper.keywords; }
  if (paper.summary) { metadata["summary"] = paper.summary; }
  if (paper.textLayer) { metadata["textLayer"] = paper.textLayer; }
  return metadata;
}

// Keys this service does not derive from the record (the browser's tags, the
// PDF version, when the status changed, a hand edit) belong to whoever wrote
// them, so a rewrite from a surface that does not know them — the VS Code index has no tag column —
// carries them over instead of deleting them.
function carryOverUserKeys(metadata: Record<string, unknown>, paper: PaperRecord, existing: Record<string, unknown>): void {
  const carried = Object.fromEntries(Object.entries(existing).filter(([key]) => !OWNED_KEYS.has(key)));
  if (paper.tags !== undefined) {
    delete carried["tags"];
    if (paper.tags.length) { metadata["tags"] = paper.tags; }
  }
  if (paper.files !== undefined) {
    delete carried["files"];
    if (Object.keys(paper.files).length) { metadata["files"] = paper.files; }
  }
  if (paper.pdfVersion !== undefined) {
    delete carried["pdfVersion"];
    if (paper.pdfVersion) { metadata["pdfVersion"] = paper.pdfVersion; }
  }
  if (paper.pdfRequestedAt !== undefined) {
    delete carried["pdfRequestedAt"];
    if (paper.pdfRequestedAt) { metadata["pdfRequestedAt"] = paper.pdfRequestedAt; }
  }
  if (paper.statusChangedAt !== undefined) {
    delete carried["statusChangedAt"];
    metadata["statusChangedAt"] = paper.statusChangedAt;
  }
  if (paper.trashedAt !== undefined) {
    delete carried["trashedAt"];
    if (paper.trashedAt) { metadata["trashedAt"] = paper.trashedAt; }
  }
  Object.assign(metadata, carried);
}

/** Generates and writes metadata.yaml and bib.bib sidecar files for a paper. */
export class BibtexService {
  constructor(private readonly fs: IFileSystem) {}

  /**
   * Writes metadata.yaml and bib.bib into the paper folder.
   */
  async writePaperArtifacts(paperFolder: string, paper: PaperRecord, sourceFileName: string): Promise<void> {
    const { metadata: metadataPath, bib: bibPath } = createPaperFiles(paperFolder, posixJoin);
    const existing = await this.readExisting(metadataPath);

    const metadata = metadataFromRecord(paper, sourceName(existing, sourceFileName));
    carryOverUserKeys(metadata, paper, existing);

    // The bib `file` line must only point at a PDF that is actually on disk:
    // the browser writes a reference without paper.pdf when it finds none, so a
    // blind `file = {…/paper.pdf}` would send LaTeX and reference tools to a
    // file that is not there. Decide from the folder, not from the record.
    const pdfExists = await this.fs.exists(createPaperFiles(paperFolder, posixJoin).pdf);
    await this.fs.writeText(metadataPath, YAML.stringify(metadata));
    await this.fs.writeText(bibPath, createBibtexEntry(paper, { includeFile: pdfExists }));
  }

  // The current sidecar as a plain object; empty when absent or unreadable,
  // since an unreadable sidecar is about to be replaced anyway.
  private async readExisting(metadataPath: string): Promise<Record<string, unknown>> {
    try {
      if (!(await this.fs.exists(metadataPath))) {
        return {};
      }
      const parsed = YAML.parse(await this.fs.readText(metadataPath)) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
}
