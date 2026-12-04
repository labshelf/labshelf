/** Tests that every webview bundle that loads the VS Code token mapping also follows VS Code's theme kind, so light themes get the light tokens. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PKG = join(__dirname, "../..");

function bundleEntries(): string[] {
  const build = readFileSync(join(PKG, "build/webviews.mjs"), "utf8");
  return [...build.matchAll(/:\s*"(src\/[^"]+Entry\.ts)"/g)].map((m) => m[1]!);
}

describe("webview theme", () => {
  it("finds the webview entries", () => {
    expect(bundleEntries().length).toBeGreaterThan(10);
  });

  it.each(bundleEntries())("%s imports the theme follower after vscodeHost.css", (entry) => {
    const source = readFileSync(join(PKG, entry), "utf8");
    const host = source.indexOf('"@labshelf/core/styles/vscodeHost.css"');
    const follow = source.search(/import "(\.\.\/)+webview\/theme\.js";/);
    expect(host).toBeGreaterThanOrEqual(0);
    expect(follow).toBeGreaterThan(host);
  });
});
