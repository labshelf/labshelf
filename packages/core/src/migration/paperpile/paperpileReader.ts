/**
 * Reads a Paperpile JSON export into a MigrationLibrary (layout: research/formats.md section 4.2): one reference object per item,
 * `foldersNamed` as the collection tree (a name holding `/` is a nested path), `labelsNamed` as tags, `keywords` (`; `-separated) as keywords.
 * Every field is optional. Left out because the layout does not confirm them: the folder and label tables (the file has none),
 * `trashed` with a non-zero value, and attachments (the JSON holds no PDFs; matchDrivePdfs attaches them from the Drive folder).
 * Paperpile BibTeX and RIS exports carry no folders or file links and are read by the generic readers with kind paperpile.
 */
import { extractDoi } from "../../import/index.js";
import { buildFolderTree, buildMigrationFields, deriveArxiv, makeItem, makeLibrary, uniqueKey } from "../itemBuild.js";
import { deriveBibtexEntryType, type MigrationItem, type MigrationLibrary, type MigrationNote } from "../model.js";

type Reference = Record<string, unknown>;

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(str).filter((entry): entry is string => entry !== undefined) : []);

const isRecord = (value: unknown): value is Reference => typeof value === "object" && value !== null && !Array.isArray(value);

function deriveAuthors(value: unknown): string[] {
  if (!Array.isArray(value)) { return []; }
  return value.filter(isRecord).map((author) => [str(author.first) ?? str(author.initials), str(author.last)].filter((part) => part !== undefined).join(" ") || str(author.formatted)).filter((name): name is string => name !== undefined && name !== "");
}

function deriveYear(reference: Reference): number | undefined {
  const published = isRecord(reference.published) ? reference.published : undefined;
  const year = /\d{4}/.exec(String(published?.year ?? ""))?.[0];
  return year === undefined ? undefined : Number(year);
}

function deriveDateAdded(created: unknown): string | undefined {
  return typeof created === "number" && Number.isFinite(created) ? new Date(created * 1000).toISOString() : undefined;
}

function deriveItem(reference: Reference, position: number, taken: Set<string>, problems: MigrationLibrary["problems"]): MigrationItem {
  const citeKey = str(reference.citekey);
  const key = uniqueKey(str(reference._id) ?? citeKey ?? `paperpile-${position}`, taken);
  const title = str(reference.title);
  if (title === undefined) { problems.push({ itemKey: key, message: "No title" }); }
  const idDoi = strings(reference.id_list).find((id) => id.startsWith("doi:"))?.slice(4);
  const doi = extractDoi(str(reference.doi) ?? idDoi);
  const urls = typeof reference.url === "string" ? strings([reference.url]) : strings(reference.url);
  const fields = buildMigrationFields({ title: title ?? key, authors: deriveAuthors(reference.author) }, [], {
    year: deriveYear(reference),
    venue: str(reference.journalfull) ?? str(reference.journal),
    publisher: str(reference.publisher),
    volume: str(reference.volume),
    issue: str(reference.issue),
    pages: str(reference.pages),
    doi,
    url: urls[0],
    issn: str(reference.issn),
    language: str(reference.language),
    abstract: str(reference.abstract),
    arxiv: deriveArxiv(urls, doi),
  });
  const note = str(reference.note);
  const notes: MigrationNote[] = note === undefined ? [] : [{ format: "markdown", text: note }];
  const dateAdded = deriveDateAdded(reference.created);
  const item = makeItem({ key, entryType: deriveBibtexEntryType((str(reference.pubtype) ?? "").replace(/^PP_/i, "")), fields, citeKey, tags: [...new Set(strings(reference.labelsNamed))], notes, attachments: [] });
  const keywords = (str(reference.keywords) ?? "").split(";").map((keyword) => keyword.trim()).filter((keyword) => keyword !== "");
  return { ...item, keywords, ...(dateAdded === undefined ? {} : { dateAdded }) };
}

/** @returns the library the Paperpile JSON `text` holds; `kind` is `paperpile`. Throws when the text is not a JSON array. */
export function readPaperpileJson(text: string, options: { name: string }): MigrationLibrary {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) { throw new Error("Not a Paperpile export: expected a JSON array of references"); }
  const references = parsed.filter(isRecord);
  const problems: MigrationLibrary["problems"] = [];
  const taken = new Set<string>();
  const items = references.map((reference, at) => deriveItem(reference, at + 1, taken, problems));
  const { collections, keys } = buildFolderTree(references.map((reference) => strings(reference.foldersNamed)));
  return { ...makeLibrary(items.map((item, at) => ({ ...item, collectionKeys: keys[at] ?? [] })), problems, { name: options.name, kind: "paperpile" }, "paperpile"), collections };
}
