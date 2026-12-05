/** Reads glossary facts from a paper's flattened LaTeX source: macros, glossary commands, "where $x$ is" and "let $x$ be" sentences, and defining formulae. Pure. */
import { removeComments, scanLatexSource } from "../latex/source.js";
import { findSpaceEnd, readDelimited } from "../latex/sourceCommands.js";
import { latexToPlain } from "./plainText.js";

export interface SourceGlossaryFacts { readonly macros: readonly { readonly name: string; readonly body: string; readonly operator: boolean }[]; readonly entries: readonly { readonly kind: "nomenclature" | "acronym" | "glossaryentry" | "where" | "let" | "formula"; readonly symbol?: string; readonly term?: string; readonly definition: string; readonly section?: string }[] }

type Entry = SourceGlossaryFacts["entries"][number];
type Macro = SourceGlossaryFacts["macros"][number];

/** A definition longer than this is cut. */
const MAX_DEFINITION_CHARS = 300;
/** A sentence is not read past this many characters. */
const MAX_SENTENCE_CHARS = 1500;

const INLINE_MATH = String.raw`\$(?:[^$])+?\$|\\\((?:[^\\]|\\(?!\)))+?\\\)`;
const WHERE_VERBS = String.raw`is\s+defined\s+as|is|are|denotes|denote|represents|represent|stands\s+for|refers\s+to`;
const LET_VERBS = String.raw`be|denote|denotes`;
const SECTION = /\\(?:sub)*section\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/g;
const MATH_SEGMENT = /\$\$([\s\S]+?)\$\$|\$((?:[^$])+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\\begin\{(equation|displaymath)\*?\}([\s\S]+?)\\end\{\5\*?\}/g;
const SYMBOL = String.raw`(?:\\(?:hat|bar|tilde|vec|dot|mathbf|mathbb|mathcal|mathrm|boldsymbol|bm)\s*\{[^{}]+\}|\\[A-Za-z]+|[A-Za-z])(?:\s*[_^]\s*(?:\{[^{}]*\}|\\[A-Za-z]+|[A-Za-z0-9]))*`;
const DEFINING = new RegExp(String.raw`^\s*(${SYMBOL})\s*(?::=|=|\\coloneqq|\\triangleq|\\equiv|\\doteq)(?!=)`);

/** Plain text of a LaTeX definition, at most MAX_DEFINITION_CHARS. */
function plainDefinition(latex: string): string {
  const plain = latexToPlain(latex, { math: "approx" }).replace(/\s+/g, " ").trim().replace(/[\s,;:]+$/, "");
  return plain.length > MAX_DEFINITION_CHARS ? plain.slice(0, MAX_DEFINITION_CHARS).trimEnd() : plain;
}

/** The symbol of a math snippet: delimiters dropped, and a trailing `\in …` or `: …` type annotation cut. */
function symbolOf(math: string): string {
  const inner = math.replace(/^\$+|\$+$/g, "").replace(/^\\\(|\\\)$/g, "").trim();
  return inner.split(/\s*(?:\\in\b|\\subset(?:eq)?\b|\\colon\b|:(?!=)|\\sim\b|>|<|\\geq?\b|\\leq?\b)/)[0]!.trim();
}

/** The offset where the sentence holding `from` ends: a full stop outside math, a blank line, or a block command. */
function sentenceEnd(text: string, from: number): number {
  const limit = Math.min(text.length, from + MAX_SENTENCE_CHARS);
  let inMath = false;
  for (let i = from; i < limit; i++) {
    const char = text[i]!;
    if (char === "\\") {
      if (!inMath && /^\\(?:end|begin|section|subsection|paragraph|par|item)\b/.test(text.slice(i, i + 12))) { return i; }
      i++;
      continue;
    }
    if (char === "$") { inMath = !inMath; continue; }
    if (inMath) { continue; }
    if (char === "\n" && /^\n\s*\n/.test(text.slice(i, i + 4))) { return i; }
    if ((char === "." || char === "?" || char === "!") && (i + 1 >= text.length || /[\s\\]/.test(text[i + 1]!))) { return i; }
  }
  return limit;
}

/** The (symbol, definition) pairs of the tail of a "where"/"let" clause: `$a$ is X, $b$ is Y and $c$ is Z`. */
function definitionsIn(tail: string, verbs: string): { symbol: string; latex: string }[] {
  const pattern = new RegExp(String.raw`(${INLINE_MATH})\s*,?\s*(?:${verbs})\s+`, "g");
  const hits = [...tail.matchAll(pattern)];
  const found: { symbol: string; latex: string }[] = [];
  if (hits.length === 0 || tail.slice(0, hits[0]!.index).trim() !== "") { return found; }
  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i]!;
    const start = hit.index + hit[0].length;
    let end = tail.length;
    const next = hits[i + 1];
    let stop = false;
    if (next) {
      const between = tail.slice(start, next.index);
      const separator = /(?:,|;|\band\b|,\s*and\b)\s*$/.exec(between);
      if (separator) { end = start + separator.index; } else { stop = true; }
    }
    found.push({ symbol: symbolOf(hit[1]!), latex: tail.slice(start, end) });
    if (stop) { break; }
  }
  return found;
}

/** The title of the section around each offset. */
function sectionsOf(body: string): (at: number) => string | undefined {
  const marks = [...body.matchAll(SECTION)].map((match) => ({ at: match.index, title: plainDefinition(match[1]!) }));
  return (at) => {
    let title: string | undefined;
    for (const mark of marks) { if (mark.at <= at) { title = mark.title || undefined; } else { break; } }
    return title;
  };
}

/** The groups `{…}` read in a row after `at`, skipping one optional `[…]` first. */
function readGroups(text: string, at: number, count: number): string[] | undefined {
  let i = findSpaceEnd(text, at);
  const options = readDelimited(text, i, "[");
  if (options) { i = findSpaceEnd(text, options.next); }
  const groups: string[] = [];
  for (let n = 0; n < count; n++) {
    const group = readDelimited(text, i, "{");
    if (!group) { return undefined; }
    groups.push(text.slice(group.start, group.end));
    i = findSpaceEnd(text, group.next);
  }
  return groups;
}

/** The `key=value` pairs of a glossaries key list, braces around values removed. */
function keyValues(list: string): Map<string, string> {
  const values = new Map<string, string>();
  let depth = 0;
  let from = 0;
  const parts: string[] = [];
  for (let i = 0; i <= list.length; i++) {
    const char = list[i];
    if (char === "{") { depth++; } else if (char === "}") { depth--; } else if ((char === "," && depth === 0) || i === list.length) {
      parts.push(list.slice(from, i));
      from = i + 1;
    }
  }
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq < 0) { continue; }
    const value = part.slice(eq + 1).trim();
    values.set(part.slice(0, eq).trim().toLowerCase(), value.startsWith("{") && value.endsWith("}") ? value.slice(1, -1) : value);
  }
  return values;
}

function commandEntries(text: string, sectionAt: (at: number) => string | undefined, offset: number): Entry[] {
  const entries: Entry[] = [];
  for (const match of text.matchAll(/\\(nomenclature|newacronym|newglossaryentry)\b/g)) {
    const command = match[1]!;
    const after = match.index + match[0].length;
    const section = match.index >= offset ? sectionAt(match.index - offset) : undefined;
    const at = section === undefined ? {} : { section };
    if (command === "nomenclature") {
      const groups = readGroups(text, after, 2);
      const definition = groups && plainDefinition(groups[1]!);
      if (groups && definition) { entries.push({ kind: "nomenclature", symbol: symbolOf(groups[0]!), definition, ...at }); }
    } else if (command === "newacronym") {
      const groups = readGroups(text, after, 3);
      const term = groups && plainDefinition(groups[1]!);
      const definition = groups && plainDefinition(groups[2]!);
      if (term && definition) { entries.push({ kind: "acronym", term, definition, ...at }); }
    } else {
      const groups = readGroups(text, after, 2);
      if (!groups) { continue; }
      const values = keyValues(groups[1]!);
      const definition = plainDefinition(values.get("description") ?? "");
      if (!definition) { continue; }
      const term = plainDefinition(values.get("name") ?? "") || groups[0]!.trim();
      const symbol = values.get("symbol");
      entries.push({ kind: "glossaryentry", term, definition, ...(symbol ? { symbol: symbolOf(symbol) } : {}), ...at });
    }
  }
  return entries;
}

function sentenceEntries(body: string, sectionAt: (at: number) => string | undefined): Entry[] {
  const entries: (Entry & { at: number })[] = [];
  const clauses: { kind: "where" | "let"; pattern: RegExp; verbs: string }[] = [
    { kind: "where", pattern: /\bwhere\b/g, verbs: WHERE_VERBS },
    { kind: "let", pattern: /\b[Ll]et\b/g, verbs: LET_VERBS },
  ];
  for (const clause of clauses) {
    for (const match of body.matchAll(clause.pattern)) {
      const start = match.index + match[0].length;
      for (const { symbol, latex } of definitionsIn(body.slice(start, sentenceEnd(body, start)), clause.verbs)) {
        const definition = plainDefinition(latex);
        if (!symbol || !definition) { continue; }
        const section = sectionAt(match.index);
        entries.push({ kind: clause.kind, symbol, definition, ...(section === undefined ? {} : { section }), at: match.index });
      }
    }
  }
  return entries.sort((a, b) => a.at - b.at).map(({ at: _at, ...entry }) => entry);
}

function formulaEntries(body: string, sectionAt: (at: number) => string | undefined): Entry[] {
  const entries: Entry[] = [];
  for (const match of body.matchAll(MATH_SEGMENT)) {
    const inner = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[6] ?? "";
    if (/&|\\\\/.test(inner)) { continue; }
    const defining = DEFINING.exec(inner);
    if (!defining) { continue; }
    const after = match.index + match[0].length;
    // The prose after the formula, stopped before a following "where" clause, which names other symbols.
    const prose = body.slice(after, sentenceEnd(body, after)).split(/,?\s*\bwhere\b/)[0]!;
    const definition = plainDefinition(prose.replace(/^[\s,;:]+/, ""));
    if (definition.split(/\s+/).filter((word) => /\p{L}/u.test(word)).length < 2) { continue; }
    const section = sectionAt(match.index);
    entries.push({ kind: "formula", symbol: defining[1]!.trim(), definition, ...(section === undefined ? {} : { section }) });
  }
  return entries;
}

/** The glossary facts of a flattened source; comments are ignored, prose facts are read from the document body only. */
export function collectGlossaryFacts(flatSource: string): SourceGlossaryFacts {
  try {
    const text = removeComments(flatSource);
    const macros: Macro[] = scanLatexSource(flatSource).macros.map((macro) => {
      const operator = macro.command === "DeclareMathOperator";
      // The scanner reads an operator's body as `\operatorname{Tr}`; the operator flag already says so, so the body is the name shown.
      return { name: macro.name, body: operator ? macro.body.replace(/^\\operatorname\*?\{([\s\S]*)\}$/, "$1") : macro.body, operator };
    });
    const begin = text.indexOf("\\begin{document}");
    const offset = begin >= 0 ? begin + "\\begin{document}".length : 0;
    const endAt = text.indexOf("\\end{document}", offset);
    // `\$` is masked so an escaped dollar does not open math; the length is kept.
    const body = text.slice(offset, endAt >= 0 ? endAt : text.length).replace(/\\\$/g, "  ");
    const sectionAt = sectionsOf(body);
    const entries = [...commandEntries(text, sectionAt, offset), ...sentenceEntries(body, sectionAt), ...formulaEntries(body, sectionAt)];
    return { macros, entries };
  } catch {
    return { macros: [], entries: [] };
  }
}
