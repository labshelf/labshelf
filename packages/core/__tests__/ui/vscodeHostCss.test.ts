/**
 * Tests that the committed vscodeHost.css matches the host map and that every themed colour role is mapped.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COLOR_TOKENS, STATUS_TOKENS, renderVscodeHostCss } from "@labshelf/core";

const HOST_CSS = join(__dirname, "../../src/ui/dom/vscodeHost.css");

// No VS Code variable stands for these, or they tint a mapped role, so VS Code uses the token value.
const UNMAPPED = ["overlay", "status-unread", "button-soft-bg", "button-soft-hover", "row-rule", "row-open", "row-selected", "drawing-grid", "drawing-ring", "error-bg",
  // VS Code has no danger button colour; fixed values keep white text at 4.5:1 under any host theme.
  "button-danger-bg", "button-danger-fg", "button-danger-hover"];

describe("vscodeHost.css", () => {
  // `pnpm --filter @labshelf/core tokens` regenerates the file through this test.
  it("is the rendering of the host map", () => {
    if (process.env["WRITE_TOKENS"]) writeFileSync(HOST_CSS, renderVscodeHostCss());
    expect(readFileSync(HOST_CSS, "utf8")).toBe(renderVscodeHostCss());
  });

  it("maps every colour role VS Code has a variable for", () => {
    const css = renderVscodeHostCss();
    const roles = [...Object.keys(COLOR_TOKENS), ...Object.keys(STATUS_TOKENS)].filter((r) => !UNMAPPED.includes(r));
    for (const role of roles) expect(css).toMatch(new RegExp(`--ls-${role}: [^;]*var\\(--vscode-`));
  });

  // Webviews set <html data-theme="light"> in light themes; the light token block must not win over the VS Code variables.
  it("keeps the mapping when <html> carries data-theme", () => {
    expect(renderVscodeHostCss()).toMatch(/^:root, :root\[data-theme\] \{$/m);
  });

  it("leaves the serif title face on its brand stack", () => {
    expect(renderVscodeHostCss()).not.toContain("--ls-serif");
  });

  it("leaves status-unread on the blue role, which follows charts-blue", () => {
    expect(renderVscodeHostCss()).toContain("--ls-blue: var(--vscode-charts-blue);");
    expect(renderVscodeHostCss()).not.toContain("--ls-status-unread");
  });
});
