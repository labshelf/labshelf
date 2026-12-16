/** One declaration of a file's outline, and the dotted names nested declarations get. */
import type { LineRange } from "./textLines.js";

export type OutlineKind =
  | "theorem" | "lemma" | "def" | "abbrev" | "structure" | "class" | "inductive" | "instance" | "axiom"
  | "function" | "method" | "macro" | "struct" | "type" | "module" | "interface" | "enum" | "namespace" | "variable" | "heading";

export interface OutlineSymbol {
  /** The full name, dotted from what encloses it: `Foo.bar`. A heading keeps its text alone. */
  name: string;
  kind: OutlineKind;
  lines: LineRange;
  /** Lean only: the declaration's own text contains `sorry` or `admit`, or it is an `axiom`. Nothing it uses is checked. */
  unproved?: "sorry" | "axiom";
  /** Markdown only: 1 to 6. */
  level?: number;
}

/** Prefixes each name with the names of the declarations around it; the input is in order of its first lines. */
export function nestSymbols(found: readonly OutlineSymbol[]): OutlineSymbol[] {
  const open: OutlineSymbol[] = [];
  return found.map((symbol) => {
    while (open.length > 0 && open[open.length - 1]!.lines.end < symbol.lines.start) { open.pop(); }
    const parent = open[open.length - 1];
    const inside = parent && symbol.lines.end <= parent.lines.end && symbol.lines.start > parent.lines.start;
    const nested = inside ? { ...symbol, name: `${parent.name}.${symbol.name}` } : symbol;
    open.push(nested);
    return nested;
  });
}
