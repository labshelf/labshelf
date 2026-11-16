// Names the note file of a project's LaTeX or Typst source: every note written on `<source>` lives in one `notes/<source>.qmd`.
// CONTRACT: documents/contracts/qmd-items.md#source-notes

const NOTES_DIR = "notes/";
const SOURCE = /\.(tex|typ)$/i;

/** Whether `path` (relative to the project folder) is a LaTeX or Typst source that can carry notes. */
export function isNotedSource(path: string): boolean {
  return SOURCE.test(path) && !path.startsWith(NOTES_DIR);
}

/** @returns the note file of source `path`: `notes/<path>.qmd`, its folders kept (`chapters/intro.tex` → `notes/chapters/intro.tex.qmd`). */
export function sourceNotePath(path: string): string {
  return `${NOTES_DIR}${path}.qmd`;
}

/** @returns the source a note file belongs to, or undefined for a note of its own (`notes/ideas.qmd`). */
export function sourceOfNotePath(notePath: string): string | undefined {
  if (!notePath.startsWith(NOTES_DIR) || !notePath.endsWith(".qmd")) return undefined;
  const source = notePath.slice(NOTES_DIR.length, -".qmd".length);
  return SOURCE.test(source) ? source : undefined;
}
