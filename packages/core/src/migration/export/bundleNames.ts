/** Names the files of the export zip: `files/<folder>/<Author Year - Title>` per paper, safe on every file system, at most 120 characters, unique per folder. */

import { deriveFamilyName } from "../../library/record.js";

// Path separators, Windows-reserved characters and control characters; braces too, because library.bib strips them from its file field.
const UNSAFE_CHARS = /[/\\:*?"<>|{}\u0000-\u001f\u007f]/g;
const MAX_BASE_LENGTH = 120;

function clean(text: string): string {
  return text.replace(UNSAFE_CHARS, " ").replace(/\s+/g, " ").replace(/[\s.]+$/, "").trim();
}

function cutOnWord(base: string): string {
  if (base.length <= MAX_BASE_LENGTH) { return base; }
  const space = base.lastIndexOf(" ", MAX_BASE_LENGTH);
  return clean(base.slice(0, space > 0 ? space : MAX_BASE_LENGTH));
}

function deriveBase(paper: { authors?: readonly string[] | undefined; year?: number | undefined; title: string }): string {
  const first = paper.authors?.find((author) => author.trim() !== "");
  const family = first === undefined ? "" : clean(deriveFamilyName(first));
  return cutOnWord(`${family === "" ? "Unknown" : family}${paper.year === undefined ? "" : ` ${paper.year}`} - ${clean(paper.title) || "Untitled"}`);
}

/**
 * @returns paperId -> `files/<folder>/<base>` without extension, `base` being `<first author family> <year> - <title>` (`Unknown` without an author,
 * no year when missing); names that collide ignoring case within one folder get ` (2)`, ` (3)` in the order of `papers`.
 */
export function deriveBundleNames(papers: ReadonlyArray<{ paperId: string; folder: string; authors?: readonly string[] | undefined; year?: number | undefined; title: string }>): Map<string, string> {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const paper of papers) {
    const base = deriveBase(paper);
    let candidate = base;
    for (let n = 2; taken.has(`${paper.folder}\n${candidate.toLowerCase()}`); n++) { candidate = `${base} (${n})`; }
    taken.add(`${paper.folder}\n${candidate.toLowerCase()}`);
    names.set(paper.paperId, ["files", ...(paper.folder === "" ? [] : [paper.folder]), candidate].join("/"));
  }
  return names;
}
