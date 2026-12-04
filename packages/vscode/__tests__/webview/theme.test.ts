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

  // G22 A2: showToast is core UI any webview can reach; without this CSS a toast is unstyled text.
  it.each(bundleEntries())("%s imports the toast styles", (entry) => {
    expect(readFileSync(join(PKG, entry), "utf8")).toContain('import "@labshelf/core/styles/toast.css";');
  });
});
