/** Writes a MigrationLibrary as a Zotero RDF export (RDF/XML) that readZoteroRdfLibrary reads back: items, tags, HTML notes, attachment paths and the collection tree. */

import { splitName } from "../../library/record.js";
import type { MigrationCollection, MigrationItem, MigrationLibrary, MigrationNote } from "../model.js";

const NAMESPACES: ReadonlyArray<readonly [string, string]> = [
  ["rdf", "http://www.w3.org/1999/02/22-rdf-syntax-ns#"], ["z", "http://www.zotero.org/namespaces/export#"], ["dc", "http://purl.org/dc/elements/1.1/"],
  ["dcterms", "http://purl.org/dc/terms/"], ["bib", "http://purl.org/net/biblio#"], ["foaf", "http://xmlns.com/foaf/0.1/"],
  ["link", "http://purl.org/rss/1.0/modules/link/"], ["prism", "http://prismstandard.org/namespaces/1.2/basic/"],
];

const ITEM_TYPES: Readonly<Record<string, string>> = {
  article: "journalArticle", book: "book", incollection: "bookSection", inbook: "bookSection", inproceedings: "conferencePaper",
  phdthesis: "thesis", mastersthesis: "thesis", techreport: "report", unpublished: "manuscript",
};
const ELEMENTS: Readonly<Record<string, string>> = { article: "bib:Article", book: "bib:Book", incollection: "bib:BookSection", inbook: "bib:BookSection" };

const XML_ENTITIES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const escapeXml = (value: string): string => value.replace(/[&<>"']/g, (char) => XML_ENTITIES[char]!);

// Lines of XML: `text` is one element with escaped text, `block` wraps indented lines, `empty` is a self-closing element.
const attributes = (attrs: Record<string, string>): string => Object.entries(attrs).map(([name, value]) => ` ${name}="${escapeXml(value)}"`).join("");
const text = (name: string, value: string | number | undefined): string[] => (value === undefined || value === "" ? [] : [`<${name}>${escapeXml(String(value))}</${name}>`]);
const block = (name: string, inner: readonly string[], attrs: Record<string, string> = {}): string[] => [`<${name}${attributes(attrs)}>`, ...inner.map((line) => `  ${line}`), `</${name}>`];
const empty = (name: string, attrs: Record<string, string>): string[] => [`<${name}${attributes(attrs)}/>`];

function people(role: string, names: readonly string[] | undefined): string[] {
  if (names === undefined || names.length === 0) { return []; }
  const persons = names.flatMap((name) => {
    const { family, given } = splitName(name);
    return block("rdf:li", block("foaf:Person", [...text("foaf:surname", family), ...text("foaf:givenName", given)]));
  });
  return block(role, block("rdf:Seq", persons));
}

// A markdown note as HTML: blank-line separated paragraphs in <p>, single newlines as <br/>, & < > escaped.
function noteHtml(note: MigrationNote): string {
  if (note.format === "html") { return note.text; }
  const escape = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return note.text.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph !== "").map((paragraph) => `<p>${escape(paragraph).replace(/\n/g, "<br/>")}</p>`).join("");
}

function writeItem(item: MigrationItem, id: string, noteIds: readonly string[], attachmentIds: readonly string[]): string[] {
  const { fields } = item;
  const container = [...text("dc:title", fields.venue), ...text("prism:volume", fields.volume), ...text("prism:number", fields.issue), ...text("dc:identifier", fields.issn && `ISSN ${fields.issn}`)];
  const inner = [
    ...text("z:itemType", ITEM_TYPES[item.entryType] ?? "document"),
    ...text("dc:title", fields.title),
    ...people("bib:authors", fields.authors),
    ...people("bib:editors", fields.editors),
    ...text("dc:date", fields.year),
    ...text("bib:pages", fields.pages),
    ...(fields.publisher === undefined ? [] : block("dc:publisher", block("foaf:Organization", text("foaf:name", fields.publisher)))),
    ...(container.length === 0 ? [] : block("dcterms:isPartOf", block(item.entryType === "article" ? "bib:Journal" : "bib:Book", container))),
    ...text("dc:identifier", fields.doi && `DOI ${fields.doi}`),
    ...text("dc:identifier", fields.isbn && `ISBN ${fields.isbn}`),
    ...(fields.url === undefined ? [] : block("dc:identifier", block("dcterms:URI", text("rdf:value", fields.url)))),
    ...text("dcterms:abstract", fields.abstract),
    ...text("z:language", fields.language),
    ...item.tags.flatMap((tag) => text("dc:subject", tag)),
    ...item.keywords.flatMap((keyword) => block("dc:subject", block("z:AutomaticTag", text("rdf:value", keyword)))),
    ...noteIds.flatMap((noteId) => empty("dcterms:isReferencedBy", { "rdf:resource": noteId })),
    ...attachmentIds.flatMap((attachmentId) => empty("link:link", { "rdf:resource": attachmentId })),
  ];
  return block(ELEMENTS[item.entryType] ?? "rdf:Description", inner, { "rdf:about": id });
}

function writeCollections(collections: readonly MigrationCollection[], items: readonly MigrationItem[], ids: ReadonlyMap<string, string>, itemIds: readonly string[]): string[] {
  return collections.flatMap((collection) => {
    const parts = [
      ...collection.children.flatMap((child) => empty("dcterms:hasPart", { "rdf:resource": ids.get(child.key)! })),
      ...items.flatMap((item, at) => (item.collectionKeys.includes(collection.key) ? empty("dcterms:hasPart", { "rdf:resource": itemIds[at]! }) : [])),
    ];
    return [...block("z:Collection", [...text("dc:title", collection.name), ...parts], { "rdf:about": ids.get(collection.key)! }), ...writeCollections(collection.children, items, ids, itemIds)];
  });
}

// Numbers the collections #collection_1, #collection_2 … depth first.
function numberCollections(collections: readonly MigrationCollection[], ids: Map<string, string> = new Map()): Map<string, string> {
  for (const collection of collections) { ids.set(collection.key, `#collection_${ids.size + 1}`); numberCollections(collection.children, ids); }
  return ids;
}

/** @returns the Zotero RDF text of `library`: the items, then their attachments and notes, then the collections. */
export function writeZoteroRdfLibrary(library: MigrationLibrary): string {
  const itemIds = library.items.map((_, at) => `#item_${at + 1}`);
  const resources: string[] = [];
  let attachmentCount = 0;
  let noteCount = 0;
  const itemLines = library.items.flatMap((item, at) => {
    const attachmentIds = item.attachments.map(() => `#attachment_${++attachmentCount}`);
    const noteIds = item.notes.map(() => `#note_${++noteCount}`);
    item.attachments.forEach((file, index) => resources.push(...block("z:Attachment", [
      ...text("z:itemType", "attachment"), ...empty("rdf:resource", { "rdf:resource": file.sourcePath }), ...empty("z:path", { "rdf:resource": file.sourcePath }),
      ...text("dc:title", file.title), ...text("z:linkMode", 0), ...text("link:type", file.mime),
    ], { "rdf:about": attachmentIds[index]! })));
    item.notes.forEach((note, index) => resources.push(...block("bib:Memo", text("rdf:value", noteHtml(note)), { "rdf:about": noteIds[index]! })));
    return writeItem(item, itemIds[at]!, noteIds, attachmentIds);
  });
  const collectionLines = writeCollections(library.collections, library.items, numberCollections(library.collections), itemIds);
  const root = block("rdf:RDF", [...itemLines, ...resources, ...collectionLines]);
  root[0] = `<rdf:RDF${NAMESPACES.map(([prefix, uri]) => `\n    xmlns:${prefix}="${uri}"`).join("")}>`;
  return `<?xml version="1.0"?>\n${root.join("\n")}\n`;
}
