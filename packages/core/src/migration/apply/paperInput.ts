/** Derives the createPaper input a migration item stands for: the record fields, the cite key and the source name. */
import { createCiteKey } from "../../library/citeKey.js";
import type { CreatePaperInput } from "../../library/mutations/paperImport.js";
import type { MigrationAttachment, MigrationItem } from "../model.js";

/** @returns the last segment of a path written with `/` or `\` */
export function baseNameOf(path: string): string {
  return path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
}

/** @returns true for an attachment that is a PDF by its MIME type or its extension */
export function isPdfAttachment(attachment: MigrationAttachment): boolean {
  return attachment.mime.toLowerCase() === "application/pdf" || /\.pdf$/i.test(attachment.sourcePath);
}

/** @returns the metadata fields in the shape of a record, leaving out those the item does not have */
function deriveRecordFields(item: MigrationItem, tags: readonly string[]): CreatePaperInput["fields"] {
  const { fields } = item;
  const optional = {
    editors: fields.editors?.length ? [...fields.editors] : undefined,
    year: fields.year, journal: fields.venue, publisher: fields.publisher, volume: fields.volume, issue: fields.issue,
    pages: fields.pages, edition: fields.edition, doi: fields.doi, url: fields.url, issn: fields.issn, isbn: fields.isbn, language: fields.language,
    summary: fields.abstract,
    keywords: item.keywords.length ? [...item.keywords] : undefined,
    tags: tags.length ? [...tags] : undefined,
    type: item.entryType === "article" ? undefined : item.entryType,
  };
  const defined = Object.entries(optional).filter(([, value]) => value !== undefined);
  return { title: fields.title, authors: [...fields.authors], ...Object.fromEntries(defined) };
}

/**
 * The tags come from the plan, which already added the collection names; the item's own tags are not read here.
 * @returns the input without the PDF, the attachments and the notes, which the applier reads from the source
 */
export function derivePaperInput(item: MigrationItem, tags: readonly string[]): Omit<CreatePaperInput, "pdf" | "attachments" | "notes"> {
  const pdf = item.attachments.find(isPdfAttachment);
  return {
    citeKey: item.citeKey ?? createCiteKey({ authors: item.fields.authors, year: item.fields.year, title: item.fields.title }, item.fields.title),
    fields: deriveRecordFields(item, tags),
    sourceName: pdf ? baseNameOf(pdf.sourcePath) : "import",
  };
}
