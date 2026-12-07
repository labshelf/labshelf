/** @jest-environment jsdom */
// Regression: a numbered display equation whose step check answered drew the mark's glyph over the closing ")" of its
// "(n)", because the number and the marks gutter both sit against the right edge. jsdom has no layout, so the real editor
// markup is mounted here and then measured in headless Chrome with the editor's own stylesheets.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { mountQmdEditor, type QmdEditorHandle, type QmdEditorOptions } from "../../../src/qmd/dom/qmdEditor";

jest.setTimeout(60000);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const src = join(__dirname, "../../../src");

/** A Chrome to measure with: CHROME_BIN, Playwright's cached Chrome for Testing or an installed Google Chrome or Chromium; undefined when the machine has none. */
function findChrome(): string | undefined {
  const fromEnv = process.env["CHROME_BIN"];
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const cache = join(homedir(), "Library/Caches/ms-playwright");
  const found = existsSync(cache) ? readdirSync(cache).filter((name) => name.startsWith("chromium-")).sort().reverse() : [];
  for (const dir of found) {
    for (const rel of ["chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing", "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing", "chrome-linux/chrome"]) {
      if (existsSync(join(cache, dir, rel))) return join(cache, dir, rel);
    }
  }
  const installed = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  ];
  return installed.find((path) => existsSync(path));
}

// The layout can only be measured in a real browser, so a machine without one skips this test instead of failing it.
const chrome = findChrome();
const itWithChrome = chrome ? it : it.skip;

let handle: QmdEditorHandle | undefined;
afterEach(() => { handle?.destroy(); handle = undefined; document.body.innerHTML = ""; });

describe("equation number layout", () => {
  itWithChrome("keeps the step marks of a numbered display equation clear of its (n)", async () => {
    const root = document.body.appendChild(document.createElement("div"));
    const body = "$$\nx = y\n$$ {#eq-smith-5}\n\n[smith, Eq. (5), p. 6](labshelf://paper/smith?page=6)\n";
    const onEvalMath = (_request: unknown, callback: (result: unknown) => void): void => {
      setTimeout(() => callback({ state: "proved", readAs: "", rewrites: [], messages: [] }), 0);
    };
    handle = mountQmdEditor(root, { body, onChange: () => undefined, cellsAbove: () => [], onEvalMath } as unknown as QmdEditorOptions);
    // The check runs after an edit of the math, as in the step marks tests.
    root.querySelector<HTMLElement>(".qmd-math-rendered")!.click();
    for (let i = 0; i < 500 && !root.querySelector('[aria-label="TeX source"]'); i++) await sleep(10);
    const input = root.querySelector<HTMLInputElement | HTMLTextAreaElement>('[aria-label="TeX source"]')!;
    input.value = "a = b";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    for (let i = 0; i < 500 && !root.querySelector(".qmd-math-step"); i++) await sleep(10);
    expect(root.querySelector(".qmd-math-number")?.textContent).toBe("(1)");
    expect(root.querySelector(".qmd-math-step")).not.toBeNull();

    const css = ["ui/dom/tokens.css", "qmd/dom/qmd-editor.css"].map((file) => readFileSync(join(src, file), "utf8")).join("\n");
    // The page measures itself and writes the boxes into its DOM; headless Chrome dumps that DOM.
    const script = `addEventListener("load", () => {
      const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      const number = box(".qmd-math-number"), step = box(".qmd-math-step");
      const overlaps = number.left < step.right && step.left < number.right && number.top < step.bottom && step.top < number.bottom;
      document.body.setAttribute("data-result", JSON.stringify({ number, step, overlaps }));
    });`;
    const dir = mkdtempSync(join(tmpdir(), "eq-number-"));
    try {
      const file = join(dir, "page.html");
      writeFileSync(file, `<!doctype html><style>${css}</style><body style="width:900px"><div class="qmd-editor">${root.innerHTML}</div><script>${script}</script></body>`);
      const dom = execFileSync(chrome!, ["--headless=new", "--disable-gpu", "--no-sandbox", "--window-size=1280,800", "--virtual-time-budget=2000", "--dump-dom", `file://${file}`], { encoding: "utf8" });
      const result = /data-result="([^"]*)"/.exec(dom)?.[1]?.replace(/&quot;/g, '"');
      expect(result).toBeDefined();
      expect(JSON.parse(result!)).toMatchObject({ overlaps: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
