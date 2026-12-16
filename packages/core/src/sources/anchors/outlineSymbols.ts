/** Lists the declarations of a source file, or the headings of a Markdown file, by the file's extension. */
import { listCodeSymbols } from "../../writing/codeLinks/index.js";
import { outlineJavaScript, outlineJulia, outlineR, outlineWolfram } from "./codeOutline.js";
import { outlineLean } from "./leanOutline.js";
import { outlineMarkdown } from "./markdownOutline.js";
import type { OutlineSymbol } from "./outlineSymbol.js";
import { normalizeLineEndings, type LineRange } from "./textLines.js";

const OUTLINES = new Map<string, (text: string) => OutlineSymbol[]>([
  ["lean", outlineLean], ["py", outlinePython], ["pyi", outlinePython], ["r", outlineR], ["jl", outlineJulia], ["wl", outlineWolfram], ["wls", outlineWolfram],
  ...["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"].map((extension) => [extension, outlineJavaScript] as const),
  ...["md", "markdown", "qmd", "rmd"].map((extension) => [extension, outlineMarkdown] as const),
]);

/** The file's declarations in source order, a name declared twice listed twice; none for a language it does not know. */
export function outlineSymbols(path: string, text: string): OutlineSymbol[] {
  const extension = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase();
  // A byte order mark would hide a declaration on the first line.
  return OUTLINES.get(extension ?? "")?.(normalizeLineEndings(text).replace(/^\uFEFF/, " ")) ?? [];
}

function outlinePython(text: string): OutlineSymbol[] {
  return listCodeSymbols("python", text).map((symbol) => ({
    name: symbol.name, kind: symbol.kind, lines: { start: symbol.startLine + 1, end: symbol.endLine + 1 },
  }));
}

/** The innermost declaration that contains every line of the range. */
export function findSymbolAround(symbols: readonly OutlineSymbol[], range: LineRange): OutlineSymbol | undefined {
  let best: OutlineSymbol | undefined;
  for (const symbol of symbols) {
    if (symbol.lines.start > range.start || symbol.lines.end < range.end) { continue; }
    if (!best || symbol.lines.end - symbol.lines.start <= best.lines.end - best.lines.start) { best = symbol; }
  }
  return best;
}
