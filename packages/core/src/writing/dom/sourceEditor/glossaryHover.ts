// The glossary hover of the source editor: over a whole-word own term or a symbol macro written in the source (\eta), the term, its symbol typeset and its definition.
import { EditorView, hoverTooltip, type Tooltip } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import type { GlossaryTerm } from "../../../glossary/entry.js";
import { findGlossaryMatches } from "../../../reader/glossaryLookup.js";
import { loadCoreMath, renderMathInto } from "../../../qmd/dom/index.js";
import { renderElement } from "../../../ui/dom/index.js";
import { findCiteKeyOccurrences } from "../../citations/index.js";

export interface GlossaryHoverDeps {
  language: "latex" | "typst";
  /** The project's own entries that are not hidden. */
  entries(): Promise<readonly GlossaryTerm[]>;
  /** Loads MathJax for the symbol; core's when absent. */
  loadMath?: Parameters<typeof renderMathInto>[3];
}

/** Where the line's comment starts (an unescaped `%` in LaTeX, `//` in Typst), or the line's length. */
function commentStart(language: GlossaryHoverDeps["language"], line: string): number {
  if (language === "typst") {
    const at = line.search(/(?<!:)\/\//);
    return at < 0 ? line.length : at;
  }
  for (let index = 0; index < line.length; index++) {
    if (line[index] === "\\") { index++; continue; }
    if (line[index] === "%") return index;
  }
  return line.length;
}

/** The occurrences of a symbol macro as written; one ending in a letter does not run on into a longer command, and `\\eta` is a line break. */
function symbolOccurrences(line: string, symbol: string): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  const endsInLetter = /[A-Za-z]$/.test(symbol);
  for (let at = line.indexOf(symbol); at >= 0; at = line.indexOf(symbol, at + 1)) {
    let slashes = 0;
    while (line[at - 1 - slashes] === "\\") slashes++;
    if (slashes % 2 === 1) continue;
    if (endsInLetter && /[A-Za-z]/.test(line[at + symbol.length] ?? "")) continue;
    found.push({ start: at, end: at + symbol.length });
  }
  return found;
}

/**
 * The entry under `column` of `line`: a symbol macro (one starting with a backslash) as written, else a whole-word term or alias.
 * Hidden entries, comments and citation keys (the citation hover's) give nothing.
 */
export function findGlossaryHoverMatch(language: GlossaryHoverDeps["language"], line: string, column: number, entries: readonly GlossaryTerm[]): { start: number; end: number; entry: GlossaryTerm } | undefined {
  const code = line.slice(0, commentStart(language, line));
  if (column > code.length) return undefined;
  if (findCiteKeyOccurrences(language, code).some((cited) => column >= cited.start && column <= cited.end)) return undefined;
  const visible = entries.filter((entry) => !entry.hidden);
  const covers = (range: { start: number; end: number }): boolean => column >= range.start && column <= range.end;
  for (const entry of visible) {
    const symbol = entry.symbol?.trim();
    if (!symbol?.startsWith("\\")) continue;
    const hit = symbolOccurrences(code, symbol).find(covers);
    if (hit) return { ...hit, entry };
  }
  // Terms only: a symbol's Unicode form or a single letter would match all over the source.
  const terms = visible.map(({ symbol: _symbol, ...entry }) => entry);
  const match = findGlossaryMatches(code, terms).find(covers);
  if (!match) return undefined;
  const index = terms.findIndex((entry) => findGlossaryMatches(code.slice(match.start, match.end), [entry]).length > 0);
  const entry = visible[index];
  return entry ? { start: match.start, end: match.end, entry } : undefined;
}

function renderGlossaryHover(entry: GlossaryTerm, loadMath: NonNullable<GlossaryHoverDeps["loadMath"]>): HTMLElement {
  const title = renderElement("div", { class: "ls-glossary-hover-title" }, renderElement("span", { class: "ls-glossary-hover-term", text: entry.term }));
  if (entry.symbol) {
    const math = renderElement("span", { class: "ls-glossary-hover-symbol" });
    title.append(math);
    void renderMathInto(math, entry.symbol, false, loadMath);
  }
  return renderElement("div", { class: "ls-glossary-hover" }, title, renderElement("p", { class: "ls-glossary-hover-definition", text: entry.definition }));
}

export function createGlossaryHoverSource(deps: GlossaryHoverDeps): (view: EditorView, pos: number) => Promise<Tooltip | null> {
  const loadMath = deps.loadMath ?? loadCoreMath;
  return async (view, pos) => {
    const line = view.state.doc.lineAt(pos);
    const found = findGlossaryHoverMatch(deps.language, line.text, pos - line.from, await deps.entries());
    if (!found) return null;
    return { pos: line.from + found.start, end: line.from + found.end, above: true, create: () => ({ dom: renderGlossaryHover(found.entry, loadMath) }) };
  };
}

const glossaryHoverTheme = EditorView.theme({
  ".ls-glossary-hover": { padding: "var(--ls-space-3)", maxWidth: "32em", fontFamily: "var(--ls-font)", fontSize: "var(--ls-text-sm)", whiteSpace: "normal" },
  ".ls-glossary-hover-title": { display: "flex", alignItems: "baseline", gap: "var(--ls-space-2)" },
  ".ls-glossary-hover-term": { fontWeight: "bold", color: "var(--ls-fg)" },
  ".ls-glossary-hover-definition": { margin: "var(--ls-space-2) 0 0", color: "var(--ls-desc)" },
});

export function createGlossaryHover(deps: GlossaryHoverDeps): Extension {
  return [hoverTooltip(createGlossaryHoverSource(deps)), glossaryHoverTheme];
}
