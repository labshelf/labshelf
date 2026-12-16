// Converts a Jupyter notebook (.ipynb, nbformat 3 and 4) into the body of a LabShelf notebook: Markdown, runnable cells and their stored outputs.
// CONTRACT: documents/contracts/qmd-items.md#outputs
import { base64ToBytes } from "../encoding/index.js";
import { isRecord } from "../guards/index.js";
import { deriveCodeHash, findCodeFences, findUnclosedCodeFences, formatOutput, isBalanced, scanQmdHeadings, splitLines } from "../qmd/item/index.js";
import { cellLanguageLabel, formatCellContent, toCellLanguage, type CellLanguage, type CellOutputPart, type CellResult } from "../qmd/compute/index.js";
import { cellMagicOf, commentOutMagics } from "./jupyterMagics.js";

/** A file the notebook carried inside itself, relative to the notebook. */
export interface ImportedAsset { path: string; bytes: Uint8Array }

export interface ImportedNotebook {
  /** The first heading's text, when the notebook has one. */
  title?: string;
  /** The Markdown body with its cells and outputs. */
  body: string;
  assets: ImportedAsset[];
  /** What could not be carried over as it was, one sentence each, for the user. */
  notes: string[];
}

interface Tally { magics: number; foreign: Map<string, number>; dropped: number }

interface ImportState { language: string; taken: Set<string>; assets: ImportedAsset[]; tally: Tally }

const text = (value: unknown): string => (Array.isArray(value) ? value.filter((part) => typeof part === "string").join("") : typeof value === "string" ? value : "").replace(/\r\n?/g, "\n");

const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

// --- The notebook file ---

function readNotebook(source: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(source.replace(/^﻿/, ""));
  } catch {
    throw new Error("This file is not a Jupyter notebook: it is not valid JSON");
  }
  if (!isRecord(value) || !(Array.isArray(value["cells"]) || Array.isArray(value["worksheets"]))) {
    throw new Error("This file is not a Jupyter notebook: it has no cells");
  }
  return value;
}

/** Version 3 keeps its cells in worksheets. */
function cellsOf(notebook: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(notebook["cells"]) ? records(notebook["cells"]) : records(notebook["worksheets"]).flatMap((sheet) => records(sheet["cells"]));
}

/** The kernel's language name in lower case; a notebook that names none is Python, as Jupyter assumes. */
function languageOf(notebook: Record<string, unknown>): string {
  const metadata = isRecord(notebook["metadata"]) ? notebook["metadata"] : {};
  const info = isRecord(metadata["language_info"]) ? metadata["language_info"]["name"] : undefined;
  const kernel = isRecord(metadata["kernelspec"]) ? metadata["kernelspec"]["language"] : undefined;
  const name = [info, kernel].find((value) => typeof value === "string" && value.trim() !== "") as string | undefined;
  const lower = (name ?? "python").trim().toLowerCase();
  if (lower === "ipython" || /^python\d*$/.test(lower)) { return "python"; }
  if (lower.startsWith("wolfram") || lower === "mathematica") { return "mathematica"; }
  return /^[a-z0-9_+#.-]+$/.test(lower) ? lower : "text";
}

// --- Markdown ---

const FENCE_OPENER = /^( {0,3}(?:`{3,}|~{3,}))[ \t]*([\w+#.-]*)(.*)$/m;

/**
 * Code shown in Markdown is an example, which Jupyter never runs, but LabShelf runs a bare fence and a ```python one. They become
 * ```text and Pandoc's ```{.python}: the same look, and no cell.
 */
function keepExamplesStatic(markdown: string): string {
  const lines = splitLines(markdown);
  for (const open of findCodeFences(lines).keys()) {
    lines[open] = lines[open]!.replace(FENCE_OPENER, (line, fence: string, word: string, rest: string) => {
      if (word === "") { return rest.trim() === "" ? `${fence}text` : line; }
      return word.toLowerCase() === "py" || toCellLanguage(word) !== undefined ? `${fence}{.${word.toLowerCase() === "py" ? "python" : word}}` : line;
    });
  }
  return lines.join("");
}

/** Keeps one Markdown cell from opening or closing a block that runs into the next cell: an unclosed code fence is closed, and `:::` lines that do not pair become inline code. */
function containMarkdown(markdown: string): string {
  let body = markdown;
  const unclosed = findUnclosedCodeFences(splitLines(body))[0];
  if (unclosed !== undefined) {
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(splitLines(body)[unclosed]!)![1]!;
    body = `${body.replace(/\n*$/, "")}\n${fence}`;
  }
  if (!isBalanced(splitLines(body))) { body = body.replace(/^ {0,3}:::.*$/gm, (line) => `\`${line.trim().replaceAll("`", "'")}\``); }
  return keepExamplesStatic(body);
}

const ATTACHMENT_EXTENSION: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/svg+xml": "svg", "image/webp": "webp" };

function assetName(name: string, extension: string, taken: ReadonlySet<string>): string {
  const base = name.replace(/\.[A-Za-z0-9]+$/, "").normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "image";
  for (let n = 1; ; n++) {
    const path = `assets/${base}${n === 1 ? "" : `-${n}`}.${extension}`;
    if (!taken.has(path)) { return path; }
  }
}

// Jupyter writes the file name with only its spaces escaped, other tools escape all of it, and some nothing: names are compared decoded.
const ATTACHMENT_LINK = /attachment:([^)\s"'>]+(?: [^)"'>]+)*)/g;

function decodeName(name: string): string {
  try { return decodeURIComponent(name).normalize("NFC"); } catch { return name.normalize("NFC"); }
}

/** Writes the cell's pasted images as assets and points its `attachment:` links at them. */
function carryAttachments(markdown: string, cell: Record<string, unknown>, state: ImportState): string {
  if (!isRecord(cell["attachments"])) { return markdown; }
  let body = markdown;
  for (const [name, bundle] of Object.entries(cell["attachments"])) {
    if (!isRecord(bundle)) { continue; }
    const found = Object.entries(bundle).find(([mime]) => Object.hasOwn(ATTACHMENT_EXTENSION, mime));
    const bytes = found && decode(text(found[1]));
    if (!found || !bytes) { state.tally.dropped += 1; continue; }
    const path = assetName(name, ATTACHMENT_EXTENSION[found[0]]!, new Set(state.assets.map((asset) => asset.path)));
    state.assets.push({ path, bytes });
    body = body.replace(ATTACHMENT_LINK, (link, target: string) => (decodeName(target) === decodeName(name) ? path : link));
  }
  return body;
}

function decode(base64: string): Uint8Array | undefined {
  try { return base64ToBytes(base64.replace(/\s+/g, "")); } catch { return undefined; }
}

// --- Code cells ---

/** A fence longer than any backtick run that starts a line of the code, so a docstring never closes the cell. */
function fenceFor(code: string): string {
  const longest = Math.max(2, ...Array.from(code.matchAll(/^[ \t]*(`{3,})/gm), (match) => match[1]!.length));
  return "`".repeat(longest + 1);
}

const LABEL = /^#\|[ \t]*label:[ \t]*(\S+)[ \t]*$/m;

/** The cell's own `#| label:` when it is free, else `cell-<n>`; the code comes back without a label that was taken. */
function labelCell(code: string, state: ImportState): { label: string; code: string } {
  const own = LABEL.exec(code)?.[1];
  if (own !== undefined && /^[\w-]+$/.test(own) && !state.taken.has(own)) { state.taken.add(own); return { label: own, code }; }
  let n = state.taken.size + 1;
  while (state.taken.has(`cell-${n}`)) { n += 1; }
  const label = `cell-${n}`;
  state.taken.add(label);
  return { label, code: `#| label: ${label}\n${own === undefined ? code : code.replace(LABEL, "").replace(/^\n/, "")}` };
}

async function codeCell(cell: Record<string, unknown>, state: ImportState): Promise<string> {
  const source = text(cell["source"] ?? cell["input"]).replace(/\n+$/, "");
  const magic = state.language === "python" ? cellMagicOf(source) : undefined;
  // A timing magic wraps ordinary Python; any other cell magic hands the whole cell to something else.
  const foreign = magic !== undefined && !["time", "timeit", "capture", "prun"].includes(magic) ? magic : undefined;
  const runnable: CellLanguage | undefined = foreign !== undefined ? toCellLanguage(foreign) : toCellLanguage(state.language);
  const outputs = records(cell["outputs"]);
  if (runnable === undefined) {
    const name = foreign ?? state.language;
    state.tally.foreign.set(name, (state.tally.foreign.get(name) ?? 0) + 1);
    const fence = fenceFor(source);
    const printed = outputs.length === 0 ? "" : staticOutputs(outputs, state);
    // Shown as Pandoc's code to display, so the editor keeps it open and highlighted instead of folding it as a cell it cannot run.
    return `${fence}${/^[\w-]+$/.test(name) ? `{.${name}}` : "text"}\n${source}\n${fence}${printed === "" ? "" : `\n\n${printed}`}`;
  }
  const plain = foreign !== undefined ? source.replace(/^\s*%%.*\n?/, "") : source;
  const cleaned = runnable === "python" ? commentOutMagics(magic !== undefined && foreign === undefined ? plain.replace(/^(\s*)%%/, "$1%") : plain) : { code: plain, count: 0 };
  state.tally.magics += cleaned.count;
  const { label, code } = labelCell(cleaned.code, state);
  const fence = fenceFor(code);
  const block = `${fence}{${runnable}}\n${code}\n${fence}`;
  const result = resultOf(outputs, runnable, state);
  if (result === undefined) { return block; }
  const output = formatOutput({
    cell: label, source: await deriveCodeHash(code), engine: runnable, ran: ranAt(cell),
    content: formatCellContent(result), ...(result.status === "ok" ? {} : { status: "error" as const }),
  });
  return `${block}\n\n${output.trimEnd()}`;
}

/** The time Jupyter recorded for the cell, when it was asked to record any. */
function ranAt(cell: Record<string, unknown>): string | undefined {
  const execution = isRecord(cell["metadata"]) ? cell["metadata"]["execution"] : undefined;
  const times = isRecord(execution) ? [execution["shell.execute_reply"], execution["iopub.execute_input"]] : [];
  const time = times.find((value): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value)));
  return time === undefined ? undefined : new Date(time).toISOString();
}

// --- Outputs ---

/** Terminal colour codes: the escape character, then `[`, numbers and a letter. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");

/** A cell's stored outputs as a LabShelf run result, or undefined when it has nothing that can be kept. */
function resultOf(outputs: readonly Record<string, unknown>[], language: CellLanguage, state: ImportState): CellResult | undefined {
  const parts: CellOutputPart[] = [];
  let error: string | undefined;
  for (const output of outputs) {
    const type = output["output_type"];
    if (type === "stream") {
      const printed = text(output["text"]).replace(ANSI, "");
      const name = (output["name"] ?? output["stream"]) === "stderr" ? "stderr" as const : "stdout" as const;
      const last = parts.at(-1);
      // Jupyter splits one stream into many pieces; they read as one block.
      if (last?.kind === "stream" && last.name === name) { last.text += printed; } else if (printed !== "") { parts.push({ kind: "stream", name, text: printed }); }
    } else if (type === "error" || type === "pyerr") {
      error = errorText(output);
    } else {
      const part = displayPart(output);
      if (part) { parts.push(part); } else { state.tally.dropped += 1; }
    }
  }
  if (parts.length === 0 && error === undefined) { return undefined; }
  return { status: error === undefined ? "ok" : "error", language, outputs: parts, durationMs: 0, ...(error === undefined ? {} : { error }) };
}

function errorText(output: Record<string, unknown>): string {
  const trace = (Array.isArray(output["traceback"]) ? output["traceback"].filter((line) => typeof line === "string").join("\n") : "").replace(ANSI, "");
  return trace.trim() === "" ? `${text(output["ename"]) || "Error"}: ${text(output["evalue"])}` : trace;
}

/** The richest form LabShelf can store: a PNG, else display math, else the plain text. */
function displayPart(output: Record<string, unknown>): CellOutputPart | undefined {
  // Version 3 keeps the forms on the output itself, under short names.
  const data = isRecord(output["data"]) ? output["data"] : { "image/png": output["png"], "text/latex": output["latex"], "text/plain": output["text"] };
  const png = text(data["image/png"]).replace(/\s+/g, "");
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(png)) { return { kind: "image", src: `data:image/png;base64,${png}` }; }
  const tex = /^\s*\$\$([\s\S]+)\$\$\s*$|^\s*\$(?:\\displaystyle)?([^$]+)\$\s*$/.exec(text(data["text/latex"]));
  const math = (tex?.[1] ?? tex?.[2])?.trim().replace(/\s*\n\s*/g, " ");
  if (math !== undefined && math !== "" && !math.includes("$$")) { return { kind: "math", tex: math }; }
  const plain = text(data["text/plain"]).replace(ANSI, "");
  return plain.trim() === "" ? undefined : { kind: "stream", name: "stdout", text: plain };
}

/** The outputs of a cell LabShelf cannot run, as plain Markdown under it. */
function staticOutputs(outputs: readonly Record<string, unknown>[], state: ImportState): string {
  const result = resultOf(outputs, "python", state);
  return result === undefined ? "" : keepExamplesStatic(formatCellContent(result)).trimEnd();
}

// --- The whole notebook ---

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

function describe(tally: Tally): string[] {
  const notes: string[] = [];
  if (tally.magics > 0) { notes.push(`${plural(tally.magics, "Jupyter command line", "Jupyter command lines")} (% or !) became comments or plain Python, the only thing LabShelf runs.`); }
  for (const [language, count] of tally.foreign) {
    const known = toCellLanguage(language);
    notes.push(`${plural(count, "cell", "cells")} in ${known ? cellLanguageLabel(known) : language} cannot run in LabShelf and ${count === 1 ? "was" : "were"} kept as text.`);
  }
  if (tally.dropped > 0) { notes.push(`${plural(tally.dropped, "output", "outputs")} (widgets or HTML with no text form) could not be kept.`); }
  return notes;
}

function titleOf(body: string): string | undefined {
  const heading = scanQmdHeadings(body).find(({ level }) => level === 1);
  return heading?.title.replace(/[*_`]/g, "").trim() || undefined;
}

/** Throws with a sentence for the user when the text is not a notebook. */
export async function importJupyterNotebook(source: string): Promise<ImportedNotebook> {
  const notebook = readNotebook(source);
  const state: ImportState = {
    language: languageOf(notebook), taken: new Set(), assets: [],
    tally: { magics: 0, foreign: new Map(), dropped: 0 },
  };
  const blocks: string[] = [];
  for (const cell of cellsOf(notebook)) {
    const type = cell["cell_type"];
    if (type === "code") {
      if (text(cell["source"] ?? cell["input"]).trim() !== "") { blocks.push(await codeCell(cell, state)); }
      continue;
    }
    let body = text(cell["source"]);
    if (body.trim() === "") { continue; }
    if (type === "heading") { body = `${"#".repeat(Math.min(6, Math.max(1, Number(cell["level"]) || 1)))} ${body.trim()}`; }
    if (type === "raw") { const fence = fenceFor(body); blocks.push(`${fence}text\n${body.trimEnd()}\n${fence}`); continue; }
    blocks.push(containMarkdown(carryAttachments(body, cell, state)).replace(/^\n+|\n+$/g, ""));
  }
  const body = `${blocks.join("\n\n")}\n`;
  const title = titleOf(body);
  return { body, assets: state.assets, notes: describe(state.tally), ...(title === undefined ? {} : { title }) };
}
