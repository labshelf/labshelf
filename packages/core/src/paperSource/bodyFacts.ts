/** Reads the body of a flattened LaTeX source in one pass: headings, the abstract, labels with their environment, and cite/ref anchors with the words around them. */
import { findSpaceEnd, readDelimited, SECTION_LEVELS } from "../latex/sourceCommands.js";
import { blankMath, latexToPlain, plainWords } from "./plainText.js";
import type { SourceAnchor, SourceAnchorKind, SourceLabel, SourceSection } from "./types.js";

/** How many words `before` and `after` hold at most. */
const ANCHOR_CONTEXT_WORDS = 8;

const COMMAND = /\\([A-Za-z]+)(\*?)/g;
const REF_KINDS: ReadonlyMap<string, SourceAnchorKind> = new Map([
  ["ref", "ref"], ["pageref", "ref"], ["nameref", "ref"], ["vref", "ref"], ["Vref", "ref"],
  ["eqref", "eqref"], ["autoref", "autoref"], ["cref", "cref"], ["Cref", "cref"], ["cpageref", "cref"], ["Cpageref", "cref"],
]);
const CITE = /^(?:[A-Za-z]*cite[a-z]*|[A-Z][a-z]*cite[a-z]*)$/i;
/** Cite-like commands that put nothing in the text where they stand. */
const SILENT_CITES = new Set(["nocite"]);

export interface BodyFacts {
  sections: SourceSection[];
  abstract?: string;
  labels: SourceLabel[];
  anchors: SourceAnchor[];
}

interface PendingAnchor { start: number; end: number; anchor: Omit<SourceAnchor, "before" | "after"> }

const keysOf = (raw: string): string[] => raw.split(",").map((key) => key.trim()).filter((key) => key !== "" && !key.includes("#"));

/** Reads the optional `[..]` groups and the mandatory `{keys}` group(s) after a cite or ref command; `multi` reads every following group (`\cites`). */
function readAnchorArgs(text: string, after: number, multi: boolean): { keys: string[]; note?: string; end: number } | undefined {
  let at = after;
  let note: string | undefined;
  const keys: string[] = [];
  for (;;) {
    const next = findSpaceEnd(text, at);
    const optional = readDelimited(text, next, "[");
    if (optional) { note = text.slice(optional.start, optional.end); at = optional.next; continue; }
    const group = readDelimited(text, next, "{");
    if (!group) { break; }
    keys.push(...keysOf(text.slice(group.start, group.end)));
    at = group.next;
    if (!multi) { break; }
  }
  if (keys.length === 0) { return undefined; }
  const plainNote = note === undefined ? "" : latexToPlain(note);
  return { keys, end: at, ...(plainNote !== "" ? { note: plainNote } : {}) };
}

function readSectionTitle(text: string, after: number): { title: string; end: number } | undefined {
  let at = findSpaceEnd(text, after);
  const short = readDelimited(text, at, "[");
  if (short) { at = findSpaceEnd(text, short.next); }
  const group = readDelimited(text, at, "{");
  return group ? { title: latexToPlain(text.slice(group.start, group.end), { math: "approx" }), end: group.next } : undefined;
}

/** Fills `before` and `after` from the plain words of the text between anchors. */
function placeAnchors(body: string, pending: PendingAnchor[]): SourceAnchor[] {
  const masked = blankMath(body);
  const segments: string[][] = [];
  let from = 0;
  for (const { start, end } of pending) {
    segments.push(plainWords(latexToPlain(masked.slice(from, Math.max(from, start)))));
    from = Math.max(from, end);
  }
  segments.push(plainWords(latexToPlain(masked.slice(from))));
  const take = (indexes: number[], fromEnd: boolean): string => {
    const words: string[] = [];
    for (const index of indexes) {
      const segment = segments[index]!;
      const need = ANCHOR_CONTEXT_WORDS - words.length;
      if (fromEnd) { words.unshift(...segment.slice(Math.max(0, segment.length - need))); } else { words.push(...segment.slice(0, need)); }
      if (words.length >= ANCHOR_CONTEXT_WORDS) { break; }
    }
    return words.join(" ");
  };
  return pending.map(({ anchor }, i) => {
    const back = Array.from({ length: i + 1 }, (_, k) => i - k);
    const ahead = Array.from({ length: segments.length - i - 1 }, (_, k) => i + 1 + k);
    return { ...anchor, before: take(back, true), after: take(ahead, false) };
  });
}

/** The facts of `body`, the text between `\begin{document}` and `\end{document}` with comments removed. */
export function readBodyFacts(body: string): BodyFacts {
  const sections: SourceSection[] = [];
  const labels: SourceLabel[] = [];
  const pending: PendingAnchor[] = [];
  const envs: string[] = [];
  let lastHeading = "document";
  let appendix = false;
  let abstract: string | undefined;
  let skipUntil = 0;
  for (const match of body.matchAll(COMMAND)) {
    const start = match.index;
    if (start < skipUntil) { continue; }
    const [whole, command, star] = match as unknown as [string, string, string];
    const after = start + whole.length;
    if (command === "begin" || command === "end") {
      const group = readDelimited(body, findSpaceEnd(body, after), "{");
      if (!group) { continue; }
      const name = body.slice(group.start, group.end).trim();
      if (command === "begin") {
        envs.push(name);
        if (name === "abstract" && abstract === undefined) {
          const close = body.indexOf("\\end{abstract}", group.next);
          if (close >= 0) { abstract = latexToPlain(body.slice(group.next, close), { math: "approx" }); }
        }
      } else {
        const open = envs.lastIndexOf(name);
        if (open >= 0) { envs.length = open; }
      }
      skipUntil = group.next;
    } else if (command === "appendix") {
      appendix = true;
    } else if (SECTION_LEVELS.has(command) && SECTION_LEVELS.get(command)! <= 3) {
      const read = readSectionTitle(body, after);
      if (!read) { continue; }
      lastHeading = command;
      sections.push({ title: read.title, level: SECTION_LEVELS.get(command)!, ...(star === "*" ? { starred: true as const } : {}), ...(appendix ? { appendix: true as const } : {}) });
    } else if (command === "label") {
      const group = readDelimited(body, findSpaceEnd(body, after), "{");
      const key = group ? body.slice(group.start, group.end).trim() : "";
      if (key !== "" && !key.includes("#")) { labels.push({ key, env: envs.at(-1) ?? lastHeading }); }
    } else if (REF_KINDS.has(command) || (CITE.test(command) && !SILENT_CITES.has(command))) {
      const args = readAnchorArgs(body, after, REF_KINDS.has(command) ? false : command.endsWith("cites"));
      if (!args) { continue; }
      const kind = REF_KINDS.get(command) ?? "cite";
      pending.push({ start, end: args.end, anchor: { kind, command, keys: args.keys, ...(args.note !== undefined ? { note: args.note } : {}) } });
      skipUntil = args.end;
    }
  }
  return { sections, labels, anchors: placeAnchors(body, pending), ...(abstract ? { abstract } : {}) };
}
