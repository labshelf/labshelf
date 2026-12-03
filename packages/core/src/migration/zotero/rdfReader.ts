/** Reads a Zotero RDF export (File › Export Library › Zotero RDF) into a MigrationLibrary: collection tree, items, tags, HTML notes and attachment paths. */

import { extractDoi } from "../../import/index.js";
import { attachmentFromPath } from "../bibtex/fileField.js";
import { buildMigrationFields, deriveArxiv, uniqueKey } from "../itemBuild.js";
import type { MigrationAttachment, MigrationCollection, MigrationFields, MigrationItem, MigrationLibrary, MigrationNote, MigrationSourceKind } from "../model.js";
import { parseXml, type XmlElement } from "./xml.js";
import { ZOTERO_FIELD_SOURCES, deriveZoteroEntryType, deriveZoteroYear } from "./zoteroTypes.js";

const LINKED_URL_MODE = "3";
const ELEMENT_TYPES: ReadonlyMap<string, string> = new Map([["bib:Article", "article"], ["bib:Book", "book"], ["bib:BookSection", "incollection"]]);
const NOT_ITEMS = new Set(["z:Collection", "bib:Memo", "z:Attachment"]);
const NOT_ITEM_TYPES = new Set(["attachment", "note"]);
const IDENTIFIER_LABEL = /^(DOI|ISBN|ISSN)\s+(.+)$/i;

const elementsOf = (element: XmlElement): XmlElement[] => element.children.filter((child): child is XmlElement => typeof child !== "string");
const childrenNamed = (element: XmlElement, name: string): XmlElement[] => elementsOf(element).filter((child) => child.name === name);
const rawText = (element: XmlElement): string => element.children.filter((child): child is string => typeof child === "string").join("");

/** @returns the first descendant of `element` (itself excluded) named `name`, in document order. */
function findDescendant(element: XmlElement, name: string): XmlElement | undefined {
  for (const child of elementsOf(element)) {
    const found = child.name === name ? child : findDescendant(child, name);
    if (found) { return found; }
  }
  return undefined;
}

/** @returns the text a property holds: its own text, or the `rdf:value` / `foaf:name` of the resource nested in it. */
function valueOf(property: XmlElement): string {
  if (elementsOf(property).length === 0) { return rawText(property).trim(); }
  const inner = findDescendant(property, "rdf:value") ?? findDescendant(property, "foaf:name");
  return inner ? rawText(inner).trim() : "";
}

const firstValue = (element: XmlElement, name: string): string | undefined => childrenNamed(element, name).map(valueOf).find((value) => value !== "");

/** The resources of the document by `rdf:about` (and `#` + `rdf:ID`), nested ones included, and every resource in document order. */
interface Resources { byKey: Map<string, XmlElement>; keys: Map<XmlElement, string>; topLevel: Set<XmlElement>; all: XmlElement[] }

function collectResources(root: XmlElement): Resources {
  const resources: Resources = { byKey: new Map(), keys: new Map(), topLevel: new Set(elementsOf(root)), all: [] };
  const visit = (element: XmlElement): void => {
    const key = element.attributes["rdf:about"] ?? (element.attributes["rdf:ID"] === undefined ? undefined : `#${element.attributes["rdf:ID"]}`);
    if (key !== undefined) { resources.byKey.set(key, element); resources.keys.set(element, key); }
    if (key !== undefined || resources.topLevel.has(element)) { resources.all.push(element); }
    elementsOf(element).forEach(visit);
  };
  elementsOf(root).forEach(visit);
  return resources;
}

/** @returns the resource a property points to by `rdf:resource` or holds nested, if any. */
function resolve(resources: Resources, property: XmlElement): XmlElement | undefined {
  const target = property.attributes["rdf:resource"];
  return target === undefined ? elementsOf(property)[0] : resources.byKey.get(target);
}

const resolveAll = (resources: Resources, element: XmlElement, name: string): XmlElement[] =>
  childrenNamed(element, name).map((property) => resolve(resources, property)).filter((found): found is XmlElement => found !== undefined);

function personName(person: XmlElement): string {
  return [firstValue(person, "foaf:givenName") ?? firstValue(person, "foaf:givenname"), firstValue(person, "foaf:surname")].filter((part) => part !== undefined).join(" ");
}

function namesOf(item: XmlElement, role: "bib:authors" | "bib:editors"): string[] {
  const people: XmlElement[] = [];
  const gather = (element: XmlElement): void => { for (const child of elementsOf(element)) { if (child.name === "foaf:Person") { people.push(child); } else { gather(child); } } };
  childrenNamed(item, role).forEach(gather);
  return people.map(personName).filter((name) => name !== "");
}

/** @returns the Zotero field values (by Zotero's own field names) the RDF properties of `item` and of the publication it is part of carry. */
function readZoteroValues(item: XmlElement, container: XmlElement | undefined): Map<string, string> {
  const values = new Map<string, string>();
  const set = (field: string, value: string | undefined): void => { if (value !== undefined && value !== "" && !values.has(field)) { values.set(field, value); } };
  for (const holder of container ? [item, container] : [item]) {
    for (const identifier of childrenNamed(holder, "dc:identifier")) {
      const labelled = IDENTIFIER_LABEL.exec(valueOf(identifier));
      if (labelled) { set(labelled[1]!.toUpperCase() === "DOI" ? "DOI" : labelled[1]!.toUpperCase(), labelled[2]); }
      const uri = findDescendant(identifier, "dcterms:URI");
      if (uri) { set("url", firstValue(uri, "rdf:value")); }
    }
  }
  set("volume", container && firstValue(container, "prism:volume"));
  set("issue", container && firstValue(container, "prism:number"));
  set("volume", firstValue(item, "prism:volume"));
  set("issue", firstValue(item, "prism:number"));
  set("publicationTitle", container && firstValue(container, "dc:title"));
  set("date", firstValue(item, "dc:date"));
  set("pages", firstValue(item, "bib:pages"));
  set("publisher", firstValue(item, "dc:publisher"));
  set("abstractNote", firstValue(item, "dcterms:abstract"));
  set("language", firstValue(item, "z:language"));
  return values;
}

function buildFields(key: string, item: XmlElement, container: XmlElement | undefined): MigrationFields {
  const values = readZoteroValues(item, container);
  const optional: Partial<Record<keyof MigrationFields, string | number | undefined>> = { year: deriveZoteroYear(values.get("date")) };
  for (const [target, names] of Object.entries(ZOTERO_FIELD_SOURCES)) { optional[target as keyof MigrationFields] = names?.map((name) => values.get(name)).find((value) => value !== undefined); }
  const doi = values.has("DOI") ? extractDoi(values.get("DOI")) ?? values.get("DOI") : undefined;
  optional.doi = doi;
  optional.arxiv = deriveArxiv(optional.url === undefined ? [] : [String(optional.url)], doi);
  return buildMigrationFields({ title: firstValue(item, "dc:title") ?? key, authors: namesOf(item, "bib:authors") }, namesOf(item, "bib:editors"), optional);
}

/** @returns the tags (plain subjects) and keywords (automatic tags) of `item`. */
function readTags(item: XmlElement): { tags: string[]; keywords: string[] } {
  const tags: string[] = [];
  const keywords: string[] = [];
  for (const subject of childrenNamed(item, "dc:subject")) {
    const value = valueOf(subject);
    if (value !== "") { (findDescendant(subject, "z:AutomaticTag") ? keywords : tags).push(value); }
  }
  return { tags, keywords };
}

function readAttachment(attachment: XmlElement): MigrationAttachment | undefined {
  // Zotero's own translator writes the file as <rdf:resource rdf:resource="files/…"/>; older exports use z:path.
  const path = [...childrenNamed(attachment, "rdf:resource"), ...childrenNamed(attachment, "z:path")].map((element) => (element.attributes["rdf:resource"] ?? rawText(element)).trim()).find((value) => value !== "") ?? "";
  if (path === "" || firstValue(attachment, "z:linkMode") === LINKED_URL_MODE) { return undefined; }
  const fromPath = attachmentFromPath(path);
  const mime = firstValue(attachment, "link:type");
  return fromPath && { ...fromPath, title: firstValue(attachment, "dc:title") ?? fromPath.title, mime: mime ?? fromPath.mime };
}

function buildCollections(resources: Resources, items: ReadonlyMap<XmlElement, MigrationItem>): MigrationCollection[] {
  const collections = resources.all.filter((element) => element.name === "z:Collection");
  const partsOf = new Map(collections.map((collection) => [collection, resolveAll(resources, collection, "dcterms:hasPart")]));
  const childSet = new Set([...partsOf.values()].flat());
  const placed = new Set<XmlElement>();
  const build = (collection: XmlElement): MigrationCollection => {
    const key = resources.keys.get(collection) ?? `collection-${placed.size}`;
    placed.add(collection);
    const node: MigrationCollection = { key, name: firstValue(collection, "dc:title") ?? key, children: [] };
    for (const part of partsOf.get(collection) ?? []) {
      items.get(part)?.collectionKeys.push(key);
      if (partsOf.has(part) && !placed.has(part)) { node.children.push(build(part)); }
    }
    return node;
  };
  const roots = collections.filter((collection) => !childSet.has(collection)).map(build);
  return [...roots, ...collections.filter((collection) => !placed.has(collection)).map(build)];
}

/** @returns the library the Zotero RDF `text` holds; `kind` defaults to `zotero`. Throws Error("Not an RDF file") when `text` is not RDF/XML. */
export function readZoteroRdfLibrary(text: string, options: { name: string; kind?: MigrationSourceKind | undefined }): MigrationLibrary {
  const root = parseXml(text);
  if (!root.name.endsWith("RDF")) { throw new Error("Not an RDF file"); }
  const resources = collectResources(root);
  const taken = new Set<string>();
  const usedNotes = new Set<XmlElement>();
  const items = new Map<XmlElement, MigrationItem>();
  for (const element of resources.all) {
    const itemType = firstValue(element, "z:itemType");
    const isItem = !NOT_ITEMS.has(element.name) && !element.name.startsWith("foaf:") && !NOT_ITEM_TYPES.has(itemType ?? "") && (itemType !== undefined || resources.topLevel.has(element));
    if (!isItem) { continue; }
    const key = uniqueKey(resources.keys.get(element) ?? `rdf-${items.size + 1}`, taken);
    const container = resolveAll(resources, element, "dcterms:isPartOf").find((part) => part.name !== "bib:Series");
    const notes = resolveAll(resources, element, "dcterms:isReferencedBy").filter((note) => note.name === "bib:Memo").map((memo): MigrationNote => { usedNotes.add(memo); return { format: "html", text: childrenNamed(memo, "rdf:value").map(rawText).join("") }; });
    const attachments = resolveAll(resources, element, "link:link").map(readAttachment).filter((attachment) => attachment !== undefined);
    items.set(element, {
      key,
      entryType: itemType === undefined ? ELEMENT_TYPES.get(element.name) ?? "misc" : deriveZoteroEntryType(itemType),
      fields: buildFields(key, element, container),
      ...readTags(element),
      collectionKeys: [], notes, attachments, annotations: [],
    });
  }
  const collections = buildCollections(resources, items);
  const standalone = resources.all.filter((element) => element.name === "bib:Memo" && !usedNotes.has(element)).length;
  const problems: MigrationLibrary["problems"] = standalone > 0 ? [{ message: `${standalone} standalone notes not imported` }] : [];
  return { source: { kind: options.kind ?? "zotero", name: options.name }, collections, items: [...items.values()], problems };
}
