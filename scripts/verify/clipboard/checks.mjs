// The clipboard checks shared by the site and VS Code harnesses: capture what a copy wrote, paste flavours into the source editor
// and the note, and judge the results. Each check returns { name, ok, detail } and never throws, so one failure does not hide the next.
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const CLIP_MIME = "application/x-labshelf-clip+json";
const PAPER = { citeKey: "wei2022chainofthought", title: "Chain-of-Thought Prompting Elicits Reasoning in Large Language Models", authors: ["Jason Wei"], year: 2022 };
const SYNTHETIC_TEXT = "a chain of thought provides an interpretable window into the behavior of the model";
const LABEL_SNIPPET = "\\begin{equation}x\\label{eq:a}\\end{equation} see \\eqref{eq:a}";

export const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

const OFFICE_FIXTURES = fileURLToPath(new URL("../../../packages/core/__tests__/clipboard/office/fixtures/", import.meta.url));
/** An office clipboard HTML fixture ("word-windows", "google-docs", "word-mac") as the string a paste carries. */
export const officeFixture = (name) => readFileSync(`${OFFICE_FIXTURES}${name}.html`, "utf8");
const ARXIV_URL = "https://arxiv.org/abs/2201.11903";
const ARXIV_DOI = "10.48550/arXiv.2201.11903";
const CITE_KEY = "wei2022chainofthought";
// A 2x2 RGB PNG.
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM////ZwAAHu8E/KPItPcAAAAASUVORK5CYII=";

/** Collects results and prints one PASS/FAIL line per check. */
export function createReport(label) {
  const results = [];
  const record = (name, ok, detail = "") => {
    results.push({ name, ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"} [${label}] ${name}${detail ? ` - ${detail}` : ""}`);
    return ok;
  };
  return {
    results,
    record,
    /** Runs `fn`; a throw is a FAIL with its message. `fn` returns true, or [ok, detail], or a string (a failure detail). */
    async step(name, fn) {
      try {
        const out = await fn();
        // { info } reports an outcome that is neither a pass nor a failure: one INFO line, not counted.
        if (out && typeof out === "object" && !Array.isArray(out) && "info" in out) {
          console.log(`INFO [${label}] ${name} - ${out.info}`);
          return true;
        }
        if (Array.isArray(out)) return record(name, Boolean(out[0]), out[1] ?? "");
        if (typeof out === "string") return record(name, false, out);
        return record(name, out !== false);
      } catch (error) {
        return record(name, false, String(error?.message ?? error).split("\n")[0]);
      }
    },
    info: (line) => console.log(`INFO [${label}] ${line}`),
    failed: () => results.filter((r) => !r.ok),
  };
}

/** The flavours a reader copy of `text` on `page` is expected to write; also the synthetic paste payload. */
export function quoteFlavours({ text = SYNTHETIC_TEXT, page = 3, paper = PAPER } = {}) {
  const payload = { v: 1, items: [{ kind: "quote", paper, text, page }] };
  const json = JSON.stringify(payload);
  const html = `<blockquote data-labshelf-clip="${json.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">“${text}” (${paper.authors[0].split(" ").pop()} et al., ${paper.year}, p. ${page})</blockquote>`;
  return { [CLIP_MIME]: json, "text/html": html, "text/plain": text };
}

/**
 * Wraps DataTransfer.setData and listens to copy and cut on window, first (capture) and last (bubble), so `window.__clips` holds every
 * copy with what handlers set and what the event's clipboardData held at its end. Runs as an init script or by evaluate in a frame.
 */
export function installCopyCapture() {
  if (window.__clipInstalled) return;
  window.__clipInstalled = true;
  window.__clips = [];
  let current = null;
  const setData = DataTransfer.prototype.setData;
  DataTransfer.prototype.setData = function (type, value) {
    if (current) current.setData[type] = String(value);
    return setData.call(this, type, value);
  };
  const start = (e) => {
    current = { type: e.type, trusted: e.isTrusted, setData: {}, final: {}, selection: String(window.getSelection?.() ?? ""), at: Date.now() };
    window.__clips.push(current);
    const mine = current;
    setTimeout(() => { if (current === mine) current = null; }, 0);
  };
  const end = (e) => {
    if (!current) return;
    current.defaultPrevented = e.defaultPrevented;
    for (const type of e.clipboardData?.types ?? []) {
      try { current.final[type] = e.clipboardData.getData(type); } catch { /* a file entry */ }
    }
  };
  for (const type of ["copy", "cut"]) {
    window.addEventListener(type, start, true);
    window.addEventListener(type, end, false);
  }
}

/** The flavours of a captured copy: what handlers set, else what the event ended with (a default copy writes neither, only the selection). */
export const capturedFlavours = (clip) => (clip ? { ...clip.final, ...clip.setData } : {});

/**
 * Selects a passage of a page's text layer in `frame` (a run of spans on one line or two) and returns its text and page number.
 * The selection is set through the Selection API after a click on the first span, so the frame has focus.
 */
export async function selectReaderPassage(frame, { pageNumber = 1, minChars = 40 } = {}) {
  await frame.locator(`.page[data-page-number="${pageNumber}"] .textLayer span`).first().waitFor({ timeout: 30_000 });
  const span = await frame.evaluateHandle(({ pageNumber, minChars }) => {
    const spans = [...document.querySelectorAll(`.page[data-page-number="${pageNumber}"] .textLayer span`)].filter((s) => s.children.length === 0);
    return spans.find((s) => s.textContent.trim().length >= minChars && /^[A-Za-z]/.test(s.textContent.trim())) ?? spans.find((s) => s.textContent.trim().length > 10);
  }, { pageNumber, minChars });
  await span.asElement().click({ force: true });
  return frame.evaluate(({ el, pageNumber }) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    return { text: sel.toString(), page: pageNumber };
  }, { el: span, pageNumber });
}

/** Copies the frame's selection with `how`: "keyboard" (ControlOrMeta+C on `keyboardPage`) or "execCommand" (in the frame); returns the capture. */
export async function copySelection(frame, how, keyboardPage) {
  const before = await frame.evaluate(() => window.__clips.length);
  if (how === "keyboard") await keyboardPage.keyboard.press("ControlOrMeta+C");
  else await frame.evaluate(() => document.execCommand("copy"));
  await pause(400);
  return frame.evaluate((n) => window.__clips.slice(n).at(-1) ?? null, before);
}

/** Reads the system clipboard in the frame (needs clipboard-read); for comparison with the event capture only. */
export async function readSystemClipboard(frame) {
  return frame.evaluate(async () => {
    try {
      const out = {};
      for (const item of await navigator.clipboard.read()) {
        for (const type of item.types) out[type] = await (await item.getType(type)).text();
      }
      return { ok: true, flavours: out };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }).catch((error) => ({ ok: false, error: String(error) }));
}

/** Judges a reader copy against F1: the payload, the html with its marker and citation, the plain passage. */
export function judgeReaderCopy(clip, passage) {
  if (!clip) return [false, "no copy event reached the frame"];
  const f = capturedFlavours(clip);
  const types = Object.keys(f);
  if (!f[CLIP_MIME]) return [false, `no ${CLIP_MIME}; flavours [${types.join(", ")}], defaultPrevented=${clip.defaultPrevented}`];
  let payload;
  try { payload = JSON.parse(f[CLIP_MIME]); } catch { return [false, "payload is not JSON"]; }
  const item = payload?.items?.[0];
  const problems = [];
  if (payload?.v !== 1) problems.push(`v=${payload?.v}`);
  if (item?.kind !== "quote") problems.push(`kind=${item?.kind}`);
  if (!item?.paper?.citeKey) problems.push("no paper.citeKey");
  if (!squash(item?.text)) problems.push("no text");
  if (!Number.isInteger(item?.page)) problems.push(`page=${item?.page}`);
  if (passage && squash(item?.text) !== squash(passage.text)) problems.push(`text "${squash(item?.text).slice(0, 40)}" is not the selection`);
  if (passage && item?.page !== passage.page) problems.push(`page ${item?.page} != ${passage.page}`);
  const html = f["text/html"] ?? "";
  if (!html.includes("data-labshelf-clip=")) problems.push("html lacks data-labshelf-clip=");
  if (!/“[^”]+”/.test(html)) problems.push("html lacks a “…” quote");
  if (!new RegExp(`\\(.+, ${item?.paper?.year ?? "\\d{4}"}, p\\. ${item?.page}\\)`).test(html)) problems.push("html lacks (Author…, Year, p. N)");
  if (squash(f["text/plain"]) !== squash(item?.text)) problems.push("text/plain is not the passage");
  return [problems.length === 0, problems.join("; ")];
}

/** Reads the quote back from flavours (captured or synthetic): its text, page and cite key. */
export function quoteOf(flavours) {
  try {
    const item = JSON.parse(flavours[CLIP_MIME]).items[0];
    return { text: item.text, page: item.page, citeKey: item.paper.citeKey };
  } catch {
    return undefined;
  }
}

/** Dispatches a paste of `flavours` on the focused element in `frame` (the element matched by `selector` gets focus first). */
export async function pasteFlavours(frame, selector, flavours) {
  return frame.evaluate(({ selector, flavours }) => {
    const target = document.querySelector(selector);
    if (!target) throw new Error(`no ${selector}`);
    target.focus();
    const dt = new DataTransfer();
    for (const [type, value] of Object.entries(flavours)) dt.setData(type, value);
    const event = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    (document.activeElement ?? target).dispatchEvent(event);
    return { handled: event.defaultPrevented };
  }, { selector, flavours });
}

/** The CodeMirror document text in `frame`: the EditorView's doc when the DOM exposes it, else the rendered lines. */
export function editorText(frame) {
  return frame.evaluate(() => {
    const content = document.querySelector(".cm-content");
    const view = content?.cmView?.rootView?.view ?? content?.cmView?.view ?? document.querySelector(".cm-editor")?.cmView?.view;
    if (view?.state?.doc) return view.state.doc.toString();
    return [...document.querySelectorAll(".cm-content .cm-line")].map((l) => l.textContent).join("\n");
  });
}

/** Puts the CodeMirror cursor on a new empty line at the end of the document. */
export async function cursorToEditorEnd(frame, keyboardPage) {
  await frame.locator(".cm-content").first().click();
  await keyboardPage.keyboard.press("ControlOrMeta+End");
  await keyboardPage.keyboard.press("Enter");
  await keyboardPage.keyboard.press("Enter");
}

/** F2: a quote pasted into the .tex editor becomes ``passage''~\cite[p.~N]{key}. */
export async function checkTexQuotePaste(frame, keyboardPage, flavours) {
  const quote = quoteOf(flavours);
  if (!quote) return [false, "the flavours carry no quote payload"];
  await cursorToEditorEnd(frame, keyboardPage);
  const before = await editorText(frame);
  const { handled } = await pasteFlavours(frame, ".cm-content", flavours);
  await pause(500);
  const after = squash(await editorText(frame));
  const want = squash(`\`\`${quote.text}''~\\cite[p.~${quote.page}]{${quote.citeKey}}`);
  if (after.includes(want)) return [true];
  const added = after.length - squash(before).length;
  const tail = after.slice(-160);
  return [false, `handled=${handled}, ${added} chars added; wanted ${JSON.stringify(want.slice(0, 50))}…; tail ${JSON.stringify(tail)}`];
}

/** F2: the same equation pasted twice gets a fresh label (and reference) the second time. */
export async function checkTexLabelPaste(frame, keyboardPage) {
  const flavours = { "text/plain": LABEL_SNIPPET };
  await cursorToEditorEnd(frame, keyboardPage);
  await pasteFlavours(frame, ".cm-content", flavours);
  await pause(300);
  await cursorToEditorEnd(frame, keyboardPage);
  const { handled } = await pasteFlavours(frame, ".cm-content", flavours);
  await pause(500);
  const text = await editorText(frame);
  const ok = text.includes("\\label{eq:a-2}") && text.includes("\\eqref{eq:a-2}");
  return [ok, ok ? "" : `handled=${handled}; tail ${JSON.stringify(squash(text).slice(-200))}`];
}

/** The note's text as markdown-ish lines and its links, from the ProseMirror DOM. */
function noteState(frame) {
  return frame.evaluate(() => {
    const roots = [...document.querySelectorAll(".ProseMirror")];
    return {
      text: roots.map((r) => r.innerText).join("\n"),
      quotes: roots.flatMap((r) => [...r.querySelectorAll("blockquote")].map((b) => b.innerText)),
      links: roots.flatMap((r) => [...r.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"))),
    };
  });
}

/**
 * Puts the caret at the end of the note's last ProseMirror editor, on a fresh paragraph. The editor is focused, not clicked: once the note has grown,
 * the centre of the editor lands on an "Insert here" gap strip, whose click opens the Insert panel and its scrim over every later click.
 */
async function cursorToNoteEnd(frame, keyboardPage) {
  const editor = frame.locator(".ProseMirror").last();
  await editor.focus();
  await keyboardPage.keyboard.press("ControlOrMeta+End");
  await keyboardPage.keyboard.press("Enter");
}

/**
 * F3: a quote pasted into the note becomes a blockquote of the passage with a labshelf:key#pN link. Accepts the markdown text
 * ("> passage", "](labshelf:key#pN") or its rendered form (a blockquote, an anchor), and `readFile` (the saved .qmd) when given.
 */
export async function checkNoteQuotePaste(frame, keyboardPage, flavours, readFile) {
  const quote = quoteOf(flavours);
  if (!quote) return [false, "the flavours carry no quote payload"];
  await cursorToNoteEnd(frame, keyboardPage);
  const { handled } = await pasteFlavours(frame, ".ProseMirror[contenteditable=true]", flavours);
  await pause(1500);
  const state = await noteState(frame);
  const passage = squash(quote.text);
  const link = `labshelf:${quote.citeKey}#p${quote.page}`;
  const quoted = squash(state.text).includes(`> ${passage}`) || state.quotes.some((q) => squash(q).includes(passage));
  const linked = state.text.includes(`](${link}`) || state.links.some((h) => h.startsWith(link));
  let file = "";
  if (readFile) file = (await readFile().catch(() => "")) ?? "";
  // The saved file is reported, not judged: a note may save after a delay the check does not wait for.
  const saved = readFile ? `, saved file has it=${squash(file).includes(`> ${passage}`) && file.includes(`](${link}`)}` : "";
  const ok = quoted && linked;
  return [ok, `handled=${handled}, quote=${quoted}, link=${linked}${saved}${ok ? "" : `; links [${state.links.slice(-3).join(", ")}]`}`];
}

/** F3: copying a selection in the note writes markdown as text/plain and a payload of kind "markdown". */
export async function checkNoteCopy(frame, how, keyboardPage) {
  await frame.evaluate(() => {
    const roots = [...document.querySelectorAll(".ProseMirror")];
    const block = roots.flatMap((r) => [...r.querySelectorAll("p, li, h1, h2, h3")]).find((el) => el.innerText.trim().length > 20);
    if (!block) throw new Error("the note has no paragraph to select");
    block.closest(".ProseMirror").focus();
    const range = document.createRange();
    range.selectNodeContents(block);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await pause(200);
  const clip = await copySelection(frame, how, keyboardPage);
  if (!clip) return { clip, verdict: [false, "no copy event reached the frame"] };
  const f = capturedFlavours(clip);
  let kind;
  try { kind = JSON.parse(f[CLIP_MIME]).items[0].kind; } catch { kind = undefined; }
  const ok = Boolean(f["text/plain"]) && kind === "markdown";
  return { clip, verdict: [ok, ok ? "" : `flavours [${Object.keys(f).join(", ")}], payload kind=${kind}, defaultPrevented=${clip.defaultPrevented}`] };
}

/** Waits until `read()` returns something truthy (up to `timeout` ms) and returns the last value. */
async function until(read, timeout = 8000) {
  const deadline = Date.now() + timeout;
  let value = await read();
  while (!value && Date.now() < deadline) {
    await pause(300);
    value = await read();
  }
  return value;
}

/** Appends `text` to the CodeMirror document and puts the caret after it (through the view, else a plain-text paste at the end). */
async function appendToEditor(frame, keyboardPage, text) {
  const done = await frame.evaluate((text) => {
    const content = document.querySelector(".cm-content");
    const view = content?.cmView?.rootView?.view ?? content?.cmView?.view ?? document.querySelector(".cm-editor")?.cmView?.view;
    if (!view?.state?.doc) return false;
    const end = view.state.doc.length;
    view.dispatch({ changes: { from: end, insert: text }, selection: { anchor: end + text.length } });
    view.focus();
    return true;
  }, text);
  if (done) return;
  await cursorToEditorEnd(frame, keyboardPage);
  await pasteFlavours(frame, ".cm-content", { "text/plain": text });
  await pause(300);
}

/** G1: Word for Windows HTML pasted after a \section line becomes LaTeX one level down, with lists, a table and the OMML equations. */
export async function checkTexWordPaste(frame, keyboardPage) {
  const marker = "\\section{Test}";
  await appendToEditor(frame, keyboardPage, `\n${marker}\n`);
  const { handled } = await pasteFlavours(frame, ".cm-content", { "text/html": officeFixture("word-windows") });
  await pause(800);
  const text = await editorText(frame);
  const at = text.lastIndexOf(marker);
  const added = at < 0 ? text : text.slice(at + marker.length);
  const wanted = [
    "\\subsection{Introduction}", "\\subsubsection{Steps\\_1 \\& 2}", "\\begin{itemize}", "\\begin{enumerate}", "\\begin{tabular}{ll}",
    "$E=mc^{2}$", "\\frac{\\sum_{i=1}^{n}x_{i}}{n}", "\\footnote{Annalen der Physik",
  ];
  const missing = wanted.filter((w) => !added.includes(w));
  if (added.includes("\\section{Introduction}")) missing.push("(Heading 1 stayed a \\section)");
  return [missing.length === 0, missing.length ? `handled=${handled}, missing ${JSON.stringify(missing)}; after the marker ${JSON.stringify(squash(added).slice(0, 200))}` : ""];
}

/** G3: a lone arXiv URL pasted into the .tex editor cites the library paper (importing it first when absent). */
export async function checkTexArxivPaste(frame, keyboardPage) {
  await cursorToEditorEnd(frame, keyboardPage);
  const { handled } = await pasteFlavours(frame, ".cm-content", { "text/plain": ARXIV_URL });
  const cite = new RegExp(String.raw`\\\w*cite\w*(\[[^\]]*\])*\{[^}]*${CITE_KEY}[^}]*\}`);
  const cited = await until(async () => cite.test((await editorText(frame)).slice(-600)));
  if (cited) return [true];
  return [false, `handled=${handled}; tail ${JSON.stringify(squash(await editorText(frame)).slice(-160))}`];
}

/** G5: a PNG file pasted into the .tex editor is saved as figures/pasted-* and inserted as a figure; `fileSize(relPath)` (project-relative) checks the file. */
export async function checkTexImagePaste(frame, keyboardPage, fileSize) {
  await cursorToEditorEnd(frame, keyboardPage);
  const { handled } = await pasteFiles(frame, ".cm-content", [{ name: "x.png", type: "image/png", base64: PNG_BASE64 }]);
  const rel = await until(async () => {
    const text = await editorText(frame);
    const m = text.match(/figures\/pasted-[^}\s]+/);
    return m && text.includes("\\includegraphics") ? m[0] : "";
  });
  if (!rel) return [false, `handled=${handled}; tail ${JSON.stringify(squash(await editorText(frame)).slice(-200))}`];
  if (!fileSize) return { info: `the editor has ${rel}; the harness cannot read the file` };
  const size = await until(async () => {
    const n = await fileSize(rel).catch(() => -1);
    return n > 0 ? n : 0;
  }, 6000);
  if (size) return [true, `${rel}, ${size} bytes`];
  return [false, `the editor has ${rel} but the file is not in the project folder`];
}

/** Dispatches a paste carrying `files` ({ name, type, base64 }) on the element matched by `selector` in `frame`. */
async function pasteFiles(frame, selector, files) {
  return frame.evaluate(({ selector, files }) => {
    const target = document.querySelector(selector);
    if (!target) throw new Error(`no ${selector}`);
    target.focus();
    const dt = new DataTransfer();
    for (const { name, type, base64 } of files) dt.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type }));
    const event = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    (document.activeElement ?? target).dispatchEvent(event);
    return { handled: event.defaultPrevented };
  }, { selector, files });
}

/** The note's rendered structure and text: headings, list items, table cells, whole text and html. */
function noteStructure(frame) {
  return frame.evaluate(() => {
    const roots = [...document.querySelectorAll(".ProseMirror")];
    const all = (sel) => roots.flatMap((r) => [...r.querySelectorAll(sel)].map((el) => el.innerText.trim()));
    return { text: roots.map((r) => r.innerText).join("\n"), html: roots.map((r) => r.innerHTML).join("\n"), headings: all("h1, h2, h3, h4, h5, h6"), items: all("li"), cells: all("td, th") };
  });
}

/** G2: Google Docs HTML pasted into the note becomes headings, a list and a table (rendered, or as '#', '-' and pipe Markdown). */
export async function checkNoteDocsPaste(frame, keyboardPage, readFile) {
  await cursorToNoteEnd(frame, keyboardPage);
  const { handled } = await pasteFlavours(frame, ".ProseMirror[contenteditable=true]", { "text/html": officeFixture("google-docs") });
  await pause(1500);
  const s = await noteStructure(frame);
  const file = readFile ? ((await readFile().catch(() => "")) ?? "") : "";
  const heading = s.headings.some((h) => /Methods\s*&\s*Data/.test(h)) || /^#{1,6}\s+Methods & Data/m.test(s.text);
  const subheading = s.headings.some((h) => /^Results$/.test(h)) || /^#{1,6}\s+Results/m.test(s.text);
  const list = s.items.some((t) => /First point/.test(t)) || /^\s*[-*]\s+First point/m.test(s.text);
  const table = s.cells.some((t) => /^Control$/.test(t)) || /\|\s*Control\s*\|/.test(s.text);
  const ok = heading && subheading && list && table;
  const saved = readFile ? `, saved file has a '# Methods' heading=${/^#{1,6}\s+Methods/m.test(file)}` : "";
  return [ok, `handled=${handled}, heading=${heading}, subheading=${subheading}, list=${list}, table=${table}${saved}${ok ? "" : `; headings ${JSON.stringify(s.headings.slice(-4))}`}`];
}

/** G4: a lone DOI pasted into the note cites the library paper as [@key]; INFO when it fell through to plain text (no library port). */
export async function checkNoteDoiPaste(frame, keyboardPage, readFile) {
  await cursorToNoteEnd(frame, keyboardPage);
  const { handled } = await pasteFlavours(frame, ".ProseMirror[contenteditable=true]", { "text/plain": ARXIV_DOI });
  const read = async () => {
    const s = await noteStructure(frame);
    const file = readFile ? ((await readFile().catch(() => "")) ?? "") : "";
    return { s, cited: s.text.includes(`@${CITE_KEY}`) || s.html.includes(CITE_KEY) || file.includes(`[@${CITE_KEY}`) };
  };
  if (await until(async () => (await read()).cited)) return [true, `handled=${handled}`];
  const { s } = await read();
  if (s.text.includes(ARXIV_DOI)) return { info: `handled=${handled}; the paste fell through to plain text (the note mount probably has no library port)` };
  return [false, `handled=${handled}; tail ${JSON.stringify(squash(s.text).slice(-160))}`];
}

/** Meta+A then Meta+C in the reader: returns the capture summary and an INFO line (flavours and sizes), to see that pdf.js's own copy-all still works. */
export async function readerSelectAllCopy(frame, keyboardPage) {
  await frame.locator(".textLayer span").first().click({ force: true }).catch(() => undefined);
  const before = await frame.evaluate(() => window.__clips.length);
  await keyboardPage.keyboard.press("ControlOrMeta+A");
  await pause(300);
  await keyboardPage.keyboard.press("ControlOrMeta+C");
  await pause(600);
  const clip = await frame.evaluate((n) => window.__clips.slice(n).at(-1) ?? null, before);
  if (!clip) return { summary: null, line: "select-all copy: no copy event reached the frame" };
  const f = capturedFlavours(clip);
  const sizes = Object.entries(f).map(([type, value]) => `${type}:${String(value).length}`);
  let kind;
  try { kind = JSON.parse(f[CLIP_MIME]).items[0].kind; } catch { kind = undefined; }
  const summary = { type: clip.type, trusted: clip.trusted, defaultPrevented: clip.defaultPrevented, selectionChars: clip.selection.length, flavourSizes: sizes, payloadKind: kind };
  return { summary, line: `select-all copy: flavours [${sizes.join(", ")}], selection ${clip.selection.length} chars, payload kind=${kind}, defaultPrevented=${clip.defaultPrevented}` };
}

export const saveJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + "\n");
