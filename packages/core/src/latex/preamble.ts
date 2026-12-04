// The packages an inserted block needs in a LaTeX preamble: which of them the text does not load yet, and the one edit that
// adds them (with their setup lines, such as pgfplots' compat level) after the preamble's last package. DOM-free.

/** A package an insert needs: its name, the lines that set it up after it, and other packages that already provide it. */
export interface LatexPackage { name: string; setup?: readonly string[]; providedBy?: readonly string[] }

export const PGFPLOTS_COMPAT = "\\pgfplotsset{compat=1.18}";

/** The packages of each insert kind. */
export const LATEX_PACKAGES = {
  tikz: { name: "tikz", providedBy: ["pgfplots"] },
  pgfplots: { name: "pgfplots", setup: [PGFPLOTS_COMPAT] },
  booktabs: { name: "booktabs" },
  graphicx: { name: "graphicx", providedBy: ["graphics"] },
  listings: { name: "listings", setup: ["\\lstset{basicstyle=\\ttfamily\\small, columns=fullflexible, showstringspaces=false, breaklines=true}"] },
  minted: { name: "minted" },
} as const satisfies Record<string, LatexPackage>;

const USEPACKAGE = /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g;

/** The packages the text's preamble loads, comments skipped; empty when the text has no preamble. */
export function loadedPackages(text: string): Set<string> {
  const begin = text.indexOf("\\begin{document}");
  const preamble = (begin < 0 ? text : text.slice(0, begin)).replace(/(^|[^\\])%.*$/gm, "$1");
  const names = new Set<string>();
  for (const match of preamble.matchAll(USEPACKAGE)) for (const name of match[1]!.split(",")) names.add(name.trim());
  return names;
}

/** The edit that loads the missing packages in a file with a preamble. */
export interface PackageEdit { at: number; insert: string; added: string[] }

/**
 * Where and what to insert so the text's preamble loads every package of `needed`: after the line of the preamble's last
 * \usepackage (else after \documentclass), one line per missing package followed by its setup. Null when nothing is missing;
 * `{ missing }` when the text has no preamble of its own (a file \input from a main file), so the caller can name them.
 */
export function packageEdit(text: string, needed: readonly LatexPackage[]): PackageEdit | { missing: string[] } | null {
  const loaded = loadedPackages(text);
  const missing = needed.filter((p, i) => !loaded.has(p.name) && !(p.providedBy ?? []).some((name) => loaded.has(name)) && needed.findIndex((q) => q.name === p.name) === i);
  if (missing.length === 0) return null;
  const documentClass = text.indexOf("\\documentclass");
  const begin = text.indexOf("\\begin{document}");
  if (documentClass < 0 || begin < 0 || begin < documentClass) return { missing: missing.map((p) => p.name) };
  const preamble = text.slice(0, begin);
  const last = Math.max(preamble.lastIndexOf("\\usepackage"), documentClass);
  const lineEnd = text.indexOf("\n", last);
  const at = lineEnd < 0 || lineEnd > begin ? begin : lineEnd;
  const lines = missing.flatMap((p) => [`\\usepackage{${p.name}}`, ...(p.setup ?? [])]);
  return { at, insert: at === begin ? `${lines.join("\n")}\n` : `\n${lines.join("\n")}`, added: missing.map((p) => p.name) };
}
