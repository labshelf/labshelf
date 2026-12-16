// The compile request and answer the page's LaTeX and Typst compilers share.
import type { BuildProblem, LatexEngine } from "@labshelf/core";

/** `main` and the keys of `files` are project-relative paths; `project` tells one project's generated files from another's. */
export interface BrowserCompileInput {
  project: string;
  main: string;
  files: ReadonlyMap<string, Uint8Array>;
  /** For a `.tex` main; pdfLaTeX when absent. */
  engine?: LatexEngine;
}

/** The problems' files are relative to the main file's folder, as LabShelf Helper names them. */
export interface BrowserCompileResult { pdf?: Uint8Array; problems: BuildProblem[] }
