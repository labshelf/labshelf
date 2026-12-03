/** Reads a paper source's bibliography: .bib entries through the BibTeX reader, `\bibitem`s of a .bbl or thebibliography, and biblatex .bbl entries. */
import { extractDoi } from "../import/identifiers/doi.js";
import { ARXIV_ID_SOURCE, normalizeArxivIdentifier } from "../import/identifiers/arxiv.js";
import { findSpaceEnd, readDelimited } from "../latex/sourceCommands.js";
import { readBibtexLibrary } from "../migration/bibtex/bibtexReader.js";
import { decodeLatex } from "../migration/bibtex/latex.js";
import { latexToPlain } from "./plainText.js";
import type { SourceBibEntry } from "./types.js";

const ARXIV_IN_TEXT = new RegExp(`arxiv[:\\s/]*(?:abs\\/)?(${ARXIV_ID_SOURCE})`, "i");
const URL_IN_TEXT = /\\(?:url|href)\s*\{([^{}]+)\}/;

/** The entries of one .bib text, keyed by their cite key; a missing title stays absent. */
export function readBibFile(text: string): SourceBibEntry[] {
  return readBibtexLibrary(text, { name: "source" }).items.map((item) => {
    const { fields } = item;
    const key = item.citeKey ?? item.key;
    const entry: SourceBibEntry = { key };
    // The reader falls back to the key for a missing title.
    if (fields.title !== "" && fields.title !== key) { entry.title = fields.title; }
    if (fields.authors.length > 0) { entry.authors = fields.authors; }
    if (fields.year !== undefined) { entry.year = fields.year; }
    if (fields.venue !== undefined) { entry.journal = fields.venue; }
    if (fields.doi !== undefined) { entry.doi = fields.doi; }
    if (fields.url !== undefined) { entry.url = fields.url; }
    const arxivId = fields.arxiv === undefined ? undefined : normalizeArxivIdentifier(fields.arxiv);
    if (arxivId !== undefined) { entry.arxivId = arxivId; }
    return entry;
  });
}

/** Identifiers a typeset reference names in its raw LaTeX: DOI, arXiv id and URL. */
function identifiersOf(raw: string): Pick<SourceBibEntry, "doi" | "arxivId" | "url"> {
  const doi = extractDoi(raw.replace(/\\(?:url|href)\s*\{([^{}]*)\}/g, " $1 "));
  const arxiv = ARXIV_IN_TEXT.exec(raw)?.[1];
  const arxivId = arxiv === undefined ? undefined : normalizeArxivIdentifier(arxiv);
  const url = URL_IN_TEXT.exec(raw)?.[1]?.trim();
  return { ...(doi ? { doi } : {}), ...(arxivId ? { arxivId } : {}), ...(url ? { url } : {}) };
}

/** Every `\bibitem[label]{key} text` of `text` (a .bbl or a thebibliography environment), in order. */
export function readBibitems(text: string): SourceBibEntry[] {
  const found: SourceBibEntry[] = [];
  const starts = [...text.matchAll(/\\bibitem\b/g)].map((match) => match.index);
  starts.forEach((start, i) => {
    let at = findSpaceEnd(text, start + "\\bibitem".length);
    const label = readDelimited(text, at, "[");
    if (label) { at = findSpaceEnd(text, label.next); }
    const keyGroup = readDelimited(text, at, "{");
    if (!keyGroup) { return; }
    const key = text.slice(keyGroup.start, keyGroup.end).trim();
    if (key === "") { return; }
    let end = starts[i + 1] ?? text.length;
    const close = text.indexOf("\\end{thebibliography}", keyGroup.next);
    if (close >= 0 && close < end) { end = close; }
    const raw = text.slice(keyGroup.next, end);
    const plain = latexToPlain(raw.replace(/\\(?:url|href)\s*\{([^{}]*)\}/g, " $1 "), { math: "approx" });
    const labelText = label ? decodeLatex(text.slice(label.start, label.end)) : "";
    found.push({ key, ...(labelText !== "" ? { label: labelText } : {}), ...(plain !== "" ? { text: plain } : {}), ...identifiersOf(raw) });
  });
  return found;
}

/** The value of `\field{name}{value}` or `\verb{name} \verb value \endverb` inside one biblatex .bbl entry. */
function bblField(entry: string, name: string): string | undefined {
  const field = new RegExp(String.raw`\\field\{${name}\}`).exec(entry);
  if (field) {
    const group = readDelimited(entry, findSpaceEnd(entry, field.index + field[0].length), "{");
    if (group) { return decodeLatex(entry.slice(group.start, group.end)) || undefined; }
  }
  const verb = new RegExp(String.raw`\\verb\{${name}\}\s*\\verb\s+([\s\S]*?)\\endverb`).exec(entry);
  return verb?.[1]?.trim() || undefined;
}

/** The authors of a biblatex .bbl entry, from its `\name{author}` list ("given family"). */
function bblAuthors(entry: string): string[] {
  const list = /\\name\{author\}\{\d+\}\{[^{}]*\}\{/.exec(entry);
  if (!list) { return []; }
  const group = readDelimited(entry, list.index + list[0].length - 1, "{");
  const names = group ? entry.slice(group.start, group.end) : "";
  const part = (chunk: string, name: string): string => decodeLatex(new RegExp(String.raw`(?:^|[\s,])${name}=\{((?:[^{}]|\{[^{}]*\})*)\}`).exec(chunk)?.[1] ?? "");
  return names.split(/\}\}%?\s*\{\{/).map((chunk) => [part(chunk, "given"), part(chunk, "family")].filter(Boolean).join(" ")).filter((name) => name !== "");
}

/** The entries of a biblatex .bbl (`\entry{key}{type}{}` … `\endentry`). */
export function readBiblatexBbl(text: string): SourceBibEntry[] {
  const found: SourceBibEntry[] = [];
  for (const match of text.matchAll(/\\entry\{([^{}]+)\}\{[^{}]*\}\{[^{}]*\}([\s\S]*?)\\endentry/g)) {
    const [, key, body] = match as unknown as [string, string, string];
    const entry: SourceBibEntry = { key: key.trim() };
    const title = bblField(body, "title");
    const year = Number(/\d{4}/.exec(bblField(body, "year") ?? bblField(body, "date") ?? "")?.[0]);
    const journal = bblField(body, "journaltitle") ?? bblField(body, "booktitle");
    const doi = extractDoi(bblField(body, "doi"));
    const url = bblField(body, "url");
    const eprint = bblField(body, "eprint");
    const arxivId = eprint === undefined ? undefined : normalizeArxivIdentifier(eprint);
    const label = bblField(body, "labelalpha") ?? bblField(body, "shorthand");
    const authors = bblAuthors(body);
    Object.assign(entry, {
      ...(label ? { label } : {}), ...(title ? { title } : {}), ...(authors.length ? { authors } : {}), ...(year ? { year } : {}),
      ...(journal ? { journal } : {}), ...(doi ? { doi } : {}), ...(url ? { url } : {}), ...(arxivId ? { arxivId } : {}),
    });
    found.push(entry);
  }
  return found;
}

/** Merges entries by key, in first-seen order; a later entry fills the fields an earlier one lacks. */
export function mergeBibEntries(...lists: SourceBibEntry[][]): SourceBibEntry[] {
  const byKey = new Map<string, SourceBibEntry>();
  for (const entry of lists.flat()) {
    const known = byKey.get(entry.key);
    byKey.set(entry.key, known ? { ...entry, ...known } : entry);
  }
  return [...byKey.values()];
}
