/** Turns the files of a paper's LaTeX source (an arXiv e-print) into the facts the PDF reader uses. Pure: no IO, never throws. */
import { findMainFile, flattenSource } from "../equations/flatten.js";
import { removeComments } from "../latex/source.js";
import { findSpaceEnd, readDelimited } from "../latex/sourceCommands.js";
import { readBodyFacts } from "./bodyFacts.js";
import { collectGlossaryFacts } from "./glossaryFacts.js";
import { mergeBibEntries, readBibFile, readBibitems, readBiblatexBbl } from "./bibliography.js";
import type { PaperSourceFacts, SourceBibEntry } from "./types.js";

/** A file larger than this is skipped. */
export const MAX_SOURCE_FILE_CHARS = 2 * 1024 * 1024;
/** Files beyond this total are skipped, in name order. */
export const MAX_SOURCE_TOTAL_CHARS = 10 * 1024 * 1024;

const EMPTY: PaperSourceFacts = { sections: [], bibliography: [], anchors: [], labels: [] };
const BIB_COMMAND = /\\(bibliography|addbibresource|addglobalbib)\b/g;

/** The files within the size caps. */
function cappedFiles(files: ReadonlyMap<string, string>): Map<string, string> {
  const kept = new Map<string, string>();
  let total = 0;
  for (const [path, text] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    if (text.length > MAX_SOURCE_FILE_CHARS || total + text.length > MAX_SOURCE_TOTAL_CHARS) { continue; }
    total += text.length;
    kept.set(path, text);
  }
  return kept;
}

/** The main file: the one with \documentclass and \begin{document}, else one with \documentclass, else the only .tex file. */
function mainFileOf(files: Map<string, string>): string | undefined {
  const main = findMainFile(files);
  if (main !== undefined) { return main; }
  const tex = [...files.keys()].filter((path) => /\.tex$/i.test(path));
  return tex.find((path) => removeComments(files.get(path)!).includes("\\documentclass")) ?? (tex.length === 1 ? tex[0] : undefined);
}

const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/") + 1);

/** The .bib files `\bibliography{a,b}` and `\addbibresource{x.bib}` name, found beside the main file or by name; all .bib files when none is named. */
function bibFilesOf(files: Map<string, string>, text: string, main: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(BIB_COMMAND)) {
    let at = findSpaceEnd(text, match.index + match[0].length);
    const options = readDelimited(text, at, "[");
    if (options) { at = findSpaceEnd(text, options.next); }
    const group = readDelimited(text, at, "{");
    if (group) { names.push(...text.slice(group.start, group.end).split(",").map((name) => name.trim()).filter(Boolean)); }
  }
  const all = [...files.keys()].filter((path) => /\.bib$/i.test(path));
  const found = names.flatMap((name) => {
    const bare = name.replace(/^\.\//, "");
    const candidates = [`${folderOf(main)}${bare}`, `${folderOf(main)}${bare}.bib`, bare, `${bare}.bib`];
    const hit = candidates.find((candidate) => files.has(candidate));
    return hit === undefined ? [] : [hit];
  });
  return found.length > 0 ? [...new Set(found)] : all;
}

/** The .bbl files to read: the one named after the main file when present, else every .bbl. */
function bblFilesOf(files: Map<string, string>, main: string): string[] {
  const all = [...files.keys()].filter((path) => /\.bbl$/i.test(path));
  const own = main.replace(/\.tex$/i, ".bbl");
  return all.includes(own) ? [own] : all;
}

function readBibliography(files: Map<string, string>, flat: string, body: string, main: string): SourceBibEntry[] {
  const fromBib = bibFilesOf(files, flat, main).flatMap((path) => readBibFile(files.get(path)!));
  const fromBbl = bblFilesOf(files, main).flatMap((path) => {
    const text = files.get(path)!;
    return text.includes("\\entry{") ? readBiblatexBbl(text) : readBibitems(text);
  });
  const fromBody = body.includes("\\bibitem") ? readBibitems(body) : [];
  // A \bibitem lists what the PDF shows, so its text and label come first; the .bib fills the fields it lacks.
  return mergeBibEntries(fromBody, fromBbl, fromBib);
}

/** The facts of an e-print's files (path → text); empty facts when there is no main file or the input is unreadable. */
export function parsePaperSource(input: ReadonlyMap<string, string>): PaperSourceFacts {
  try {
    const files = cappedFiles(input);
    const main = mainFileOf(files);
    if (main === undefined) { return { ...EMPTY, bibliography: [...files.keys()].filter((path) => /\.bib$/i.test(path)).flatMap((path) => readBibFile(files.get(path)!)) }; }
    const flat = flattenSource(files, main);
    const begin = flat.indexOf("\\begin{document}");
    const start = begin >= 0 ? begin + "\\begin{document}".length : 0;
    const endAt = flat.indexOf("\\end{document}", start);
    const body = flat.slice(start, endAt >= 0 ? endAt : flat.length);
    return { ...readBodyFacts(body), bibliography: readBibliography(files, flat, body, main), glossary: collectGlossaryFacts(flat) };
  } catch {
    return { ...EMPTY };
  }
}
