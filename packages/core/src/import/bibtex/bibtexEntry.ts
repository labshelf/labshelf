/**
 * Formats a paper as a BibTeX entry of its own type and writes its metadata.yaml and bib.bib through an injected IFileSystem on
 * POSIX-style paths, so it runs against vscode.workspace.fs and the IndexedDB filesystem alike.
 */
import YAML from "yaml";

import type { IFileSystem } from "../../ports/index.js";
import type { PaperRecord } from "../../model/index.js";
import { PDF_FILE, joinWith, createPaperFiles, normalizeTags } from "../../library/index.js";
import {
  deriveSourceEntryType, deriveSourceUrl, isSourceKind, normalizeDescription, mergeSourceDetails, parseSourceDetails, serializeSourceDetails,
  type SourceDetails,
} from "../../sources/index.js";

const posixJoin = joinWith("/");

// Drops every brace that has no partner, so the value cannot close the entry's own `{…}` delimiters early or leave
// them open; balanced braces the user typed (case protection such as `{DNA}`) are kept.
function balanceBraces(value: string): string {
  const unmatched = new Set<number>();
  const open: number[] = [];
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "\\") { i += 1; } else if (value[i] === "{") { open.push(i); } else if (value[i] === "}") {
      if (open.length > 0) { open.pop(); } else { unmatched.add(i); }
    }
  }
  for (const at of open) { unmatched.add(at); }
  return unmatched.size === 0 ? value : [...value].filter((_, i) => !unmatched.has(i)).join("");
}

// Escapes the characters LaTeX reads as commands (& % # _) outside `$…$` math; a lone `$` is escaped too. Characters
// already escaped are left alone, so the value round-trips through decodeLatex.
function escapeText(value: string): string {
  let out = "";
  let math = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (ch === "\\" && i + 1 < value.length) { out += ch + value[i + 1]; i += 1; continue; }
    if (ch === "$") {
      if (!math && value.indexOf("$", i + 1) === -1) { out += "\\$"; continue; }
      math = !math;
      out += ch;
      continue;
    }
    out += !math && /[&%#_]/.test(ch) ? `\\${ch}` : ch;
  }
  return out;
}

const esc = (value: string): string => balanceBraces(escapeText(value));

// Fields BibTeX styles read verbatim (biblatex `verb` fields); escaping would change the link or identifier.
const VERBATIM_FIELDS = new Set(["doi", "url", "file"]);

// Words that mark an organisation rather than a person; BibTeX would otherwise split "The LIGO Scientific
// Collaboration" into first, von and last names.
const CORPORATE = /\b(collaboration|consortium|group|team|project|committee|council|association|society|organi[sz]ation|institute|university|laboratory|agency|centre|center|foundation|initiative|network|working|board|office|department|ministry|commission)\b/i;

function formatAuthor(name: string): string {
  if (name.startsWith("{") && balanceBraces(name) === name) { return name; }
  const corporate = !name.includes(",") && (CORPORATE.test(name) || /^the\s/i.test(name));
  return corporate ? `{${name}}` : name;
}

// The `author`/`editor` value, or undefined for no names: a missing author is left out, never invented.
function nameField(names: string[] | undefined): string | undefined {
  const normalized = (names ?? []).map((name) => name.trim()).filter(Boolean);
  return normalized.length > 0 ? normalized.map((name) => formatAuthor(esc(name))).join(" and ") : undefined;
}

// The field that carries the venue (record.journal) for each entry type; types absent here write no venue field, their
// publisher line carries it.
const VENUE_FIELD: Readonly<Record<string, string>> = {
  article: "journal", misc: "journal", inproceedings: "booktitle", incollection: "booktitle", inbook: "booktitle",
  phdthesis: "school", mastersthesis: "school", techreport: "institution",
};

// The exact version a repo is cited at, such as "Tag v1.2.0, commit 8f3…".
function formatCommitNote(source: SourceDetails | undefined): string | undefined {
  if (source?.kind !== "repo") { return undefined; }
  return source.tag ? `Tag ${source.tag}, commit ${source.commit}` : `Commit ${source.commit}`;
}

/**
 * Writes the item's own entry type (the one of its kind when absent, article for a paper) with that type's venue field, and `keywords` from the paper's
 * keywords then its tags, only when there are any. An item without a `url` takes the link of its source details, and a
 * repo states its commit in `note`.
 * `includeFile` (default true) emits the `file = {…/paper.pdf}` line; pass false when the folder holds no paper.pdf
 * or the entry leaves this device, so it never points at a file that is not there.
 * @returns the entry text
 */
export function createBibtexEntry(paper: PaperRecord, options: { includeFile?: boolean } = {}): string {
  const type = deriveSourceEntryType(paper);
  const venueField = VENUE_FIELD[type];
  const keywords = normalizeTags([...(paper.keywords ?? []), ...(paper.tags ?? [])]);
  const fields: Array<[string, string | undefined]> = [
    ["title", paper.title], ["author", nameField(paper.authors)], ["editor", nameField(paper.editors)],
    ["year", paper.year ? String(paper.year) : undefined],
    ...(venueField ? [[venueField, paper.journal] as [string, string | undefined]] : []),
    ["publisher", paper.publisher], ["volume", paper.volume], ["number", paper.issue], ["pages", paper.pages],
    ["edition", paper.edition], ["doi", paper.doi], ["isbn", paper.isbn], ["issn", paper.issn], ["url", paper.url || deriveSourceUrl(paper.source)],
    ["note", formatCommitNote(paper.source)],
    // biblatex and natbib styles print the arXiv id from eprint.
    ["eprint", paper.arxiv], ["archivePrefix", paper.arxiv ? "arXiv" : undefined], ["primaryClass", paper.arxiv ? paper.arxivClass : undefined],
    ["language", paper.language],
    ["abstract", paper.summary],
    ["file", options.includeFile !== false ? createPaperFiles(paper.path, posixJoin).pdf : undefined],
    ["keywords", keywords.length ? keywords.join(", ") : undefined],
  ];
  const written = fields.flatMap(([name, value]) => {
    if (!value) { return []; }
    const text = name === "author" || name === "editor" ? value : VERBATIM_FIELDS.has(name) ? balanceBraces(value) : esc(value);
    return [`  ${name} = {${text}}`];
  });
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
  "issue", "pages", "edition", "doi", "url", "issn", "isbn", "arxiv", "arxivClass", "language", "keywords", "summary", "textLayer",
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
  if (paper.edition) { metadata["edition"] = paper.edition; }
  if (paper.doi) { metadata["doi"] = paper.doi; }
  if (paper.url) { metadata["url"] = paper.url; }
  if (paper.issn) { metadata["issn"] = paper.issn; }
  if (paper.isbn) { metadata["isbn"] = paper.isbn; }
  if (paper.arxiv) { metadata["arxiv"] = paper.arxiv; }
  if (paper.arxivClass) { metadata["arxivClass"] = paper.arxivClass; }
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
  applyKindAndSource(metadata, carried, paper);
  applyDescription(metadata, carried, paper);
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

// A paper gets no `kind` key, and one the file states stays. A kind outside SOURCE_KINDS reads as a paper, so its key is carried over.
// `sourceIdentity` goes with the kind: changing the kind drops the mapping of the old one.
function applyKindAndSource(metadata: Record<string, unknown>, carried: Record<string, unknown>, paper: PaperRecord): void {
  const raw = carried["kind"];
  const held = isSourceKind(raw) ? raw : "paper";
  const kind = paper.kind ?? held;
  if (kind !== "paper") {
    delete carried["kind"];
    metadata["kind"] = kind;
  } else if (held !== "paper") {
    delete carried["kind"];
  }
  if (kind !== held) { delete carried["sourceIdentity"]; }
  if (!paper.source) { return; }
  const fields = serializeSourceDetails(kind, paper.source);
  const current = parseSourceDetails(kind, carried["sourceIdentity"]);
  // The file's own mapping stays when it says the same; when it does not, the keys a newer version added still do.
  if (current && JSON.stringify(serializeSourceDetails(kind, current)) === JSON.stringify(fields)) { return; }
  metadata["sourceIdentity"] = mergeSourceDetails(kind, paper.source, carried["sourceIdentity"]);
  delete carried["sourceIdentity"];
}

// `description` and `descriptionBy` are replaced together, so a new text never keeps the old author. A file that
// already says the same keeps its own wording and key order.
function applyDescription(metadata: Record<string, unknown>, carried: Record<string, unknown>, paper: PaperRecord): void {
  if (paper.description === undefined) { return; }
  const lineOf = (value: unknown): string => (typeof value === "string" ? normalizeDescription(value) : "");
  const description = lineOf(paper.description);
  const author = lineOf(paper.descriptionBy);
  if (description && lineOf(carried["description"]) === description && lineOf(carried["descriptionBy"]) === author) { return; }
  delete carried["description"];
  delete carried["descriptionBy"];
  if (!description) { return; }
  metadata["description"] = description;
  if (author) { metadata["descriptionBy"] = author; }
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
