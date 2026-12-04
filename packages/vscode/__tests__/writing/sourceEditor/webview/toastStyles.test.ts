// The LabShelf editor's page shows toasts (Insert from note's "No equations or outputs found…", read errors); without toast.css the container is a static block below the body, so every toast is invisible.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const ENTRY = join(__dirname, "../../../../src/writing/sourceEditor/webview/sourceEditorEntry.ts");
const STYLESHEET = "@labshelf/core/styles/toast.css";

/** The stylesheets a webview entry imports for its bundle. */
function importedStyles(path: string): string[] {
  return [...readFileSync(path, "utf8").matchAll(/^import\s+"([^"]+\.css)";/gm)].map((match) => match[1]!);
}

describe("source editor page styles", () => {
  it("loads the toast styles, so its toasts show on screen", () => {
    expect(importedStyles(ENTRY)).toContain(STYLESHEET);
  });

  it("the toast stylesheet it relies on places the toasts over the page", () => {
    const css = readFileSync(createRequire(__filename).resolve(STYLESHEET), "utf8");
    expect(css).toMatch(/\.ls-toasts\s*\{[^}]*position:\s*fixed/);
  });
});
