// Verifies the clipboard flows in VS Code end to end: an isolated VS Code copy (never the installed app) with the development
// extension on a scratch copy of the demo library; copies in the LabShelf reader and pastes into main.tex (LabShelf Editor) and the
// project note, inside their webview frames. Prints one PASS/FAIL line per check; exits 1 when any fails.
// Usage: node scripts/verify/clipboard/vscode.mjs <@vscode/test-electron Code binary> [--no-build] [out dir]   (default .verify/clipboard/vscode)
// A Code binary: `node -e "require('@vscode/test-electron').downloadAndUnzipVSCode({cachePath:'<dir>'}).then(console.log)"` with the
// package installed anywhere (npm install @vscode/test-electron in a scratch folder).
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchHost } from "../../../website/tools/record/vscode/host.mjs";
import { silenceNotifications } from "../../../website/tools/record/vscode/libraryTakes.mjs";
import { frameWorkbench, hideSidebar, runCommand, webviewFrame } from "../../../website/tools/record/vscode/workbench.mjs";
import {
  capturedFlavours, checkNoteCopy, checkNoteDocsPaste, checkNoteDoiPaste, checkNoteQuotePaste, checkTexArxivPaste, checkTexImagePaste,
  checkTexLabelPaste, checkTexQuotePaste, checkTexWordPaste, copySelection, createReport, installCopyCapture, judgeReaderCopy, pause,
  quoteFlavours, readSystemClipboard, readerSelectAllCopy, saveJson, selectReaderPassage,
} from "./checks.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const args = process.argv.slice(2);
const positional = args.filter((a) => !a.startsWith("--"));
const [codeBin, outArg] = positional;
if (!codeBin) {
  console.error("Usage: node scripts/verify/clipboard/vscode.mjs <@vscode/test-electron Code binary> [--no-build] [out dir]");
  process.exit(2);
}
const outDir = path.resolve(outArg ?? path.join(repo, ".verify/clipboard/vscode"));
const scratch = path.join(outDir, "scratch");
const PROJECT = "projects/llm-reasoning-notes";
const NOTE = `${PROJECT}/notes/chain-of-thought-and-scale.qmd`;

if (!args.includes("--no-build")) execFileSync("pnpm", ["--filter", "@labshelf/vscode", "build"], { cwd: repo, stdio: "inherit" });
// A fresh copy of the demo library each run, so earlier pastes never leak into this one.
await rm(scratch, { recursive: true, force: true });
await mkdir(scratch, { recursive: true });
await cp(path.join(repo, "website/demo-library"), path.join(scratch, "lib"), { recursive: true });

/** Finds the webview frame with `selector` and installs the copy capture in it (webviews load after any init script could run). */
async function capturingFrame(page, selector, timeout) {
  const frame = await webviewFrame(page, selector, timeout);
  await frame.evaluate(installCopyCapture);
  return frame;
}

async function quickOpen(page, name) {
  // TRAP: with a webview focused (the reader after its copy), Meta+P stays in the webview; blurring its iframe gives the keys back
  // to the workbench.
  await page.evaluate(() => { document.activeElement?.blur?.(); document.querySelector(".monaco-workbench")?.focus?.(); });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+P");
  const palette = ".quick-input-widget:not([style*='display: none']) input";
  if (!(await page.waitForSelector(palette, { timeout: 3000 }).catch(() => null))) {
    await page.locator(".part.statusbar").click({ position: { x: 700, y: 5 } }).catch(() => undefined);
    await page.keyboard.press("Meta+P");
    await page.waitForSelector(palette, { timeout: 5000 });
  }
  await pause(500);
  await page.keyboard.type(name);
  await pause(900);
  await page.keyboard.press("Enter");
}

const report = createReport("vscode");
const captured = {};
const host = await launchHost({ codeBin, scratch, workspace: PROJECT });
const { page } = host;
const shot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) }).catch(() => undefined);
try {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch((e) => report.info(`grantPermissions: ${e.message.split("\n")[0]}`));
  await frameWorkbench(page);
  // The extension activates and indexes the library in the first seconds.
  await pause(5000);
  await silenceNotifications(page);
  await hideSidebar(page);

  let reader;
  await report.step("nav: paper opens in the LabShelf reader", async () => {
    await runCommand(page, "LabShelf: Open Paper PDF", { typeDelay: 0 });
    await pause(900);
    await page.keyboard.type("Chain-of-Thought");
    await pause(700);
    await page.keyboard.press("Enter");
    reader = await capturingFrame(page, ".textLayer span", 60_000);
    await pause(2500);
    await shot("01-reader");
    return true;
  });
  for (const how of ["keyboard", "execCommand"]) {
    await report.step(`F1 reader copy (${how})`, async () => {
      if (!reader) return "reader did not open";
      const passage = await selectReaderPassage(reader);
      const clip = await copySelection(reader, how, page);
      captured[`reader-${how}`] = clip;
      if (how === "keyboard") captured["reader-system-clipboard"] = await readSystemClipboard(reader);
      return judgeReaderCopy(clip, passage);
    });
  }
  const system = captured["reader-system-clipboard"];
  report.info(`navigator.clipboard.read after the keyboard copy: ${system?.ok ? `[${Object.keys(system.flavours).join(", ")}]` : system?.error}`);
  await shot("02-reader-copied");
  if (reader) {
    const all = await readerSelectAllCopy(reader, page).catch((e) => ({ summary: null, line: `select-all copy failed: ${String(e.message).split("\n")[0]}` }));
    captured["reader-select-all"] = all.summary;
    report.info(all.line);
  }

  let tex;
  await report.step("nav: main.tex opens in the LabShelf Editor", async () => {
    await quickOpen(page, "main.tex");
    await pause(4000);
    await shot("03-source-opening");
    // The profile may remember "Reopen Editor With": switch to the LabShelf Editor when the text editor opened.
    if (await page.locator(".editor-instance .monaco-editor .view-line").first().isVisible().catch(() => false)) {
      await runCommand(page, "View: Reopen Editor With...", { typeDelay: 0 });
      await pause(800);
      await page.keyboard.type("LabShelf Editor", { delay: 30 });
      await pause(500);
      await page.keyboard.press("Enter");
    }
    tex = await capturingFrame(page, ".cm-editor .cm-content", 60_000);
    await pause(1500);
    await shot("03-source");
    return true;
  });
  await report.step("F2 tex: synthetic quote paste", () => (tex ? checkTexQuotePaste(tex, page, quoteFlavours()) : "editor did not open"));
  await report.step("F2 tex: equation label paste twice", () => (tex ? checkTexLabelPaste(tex, page) : "editor did not open"));
  const fromReader = capturedFlavours(captured["reader-keyboard"]?.setData && Object.keys(captured["reader-keyboard"].setData).length ? captured["reader-keyboard"] : captured["reader-execCommand"]);
  await report.step("F4 tex: paste of the reader's real copy", () => (tex ? checkTexQuotePaste(tex, page, fromReader) : "editor did not open"));
  await report.step("G1 tex: Word HTML paste under a \\section", () => (tex ? checkTexWordPaste(tex, page) : "editor did not open"));
  await report.step("G3 tex: arXiv URL paste cites the paper", () => (tex ? checkTexArxivPaste(tex, page) : "editor did not open"));
  // A pasted figure is saved next to main.tex, in the project folder of the scratch library.
  const projectFileSize = async (rel) => (await stat(path.join(host.library, PROJECT, rel))).size;
  await report.step("G5 tex: PNG paste becomes a figure", () => (tex ? checkTexImagePaste(tex, page, projectFileSize) : "editor did not open"));
  await shot("04-source-pasted");

  let note;
  await report.step("nav: the project note opens", async () => {
    await quickOpen(page, "chain-of-thought-and-scale");
    note = await capturingFrame(page, ".ProseMirror", 60_000);
    await pause(2500);
    await shot("05-note");
    return true;
  });
  const readNote = () => readFile(path.join(host.library, NOTE), "utf8");
  await report.step("F3 note: synthetic quote paste", () => (note ? checkNoteQuotePaste(note, page, quoteFlavours(), readNote) : "note did not open"));
  for (const how of ["keyboard", "execCommand"]) {
    await report.step(`F3 note copy (${how})`, async () => {
      if (!note) return "note did not open";
      const { clip, verdict } = await checkNoteCopy(note, how, page);
      captured[`note-${how}`] = clip;
      return verdict;
    });
  }
  await report.step("F4 note: paste of the reader's real copy", () => (note ? checkNoteQuotePaste(note, page, fromReader) : "note did not open"));
  await report.step("G2 note: Google Docs HTML paste", () => (note ? checkNoteDocsPaste(note, page, readNote) : "note did not open"));
  await report.step("G4 note: DOI paste cites the paper", () => (note ? checkNoteDoiPaste(note, page, readNote) : "note did not open"));
  await shot("06-note-pasted");
} finally {
  await host.browser.close().catch(() => undefined);
  await host.stop();
  await saveJson(path.join(outDir, "captured.json"), captured);
  await saveJson(path.join(outDir, "results.json"), report.results);
}
const failed = report.failed();
console.log(`${report.results.length - failed.length}/${report.results.length} passed; outputs in ${outDir}`);
process.exit(failed.length ? 1 : 0);
