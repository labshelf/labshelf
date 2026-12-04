// The languages a note's code cell can run, and how a fence language names one.
export type CellLanguage = "python" | "mathematica" | "r";

export const CELL_LANGUAGES: readonly CellLanguage[] = ["python", "mathematica", "r"];

const ALIASES: Readonly<Record<string, CellLanguage>> = { python: "python", mathematica: "mathematica", wolfram: "mathematica", wl: "mathematica", r: "r" };

const LABELS: Readonly<Record<CellLanguage, string>> = { python: "Python", mathematica: "Mathematica", r: "R" };

/** @returns the cell language a fence language names (case-insensitive; `wolfram` and `wl` are Mathematica), or undefined when it is not one. */
export function toCellLanguage(lang: string | null | undefined): CellLanguage | undefined {
  if (!lang) { return undefined; }
  const key = lang.toLowerCase();
  return Object.hasOwn(ALIASES, key) ? ALIASES[key] : undefined;
}

/** @returns the format of a raw block's fence language (`=latex` names `latex`), or undefined for a code language. */
export function rawFormatOf(lang: string | null | undefined): string | undefined {
  return lang?.startsWith("=") ? lang.slice(1) : undefined;
}

/** @returns whether `value` is one of CELL_LANGUAGES exactly (no aliases, case-sensitive). */
export function isCellLanguage(value: unknown): value is CellLanguage {
  return typeof value === "string" && (CELL_LANGUAGES as readonly string[]).includes(value);
}

/** @returns the name a view shows for `language`. */
export function cellLanguageLabel(language: CellLanguage): string {
  return LABELS[language];
}

/** The languages whose `#` starts a comment, so a cell's `#|` option lines are valid code there. */
const HASH_COMMENT: ReadonlySet<CellLanguage> = new Set<CellLanguage>(["python", "r"]);

/**
 * @returns the code a driver runs for a cell: `code` followed by the cell's figure option lines (`#| fig-…:` of `options`), so the R driver
 * reads `fig-width` and `fig-height` from them while the code keeps its line numbers. Mathematica, where `#|` is not a comment, gets `code` alone.
 */
export function cellRunCode(code: string, options: string, language: CellLanguage): string {
  const lines = options.split(/\r\n|\n|\r/).filter((line) => /^#\|\s*fig-/.test(line));
  if (lines.length === 0 || !HASH_COMMENT.has(language)) { return code; }
  const head = code === "" || code.endsWith("\n") ? code : `${code}\n`;
  return `${head}${lines.join("\n")}\n`;
}
