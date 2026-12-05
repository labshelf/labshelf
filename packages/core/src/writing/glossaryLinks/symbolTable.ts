/** Builds the LaTeX symbol table of a project's glossary between `% labshelf:glossary @<hash>` … `% labshelf:end glossary`, finds such blocks in a manuscript and tells whether each is fresh, stale or edited by hand. */
// CONTRACT: documents/contracts/library-format.md#symbol-tables
import { sha256Hex } from "../../drawing/drawingBlock.js";
import type { GlossaryTerm } from "../../glossary/entry.js";

type SymbolTableStyle = "tabular" | "nomencl" | "glossaries";

interface ScannedSymbolTable {
  /** Offsets of the start of the opening comment and the end of the closing comment (before its line break). */
  readonly from: number;
  readonly to: number;
  /** The hash the opening comment records. */
  readonly hash: string;
  /** The lines between the comments, as written. */
  readonly body: string;
}

const BEGIN = /^\s*%\s*labshelf:glossary\s+@([0-9a-f]{12})\s*$/;
const END = /^\s*%\s*labshelf:end\s+glossary\s*$/;
const ENVIRONMENT_LINE = /^\s*\\(?:begin|end)\{/;

const formatBegin = (hash: string): string => `% labshelf:glossary @${hash}`;
const FORMAT_END = "% labshelf:end glossary";

/** The body with environment lines (and so the column spec) dropped and whitespace collapsed, so layout edits do not count as hand edits. */
function normalizeBody(body: string): string {
  return body.split("\n")
    .filter((line) => !ENVIRONMENT_LINE.test(line))
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();
}

/** The hash a block records: the first 12 hex of the SHA-256 of its normalised body. */
function deriveBodyHash(body: string): string {
  return sha256Hex(normalizeBody(body)).slice(0, 12);
}

/** The text with every unescaped `%` comment removed, line breaks kept. */
function stripComments(text: string): string {
  return text.split("\n").map((line) => {
    for (let index = 0; index < line.length; index++) {
      if (line[index] === "\\") { index++; continue; }
      if (line[index] === "%") { return line.slice(0, index); }
    }
    return line;
  }).join("\n");
}

/** Where the symbol first occurs as written; a symbol ending in a letter must not run on into a longer command (`\eta` is not in `\etaup`). */
function findSymbol(text: string, symbol: string): number {
  const endsInLetter = /[A-Za-z]$/.test(symbol);
  let at = text.indexOf(symbol);
  while (at >= 0) {
    if (!endsInLetter || !/[A-Za-z]/.test(text[at + symbol.length] ?? "")) { return at; }
    at = text.indexOf(symbol, at + 1);
  }
  return -1;
}

/** One line of text with the characters that would break a row (`&`, `%`, `#`) escaped. */
function escapeDefinition(definition: string): string {
  return definition.replace(/\s+/g, " ").trim().replace(/(^|[^\\])([&%#])/g, "$1\\$2");
}

const labelOf = (id: string): string => `sym:${id.replace(/[^A-Za-z0-9:._-]/g, "-")}`;

function buildBody(rows: readonly GlossaryTerm[], style: SymbolTableStyle): string[] {
  switch (style) {
    case "glossaries":
      return [
        ...rows.map((row, index) => `\\newglossaryentry{${labelOf(row.id)}}{type=symbols, name={$${row.symbol!}$}, sort={${String(index + 1).padStart(4, "0")}}, description={${escapeDefinition(row.definition)}}}`),
        "\\glsaddall[types=symbols]",
        "\\printglossary[type=symbols]",
      ];
    case "nomencl":
      return [...rows.map((row) => `\\nomenclature{$${row.symbol!}$}{${escapeDefinition(row.definition)}}`), "\\printnomenclature"];
    case "tabular":
      return ["\\begin{tabular}{ll}", "Symbol & Meaning \\\\", "\\hline", ...rows.map((row) => `$${row.symbol!}$ & ${escapeDefinition(row.definition)} \\\\`), "\\end{tabular}"];
  }
}

/**
 * The symbol table of the non-hidden entries with a symbol that occurs in the sources outside comments, in order of first occurrence.
 * glossaries (or glossaries-extra) wins over nomencl; without either the table is a plain tabular. LaTeX only.
 */
export function buildSymbolTable(entries: readonly import("../../glossary/entry.js").GlossaryTerm[], sources: readonly string[], packages: ReadonlySet<string>): { readonly text: string; readonly style: "tabular" | "nomencl" | "glossaries"; readonly count: number } {
  const text = stripComments(sources.join("\n"));
  const rows = entries
    .filter((entry) => !entry.hidden && entry.symbol !== undefined && entry.symbol.trim() !== "")
    .map((entry, order) => ({ entry, order, at: findSymbol(text, entry.symbol!.trim()) }))
    .filter((row) => row.at >= 0)
    .sort((a, b) => a.at - b.at || a.order - b.order)
    .map(({ entry }) => ({ ...entry, symbol: entry.symbol!.trim() }));
  const style: SymbolTableStyle = packages.has("glossaries") || packages.has("glossaries-extra") ? "glossaries" : packages.has("nomencl") ? "nomencl" : "tabular";
  const body = buildBody(rows, style).join("\n");
  return { text: [formatBegin(deriveBodyHash(body)), body, FORMAT_END].join("\n"), style, count: rows.length };
}

/** Every block whose comments are well formed, in document order; a block without its closing comment is skipped. */
export function scanSymbolTables(text: string): readonly { readonly from: number; readonly to: number; readonly hash: string; readonly body: string }[] {
  const lines = text.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) { starts.push(offset); offset += line.length + 1; }
  const clean = (line: string): string => line.replace(/\r$/, "");
  const blocks: ScannedSymbolTable[] = [];
  for (let line = 0; line < lines.length; line++) {
    const begin = BEGIN.exec(clean(lines[line]!));
    if (!begin) { continue; }
    let close = line + 1;
    while (close < lines.length && !END.test(clean(lines[close]!)) && !BEGIN.test(clean(lines[close]!))) { close++; }
    if (close >= lines.length || !END.test(clean(lines[close]!))) { continue; }
    blocks.push({
      from: starts[line]! + (lines[line]!.length - lines[line]!.trimStart().length),
      to: starts[close]! + clean(lines[close]!).length,
      hash: begin[1]!,
      body: lines.slice(line + 1, close).map(clean).join("\n"),
    });
    line = close;
  }
  return blocks;
}

/**
 * The block against a fresh build (the whole text `buildSymbolTable` returns, or its body): fresh when untouched and current;
 * stale when untouched but the glossary changed; diverged when edited by hand and the glossary is unchanged; both when edited and changed.
 * Only a stale block may be rewritten without asking.
 */
export function symbolTableState(block: { readonly hash: string; readonly body: string }, fresh: string): "fresh" | "stale" | "diverged" | "both" {
  const freshBody = scanSymbolTables(fresh)[0]?.body ?? fresh;
  const untouched = deriveBodyHash(block.body) === block.hash;
  const changed = deriveBodyHash(freshBody) !== block.hash;
  if (untouched) { return changed ? "stale" : "fresh"; }
  if (normalizeBody(block.body) === normalizeBody(freshBody)) { return "fresh"; }
  return changed ? "both" : "diverged";
}
