// The manual's stills: each entry reaches one UI state on the demo library and saves a cropped WebP of it.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { restoreFile, restoreFolder } from "./demoState.mjs";
import { silenceNotifications } from "./libraryTakes.mjs";
import { edges, textBox } from "./textGeometry.mjs";
import { hideSidebar, pause, resetLayout, runCommand, webviewFrame } from "./workbench.mjs";

const run = promisify(execFile);
const PAD = 16;
const MAX_WIDTH = 1600;

/**
 * Saves the union of `boxes` (page px) plus padding as `<out>/<name>.webp`.
 * The workbench is rendered at device scale 2, so the PNG holds twice the CSS pixels; it is shrunk only past MAX_WIDTH.
 */
export async function still(page, { out, scratch, name }, boxes, { pad = PAD } = {}) {
  const list = [boxes].flat();
  const x0 = Math.max(0, Math.min(...list.map((b) => b.x)) - pad);
  const y0 = Math.max(0, Math.min(...list.map((b) => b.y)) - pad);
  const x1 = Math.min(1440, Math.max(...list.map((b) => b.x + b.width)) + pad);
  const y1 = Math.min(900, Math.max(...list.map((b) => b.y + b.height)) + pad);
  const clip = { x: Math.floor(x0), y: Math.floor(y0), width: Math.ceil(x1 - x0), height: Math.ceil(y1 - y0) };
  await mkdir(join(scratch, "png"), { recursive: true });
  await mkdir(out, { recursive: true });
  const png = join(scratch, "png", `${name}.png`);
  const session = await page.context().newCDPSession(page);
  const { data } = await session.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  await session.detach();
  await writeFile(png, Buffer.from(data, "base64"));
  await run("magick", [png, "-resize", `${MAX_WIDTH}x>`, "-quality", "82", "-define", "webp:method=6", join(out, `${name}.webp`)]);
}

export const boxOf = async (locator) => {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`no box for ${locator}`);
  return box;
};

/** Starts a shot from the empty layout, with notifications off. */
async function fresh(page) {
  await page.mouse.click(900, 889);
  await resetLayout(page);
  await silenceNotifications(page);
}

/** Shows the LabShelf view in the side bar (the container persists in the profile and a second click would hide it). */
async function showSidebar(page) {
  const icon = page.locator('.activitybar [aria-label^="LabShelf"]').first();
  await icon.waitFor({ timeout: 60_000 });
  // The active container persists in the profile and a second click on its icon would hide the side bar, so look first.
  const showing = (await page.locator(".part.sidebar").isVisible()) && (await webviewFrame(page, ".tree-row", 2000).then(() => true, () => false));
  if (!showing) await icon.click();
  await pause(800);
  return webviewFrame(page, ".tree-row");
}

/** Hides the Library's confirmation toasts in every LabShelf webview. */
async function hideToasts(page) {
  for (const frame of page.frames()) {
    if (frame.url().startsWith("vscode-webview://")) await frame.evaluate(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(".ls-toasts { display: none !important; }");
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }).catch(() => undefined);
  }
}

const PAPER_DIR = "papers/Language models/Reasoning/wei2022chainofthought";

/** Opens the chain-of-thought paper in the reader from its shipped state (its four highlights, the outline open, no notes). */
async function openReader(page, library) {
  await fresh(page);
  await hideSidebar(page);
  await restoreFile(library, ".research/papers/wei2022chainofthought/data.json");
  await rm(join(library, PAPER_DIR, "notes.qmd"), { force: true });
  await runCommand(page, "LabShelf: Open Paper PDF", { typeDelay: 0 });
  await pause(700);
  await page.keyboard.type("Chain-of-Thought");
  await pause(500);
  await page.keyboard.press("Enter");
  const reader = await webviewFrame(page, ".textLayer span");
  await pause(3500);
  await hideToasts(page);
  return reader;
}

const QUOTED = { first: "Second, a chain of thought provides", last: "behavior of the model," };

/** Drags a text selection over the passage with the real mouse. */
async function selectPassage(page, frame, { first, last }) {
  const start = await textBox(frame, first, { length: 1 });
  const end = await textBox(frame, last, { offset: last.length - 1, length: 1 });
  if (!start || !end) throw new Error(`reader: "${first}…${last}" is not on screen`);
  await page.mouse.move(edges(start).start.x, edges(start).start.y);
  await page.mouse.down();
  // TRAP: the bubble hides a short grace after a mousedown, so the drag must outlast it before the mouseup shows the bubble.
  const [from, to] = [edges(start).start, edges(end).end];
  for (let i = 1; i <= 40; i += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 40, from.y + ((to.y - from.y) * i) / 40);
    await pause(25);
  }
  await page.mouse.up();
  await pause(500);
}

const passageBox = async (frame, { first, last }) => {
  const [a, b] = [await textBox(frame, first, { length: 1 }), await textBox(frame, last, { offset: last.length - 1, length: 1 })];
  return { x: a.x, y: a.y, width: b.x + b.width - a.x, height: b.y + b.height - a.y };
};

const PROJECT = "projects/llm-reasoning-notes";

async function reopenWith(page, editorName) {
  await runCommand(page, "View: Reopen Editor With...", { typeDelay: 0 });
  await pause(800);
  await page.keyboard.type(editorName, { delay: 30 });
  await pause(500);
  await page.keyboard.press("Enter");
  await pause(1500);
}

/** Opens main.tex in the LabShelf Editor with the PDF pane beside it, built; returns the editor frame and the preview frame. */
async function openManuscript(page, library) {
  await fresh(page);
  await hideSidebar(page);
  await restoreFile(library, `${PROJECT}/main.tex`);
  await page.keyboard.press("Meta+P");
  await pause(400);
  await page.keyboard.type("main.tex");
  await pause(700);
  await page.keyboard.press("Enter");
  await page.waitForSelector(".monaco-editor .view-line, iframe.webview", { timeout: 20_000 });
  await pause(2500);
  if (await page.locator(".monaco-editor .view-line").first().isVisible()) await reopenWith(page, "LabShelf Editor");
  const editor = await webviewFrame(page, ".cm-editor", 30_000);
  await pause(1500);
  await runCommand(page, "LabShelf: Show Preview");
  const preview = await webviewFrame(page, ".rd-preview-cites", 120_000);
  await preview.getByText("Recompile").first().click();
  for (let i = 0; i < 60; i += 1) {
    if (/to fix/.test(await preview.locator(".rd-preview-cites").first().innerText().catch(() => ""))) break;
    await pause(2000);
  }
  await hideToasts(page);
  await pause(1000);
  return { editor, preview };
}

const NOTE = `${PROJECT}/notes/chain-of-thought-and-scale.qmd`;

/** Opens the demo note in the clean view (the Advanced switch is remembered per note). */
async function openNote(page, library) {
  await fresh(page);
  await hideSidebar(page);
  await restoreFile(library, NOTE);
  await page.keyboard.press("Meta+P");
  await pause(400);
  await page.keyboard.type("chain-of-thought-and-scale");
  await pause(600);
  await page.keyboard.press("Enter");
  const note = await webviewFrame(page, ".qmd-note-file");
  await note.locator(".qmd-param-range").first().waitFor({ timeout: 30_000 });
  await pause(2500);
  if (await note.locator(".qmd-cell-code").first().isVisible()) await note.locator(".qmd-note-advanced").click();
  await pause(1500);
  await hideToasts(page);
  return note;
}

const part = (page, name) => boxOf(page.locator(`.part.${name}`));

export const MANUAL_SHOTS = {
  async sidebar(page, ctx) {
    await fresh(page);
    const sidebar = await showSidebar(page);
    // The profile keeps the last open project and the folded sections: close the project, then unfold Library.
    await sidebar.locator('[aria-label="Close project"], [title="Close project"]').first().click({ timeout: 2000 }).catch(() => undefined);
    await pause(800);
    const library = sidebar.locator('[aria-expanded="false"]', { hasText: /^\s*Library\s*$/ }).first();
    await library.click({ timeout: 2000 }).catch(() => undefined);
    await pause(600);
    await sidebar.locator(".tree-row", { hasText: "Language models" }).first().locator(".twisty, .chevron, svg").first().click().catch(() => undefined);
    await pause(600);
    await page.mouse.move(900, 600);
    await still(page, ctx, await part(page, "sidebar"), { pad: 0 });
  },

  async "library-list"(page, ctx) {
    await fresh(page);
    await hideSidebar(page);
    await runCommand(page, "LabShelf: Open List Tab", { typeDelay: 0 });
    const list = await webviewFrame(page, ".ls-library-search");
    await list.locator(".ls-library-search").fill("");
    // A folder or tag picked in an earlier session filters the list; the All papers tab clears it.
    await list.getByText("All papers", { exact: false }).first().click();
    await pause(1500);
    await hideToasts(page);
    const row = list.locator(".paper-row-main", { hasText: "Chain-of-Thought" }).first();
    // TRAP: the row's centre is on its tag chips, and a click there filters the list by the tag.
    await row.click({ position: { x: 140, y: 12 } });
    await pause(1200);
    // The list remembers its selection, and a click on the selected row toggles it off.
    if (!(await webviewFrame(page, ".detail-head", 1500).then(() => true, () => false))) await row.click({ position: { x: 140, y: 12 } });
    await webviewFrame(page, ".detail-head");
    await pause(1500);
    await page.mouse.move(900, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async reader(page, ctx) {
    const reader = await openReader(page, ctx.library);
    await reader.locator(".rd-ann-item").first().click();
    await pause(1800);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async "reader-bubble"(page, ctx) {
    const reader = await openReader(page, ctx.library);
    await selectPassage(page, reader, QUOTED);
    await reader.locator("#selection-toolbar.rd-visible").waitFor({ timeout: 5000 });
    await pause(600);
    await still(page, ctx, [await boxOf(reader.locator("#selection-toolbar")), await passageBox(reader, QUOTED)]);
  },

  async "reader-glossary"(page, ctx) {
    const reader = await openReader(page, ctx.library);
    await reader.locator(".rd-sidebar-tabs button").nth(2).click();
    await pause(1500);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async "reader-cite"(page, ctx) {
    const reader = await openReader(page, ctx.library);
    await selectPassage(page, reader, QUOTED);
    await reader.locator('#selection-toolbar button[aria-label="Cite…"]').click();
    await pause(700);
    await reader.locator(".rd-menu-item", { hasText: "Cite in a project…" }).click();
    const line = reader.locator(".cm-line", { hasText: "prompting methods without" }).first();
    await line.waitFor({ timeout: 15_000 });
    await line.click();
    await page.keyboard.press("End");
    await pause(1200);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async editor(page, ctx) {
    await openManuscript(page, ctx.library);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async "editor-map"(page, ctx) {
    const { editor } = await openManuscript(page, ctx.library);
    const rows = editor.locator(".ls-docmap-row");
    await rows.nth(1).hover();
    await pause(1200);
    const box = await boxOf(editor.locator(".ls-docmap-row").nth(1));
    await still(page, ctx, { x: box.x - 50, y: box.y - 125, width: 360, height: 235 });
  },

  async "cite-library"(page, ctx) {
    const { editor } = await openManuscript(page, ctx.library);
    const line = editor.locator(".cm-line", { hasText: "prompting methods without" }).first();
    await line.click();
    await page.keyboard.press("End");
    await runCommand(page, "LabShelf: Cite from Library", { typeDelay: 20 });
    await pause(1800);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async "source-bubble"(page, ctx) {
    const { editor } = await openManuscript(page, ctx.library);
    const line = editor.locator(".cm-line", { hasText: "prompting methods without" }).first();
    const box = await boxOf(line);
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 30; i += 1) { await page.mouse.move(box.x + 2 + (box.width * 0.55 * i) / 30, box.y + box.height / 2); await pause(25); }
    await page.mouse.up();
    await pause(900);
    const popup = editor.locator(".ls-selection-popup");
    await popup.waitFor({ timeout: 5000 });
    const popupBox = await boxOf(popup);
    await popup.locator('[aria-label="More"], [title="More"]').first().click();
    await pause(700);
    await editor.locator(".ls-menu-item", { hasText: "Format" }).first().hover();
    await pause(900);
    const menus = await editor.locator(".ls-menu").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }));
    await still(page, ctx, [popupBox, ...menus, await boxOf(line)]);
  },

  async "note-clean"(page, ctx) {
    await openNote(page, ctx.library);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async "note-advanced"(page, ctx) {
    const note = await openNote(page, ctx.library);
    await note.locator(".qmd-note-advanced").click();
    await pause(1800);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
    await note.locator(".qmd-note-advanced").click();
  },

  async "note-insert"(page, ctx) {
    const note = await openNote(page, ctx.library);
    const gap = note.locator(".qmd-insert-gap").nth(2);
    await gap.hover({ force: true });
    await pause(500);
    await gap.click({ force: true });
    await pause(1200);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async "note-console"(page, ctx) {
    const note = await openNote(page, ctx.library);
    await note.locator(".qmd-note-run-all").click();
    await pause(9000);
    await note.locator(".qmd-note-tools-toggle").click();
    await pause(1200);
    await note.locator("button, [role=tab]", { hasText: /^Console$/ }).first().click();
    await pause(1500);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async account(page, ctx) {
    await fresh(page);
    await hideSidebar(page);
    await runCommand(page, "LabShelf: Settings", { typeDelay: 20 });
    const settings = await webviewFrame(page, ".ls-page-nav, [class*=settings]", 15_000).catch(() => webviewFrame(page, "body"));
    await settings.getByText("Account", { exact: true }).first().click();
    await pause(2500);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async home(page, ctx) {
    await fresh(page);
    await hideSidebar(page);
    await runCommand(page, "LabShelf: Home", { typeDelay: 20 });
    await pause(3000);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async settings(page, ctx) {
    await fresh(page);
    await hideSidebar(page);
    await runCommand(page, "LabShelf: Settings", { typeDelay: 20 });
    await pause(3000);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async space(page, ctx) {
    await fresh(page);
    await hideSidebar(page);
    await restoreFolder(ctx.library, "spaces");
    await runCommand(page, "LabShelf: All Spaces", { typeDelay: 0 });
    const catalog = await webviewFrame(page, ".catalog-title");
    await catalog.locator(".catalog-title", { hasText: "How do language models reason?" }).click();
    const space = await webviewFrame(page, ".ls-page-tab");
    await pause(2500);
    await page.mouse.move(700, 880);
    await still(page, ctx, await part(page, "editor"), { pad: 0 });
  },

  async "project-menu"(page, ctx) {
    await fresh(page);
    const sidebar = await showSidebar(page);
    await sidebar.locator(".tree-row", { hasText: "llm-reasoning-notes" }).first().click();
    await pause(2500);
    await page.mouse.move(900, 880);
    await still(page, ctx, await part(page, "sidebar"), { pad: 0 });
  },
};
