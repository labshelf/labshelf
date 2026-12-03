/**
 * Reads Mendeley Desktop and Mendeley Reference Manager BibTeX and RIS exports into a MigrationLibrary (layouts: research/formats.md section 3).
 * The generic readers do the fields; this adds `mendeley-groups` (a slash-joined folder path, one per entry) as collections and `mendeley-tags`
 * as tags (the other `keywords` stay keywords). `mendeley-groups`, `mendeley-tags` and `file` are all optional: Reference Manager exports
 * were not seen with any of them. How an entry in several folders is written is unconfirmed, so the whole value is read as one path.
 * RIS exports carry no folders; their `KW` and `L1` lines are read by the generic RIS reader when present.
 */
import { parseBibEntries, parseBibStrings } from "../../writing/citations/bibliography.js";
import { readBibtexLibrary } from "../bibtex/bibtexReader.js";
import { decodeLatex } from "../bibtex/latex.js";
import { readRisLibrary } from "../formats/risReader.js";
import { buildFolderTree } from "../itemBuild.js";
import type { MigrationItem, MigrationLibrary } from "../model.js";

const splitTags = (raw: string | undefined): string[] => decodeLatex(raw ?? "").split(/\s*[,;]\s*/).map((tag) => tag.trim()).filter((tag) => tag !== "");

/** @returns `item` with `mendeley-tags` as its tags and the rest of its tags as keywords, when the entry has mendeley-tags. */
function splitTagsAndKeywords(item: MigrationItem, mendeleyTags: string[]): MigrationItem {
  if (mendeleyTags.length === 0) { return item; }
  const tags = [...new Set(mendeleyTags)];
  return { ...item, tags, keywords: item.tags.filter((tag) => !tags.includes(tag)) };
}

/** @returns the library a Mendeley export holds; `kind` is `mendeley`. */
export function readMendeleyLibrary(text: string, options: { name: string; format: "bibtex" | "ris" }): MigrationLibrary {
  const base = { name: options.name, kind: "mendeley" } as const;
  if (options.format === "ris") { return readRisLibrary(text, base); }
  const library = readBibtexLibrary(text, base);
  // The BibTeX reader gives one item per entry, in order.
  const entries = parseBibEntries(text, { strings: parseBibStrings(text) });
  const { collections, keys } = buildFolderTree(entries.map((entry) => {
    const group = decodeLatex(entry.fields.get("mendeley-groups") ?? "").trim();
    return group === "" ? [] : [group];
  }));
  const items = library.items.map((item, at) => {
    const tagged = splitTagsAndKeywords(item, splitTags(entries[at]?.fields.get("mendeley-tags")));
    return { ...tagged, collectionKeys: [...new Set([...tagged.collectionKeys, ...(keys[at] ?? [])])] };
  });
  return { ...library, collections: [...library.collections, ...collections], items };
}
