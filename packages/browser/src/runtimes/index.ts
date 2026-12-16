/**
 * What the app on labshelf.org runs in the page while LabShelf Helper is not connected: Python cells through Pyodide, R cells through WebR, Typst
 * through core's compiler and LaTeX through wasm-latex. Every runtime is self-hosted under /runtimes/ and loads on first use.
 */
import { createCellPort, type BrowserCellPort } from "./cells.js";
import type { BrowserCompileInput, BrowserCompileResult } from "./compileTypes.js";
import { createPythonSession } from "./python.js";
import { createRSession } from "./r.js";

export type { BrowserCellPort } from "./cells.js";
export { createProjectHelper } from "./projectHelper.js";

export const PAGE_CELL_NOTICE = "This cell runs in your browser: slower, with fewer packages and no access to your files. The first run downloads the language. Connect LabShelf Helper to run cells on your computer.";

export const PAGE_BUILD_NOTICE = "This project compiles in your browser. The first build downloads the compiler. Connect LabShelf Helper to compile on your computer.";

/** Python through Pyodide, R through WebR; any other language answers that its cells run only on the user's computer. */
export function createBrowserCellPort(): BrowserCellPort {
  return createCellPort((language) => language === "python" ? createPythonSession() : createRSession());
}

export async function compileInPage(input: BrowserCompileInput, signal?: AbortSignal): Promise<BrowserCompileResult> {
  if (input.main.endsWith(".typ")) { return (await import("./typstClient.js")).compileTypstInWorker(input, signal); }
  return (await import("./latex/index.js")).compileLatex(input, signal);
}
