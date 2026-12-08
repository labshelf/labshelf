// Verifies the clipboard flows on the site app end to end: builds packages/browser for the site, serves it at /app/ on 127.0.0.1,
// seeds a picked library folder (inside the origin's private file system) with the demo paper and project, then copies in the reader and pastes
// into main.tex and the project note. Prints one PASS/FAIL line per check; exits 1 when any fails.
// Usage: node scripts/verify/clipboard/site.mjs [--no-build] [out dir]   (default out dir .verify/clipboard/site)
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import {
  capturedFlavours, checkNoteCopy, checkNoteDocsPaste, checkNoteDoiPaste, checkNoteQuotePaste, checkTexArxivPaste, checkTexImagePaste,
  checkTexLabelPaste, checkTexQuotePaste, checkTexWordPaste, copySelection, createReport, installCopyCapture, judgeReaderCopy, pause,
  quoteFlavours, readSystemClipboard, readerSelectAllCopy, saveJson, selectReaderPassage,
} from "./checks.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const args = process.argv.slice(2);
const build = !args.includes("--no-build");
const outDir = path.resolve(args.find((a) => !a.startsWith("--")) ?? path.join(repo, ".verify/clipboard/site"));
mkdirSync(outDir, { recursive: true });
const siteDir = path.join(repo, "packages/browser/dist/site");
const demo = path.join(repo, "website/demo-library");
const PAPER_DIR = "papers/Language models/Reasoning/wei2022chainofthought";
const PROJECT_DIR = "projects/llm-reasoning-notes";
const PAPER_ID = "wei2022chainofthought";
const PROJECT_ID = "llm-reasoning-notes";
const NOTE = "notes/chain-of-thought-and-scale.qmd";

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml",
  ".png": "image/png", ".gif": "image/gif", ".ico": "image/x-icon", ".pdf": "application/pdf", ".bcmap": "application/octet-stream",
  ".ftl": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8",
  ".woff2": "font/woff2", ".ttf": "font/ttf", ".pfb": "application/octet-stream", ".icc": "application/vnd.iccprofile",
  ".dic": "text/plain; charset=utf-8", ".aff": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
};

/** Serves dist/site at /app/ (as labshelf.org/app/), a folder by its index.html; resolves with the server and its origin. */
function serve(root) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/" || url.pathname === "/app") { res.writeHead(302, { location: "/app/" }); return res.end(); }
    if (!url.pathname.startsWith("/app/")) { res.writeHead(404); return res.end(); }
    let file = path.join(root, decodeURIComponent(url.pathname.slice("/app/".length)));
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, "index.html");
    // The site build ships a service worker; this server never serves it, so the page runs from the network.
    if (!existsSync(file) || /(^|\/)(sw|serviceWorker)\.js$/.test(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}

// PLATFORM: playwright-core looks only for the headless shell of its pinned revision; any installed revision renders these pages the same.
function headlessShell() {
  if (process.env.LABSHELF_HEADLESS_SHELL) return process.env.LABSHELF_HEADLESS_SHELL;
  if (existsSync(chromium.executablePath())) return undefined;
  const cache = path.join(homedir(), "Library/Caches/ms-playwright");
  const newest = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().pop() : undefined;
  if (!newest) throw new Error(`No headless shell in ${cache}: run \`pnpm exec playwright-core install chromium-headless-shell\` or set LABSHELF_HEADLESS_SHELL.`);
  return path.join(cache, newest, "chrome-headless-shell-mac-arm64/chrome-headless-shell");
}

/** The demo paper and project as { path, base64 } entries, library-relative. */
function demoFiles() {
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  return [PAPER_DIR, PROJECT_DIR].flatMap((d) => walk(path.join(demo, d)))
    .map((abs) => ({ path: path.relative(demo, abs).split(path.sep).join("/"), base64: readFileSync(abs).toString("base64") }));
}

// The library is a folder inside the origin's private file system whose handle is stored as the picked library folder.
// TRAP: seeding the trial store itself (the private file system's root, packages/browser/src/storage/trialFileSystem.ts) does choose the
// trial on the next load, but the trial builds its paper records only on an import (refreshFromFiles), which needs a folder picker:
// the library then lists no papers and no paper opens. A picked folder rebuilds its records when the page hears "picked".
const SEED_DIR = "seeded-library";

// Runs in the page: writes the files under SEED_DIR in the origin's private file system.
async function writeSeedFiles({ files, seedDir }) {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(seedDir, { create: true });
  for (const { path, base64 } of files) {
    const names = path.split("/");
    const name = names.pop();
    let dir = root;
    for (const part of names) dir = await dir.getDirectoryHandle(part, { create: true });
    const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await writable.write(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
    await writable.close();
  }
  return files.length;
}

// Runs in the page: stores the seeded folder's handle under the names packages/browser/src/storage/pickedDir.ts reads, then tells
// every open page of the origin it was picked, as a folder pick does.
async function pickSeededFolder(seedDir) {
  const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle(seedDir);
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("labshelf-library-folder", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("handles");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction("handles", "readwrite");
    tx.objectStore("handles").put(handle, "library");
    tx.objectStore("handles").put(crypto.randomUUID(), "libraryId");
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  const channel = new BroadcastChannel("labshelf-library-folder");
  channel.postMessage("picked");
  channel.close();
}

// Runs in the page: reads a library file back from the seeded folder.
async function readSeededFile({ filePath, seedDir }) {
  let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(seedDir);
  const names = filePath.split("/");
  const name = names.pop();
  for (const part of names) dir = await dir.getDirectoryHandle(part);
  return (await (await dir.getFileHandle(name)).getFile()).text();
}

// Runs in the page: the size of a library file in the seeded folder, or -1 when it is not there.
async function seededFileSize({ filePath, seedDir }) {
  try {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(seedDir);
    const names = filePath.split("/");
    const name = names.pop();
    for (const part of names) dir = await dir.getDirectoryHandle(part);
    return (await (await dir.getFileHandle(name)).getFile()).size;
  } catch {
    return -1;
  }
}

const tabsHash = (id) => `#/tabs/${encodeURIComponent(id)};active=${encodeURIComponent(id)}`;

/** Loads `url` afresh; a goto that changes only the hash would not reload, and the workspace restores its tabs on load. */
async function openTab(page, url) {
  await page.goto("about:blank");
  await page.goto(url);
}

/** The frame (the page itself or an iframe) whose document has `selector`. */
async function frameWith(page, selector, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) if (await frame.$(selector).catch(() => null)) return frame;
    await pause(250);
  }
  throw new Error(`no frame has ${selector} after ${timeout} ms`);
}

if (build) execFileSync("pnpm", ["--filter", "@labshelf/browser", "build:site"], { cwd: repo, stdio: "inherit" });
if (!existsSync(path.join(siteDir, "index.html"))) throw new Error(`${siteDir} has no index.html; run without --no-build`);

const report = createReport("site");
const captured = {};
const logs = [];
const { server, origin } = await serve(siteDir);
const browser = await chromium.launch({ executablePath: headlessShell() });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin }).catch((e) => report.info(`grantPermissions: ${e.message}`));
  await context.addInitScript(installCopyCapture);
  const page = await context.newPage();
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) logs.push(`${m.type()}: ${m.text()}`); });
  page.on("pageerror", (e) => logs.push(`pageerror: ${e.message}`));
  const shot = (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) }).catch(() => undefined);
  const app = `${origin}/app/`;

  await report.step("nav: app loads and shows the location gate", async () => {
    await page.goto(app);
    await page.getByText("Try without installing").waitFor({ timeout: 30_000 });
    await shot("01-gate");
    return true;
  });
  await report.step("nav: library seeded with the demo paper and project", async () => {
    const n = await page.evaluate(writeSeedFiles, { files: demoFiles(), seedDir: SEED_DIR });
    // The gated page hears the pick and rebuilds its records from the files, as after a folder pick.
    await page.evaluate(pickSeededFolder, SEED_DIR);
    await pause(1500);
    await openTab(page, app);
    await page.waitForFunction(() => !document.body.classList.contains("lsrc-gated"), null, { timeout: 30_000 });
    await page.getByText("Chain-of-Thought", { exact: false }).first().waitFor({ timeout: 30_000 });
    await shot("02-library");
    return [true, `${n} files`];
  });

  let reader;
  await report.step("nav: paper opens in the reader", async () => {
    await openTab(page, `${app}${tabsHash(`paper:${PAPER_ID}`)}`);
    reader = await frameWith(page, ".textLayer span", 60_000);
    await pause(1500);
    await shot("03-reader");
    return [true, reader.url().replace(origin, "")];
  });

  let passage;
  for (const how of ["keyboard", "execCommand"]) {
    await report.step(`F1 reader copy (${how})`, async () => {
      if (!reader) return "reader did not open";
      passage = await selectReaderPassage(reader);
      const clip = await copySelection(reader, how, page);
      captured[`reader-${how}`] = clip;
      if (how === "keyboard") captured["reader-system-clipboard"] = await readSystemClipboard(reader);
      return judgeReaderCopy(clip, passage);
    });
  }
  const systemTypes = Object.keys(captured["reader-system-clipboard"]?.flavours ?? {});
  report.info(`navigator.clipboard.read after the keyboard copy: ${captured["reader-system-clipboard"]?.ok ? `[${systemTypes.join(", ")}]` : captured["reader-system-clipboard"]?.error}`);
  await shot("04-reader-copied");
  if (reader) {
    const all = await readerSelectAllCopy(reader, page).catch((e) => ({ summary: null, line: `select-all copy failed: ${String(e.message).split("\n")[0]}` }));
    captured["reader-select-all"] = all.summary;
    report.info(all.line);
  }

  let tex;
  await report.step("nav: main.tex opens in the source editor", async () => {
    await openTab(page, `${app}${tabsHash(`source:${PROJECT_ID}:main.tex`)}`);
    tex = await frameWith(page, ".cm-editor .cm-content", 60_000);
    await pause(1500);
    await shot("05-source");
    return true;
  });
  await report.step("F2 tex: synthetic quote paste", () => (tex ? checkTexQuotePaste(tex, page, quoteFlavours()) : "editor did not open"));
  await report.step("F2 tex: equation label paste twice", () => (tex ? checkTexLabelPaste(tex, page) : "editor did not open"));
  const fromReader = capturedFlavours(captured["reader-keyboard"]?.setData ? captured["reader-keyboard"] : captured["reader-execCommand"]);
  await report.step("F4 tex: paste of the reader's real copy", () => (tex ? checkTexQuotePaste(tex, page, fromReader) : "editor did not open"));
  await report.step("G1 tex: Word HTML paste under a \\section", () => (tex ? checkTexWordPaste(tex, page) : "editor did not open"));
  await report.step("G3 tex: arXiv URL paste cites the paper", () => (tex ? checkTexArxivPaste(tex, page) : "editor did not open"));
  // A pasted figure is saved next to main.tex, in the project folder of the seeded library.
  const projectFileSize = (rel) => page.evaluate(seededFileSize, { filePath: `${PROJECT_DIR}/${rel}`, seedDir: SEED_DIR });
  await report.step("G5 tex: PNG paste becomes a figure", () => (tex ? checkTexImagePaste(tex, page, projectFileSize) : "editor did not open"));
  await shot("06-source-pasted");

  let note;
  await report.step("nav: the project note opens", async () => {
    await openTab(page, `${app}${tabsHash(`source:${PROJECT_ID}:${NOTE}`)}`);
    note = await frameWith(page, ".ProseMirror", 60_000);
    await pause(2000);
    await shot("07-note");
    return true;
  });
  const readNote = () => page.evaluate(readSeededFile, { filePath: `${PROJECT_DIR}/${NOTE}`, seedDir: SEED_DIR });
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
  await shot("08-note-pasted");
  await context.close();
} finally {
  await browser.close();
  server.close();
  await saveJson(path.join(outDir, "captured.json"), captured);
  await saveJson(path.join(outDir, "results.json"), report.results);
  await saveJson(path.join(outDir, "console.json"), logs);
}
const failed = report.failed();
console.log(`${report.results.length - failed.length}/${report.results.length} passed; outputs in ${outDir}`);
process.exit(failed.length ? 1 : 0);
