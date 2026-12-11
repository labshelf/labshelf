// The cell driver wire format: frame lines marked with the session's nonce, the parts a run sends while it runs, line splitting, cleaning and capping printed text, and the mapping of an outcome to a CellResult.
import { StringDecoder } from "node:string_decoder";

import { pngOutput } from "../../item/index.js";
import type { CellLanguage } from "../cellLanguage.js";
import type { CellControl, CellOutputPart, CellResult, CellStatus } from "../cellRunner.js";

/** The start of every frame marker; the session's nonce and a second \u0001 follow it. */
const MARKER_START = "\u0001LABSHELF:";

/** @returns the marker that starts the frames of a session with `nonce`; a line holding anything else is printed text, so a cell cannot forge a frame. */
export function frameMarker(nonce: string): string {
  return `${MARKER_START}${nonce}\u0001`;
}

export interface DriverResponse { id: number; latex?: string; text?: string; image?: string; error?: string; controls?: CellControl[]; plot?: string; outputs?: CellOutputPart[]; math?: unknown; variables?: unknown; truncated?: unknown; warnings?: string[] }

/** One frame: the ready line, a part of the run `id` sent while it runs, or the response that ends the request `id`. */
export type DriverFrame = { kind: "ready" } | { kind: "part"; id: number; part: CellOutputPart } | { kind: "response"; response: DriverResponse };

const MAX_WARNINGS = 20;
const MAX_WARNING_LENGTH = 500;

/** `parts` are what the run printed and drew, in order; an `ended` outcome is a run stopped by a cancel or a timeout (its session may live on) or a session that ended. */
export type Outcome = { kind: "response"; response: DriverResponse; parts: CellOutputPart[] } | { kind: "ended"; status: CellStatus; error?: string; parts: CellOutputPart[] };

/** @returns the frame of the JSON after a marker, or undefined when it is not one. */
export function parseFrame(json: string): DriverFrame | undefined {
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return undefined; }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) { return undefined; }
  const record = parsed as Record<string, unknown>;
  if (record.ready === true) { return { kind: "ready" }; }
  if (typeof record.id !== "number") { return undefined; }
  if ("part" in record) {
    const part = readPart(record.part);
    return part ? { kind: "part", id: record.id, part } : undefined;
  }
  const { warnings, outputs, image, ...rest } = record as Record<string, unknown> & { id: number };
  const valid = Array.isArray(warnings) && warnings.every((warning) => typeof warning === "string");
  const parts = Array.isArray(outputs) ? outputs.map(readPart).filter((part): part is CellOutputPart => part !== undefined) : [];
  const png = typeof image === "string" && pngOutput(image) !== null ? image : undefined;
  return { kind: "response", response: { ...rest, ...(valid ? { warnings: warnings as string[] } : {}), ...(parts.length > 0 ? { outputs: parts } : {}), ...(png ? { image: png } : {}) } as DriverResponse };
}

/** A stream part with its text, a table part (a pipe table, else its text as stdout), or an image part whose `src` is a PNG data URL and whose `plot`, when present, is a string. */
function readPart(value: unknown): CellOutputPart | undefined {
  if (typeof value !== "object" || value === null) { return undefined; }
  const part = value as Record<string, unknown>;
  if (part.kind === "stream") { return (part.name === "stdout" || part.name === "stderr") && typeof part.text === "string" && part.text !== "" ? { kind: "stream", name: part.name, text: part.text } : undefined; }
  if (part.kind === "table" && typeof part.text === "string" && part.text.trim() !== "") {
    return isPipeTable(part.text) ? { kind: "table", text: part.text.trim() } : { kind: "stream", name: "stdout", text: part.text };
  }
  if (part.kind === "math" && typeof part.tex === "string" && part.tex.trim() !== "" && !part.tex.includes("$$")) { return { kind: "math", tex: part.tex.trim() }; }
  const image = part.kind === "image" && typeof part.src === "string" && pngOutput(part.src) !== null && (part.plot === undefined || typeof part.plot === "string");
  return image ? { kind: "image", src: part.src as string, ...(typeof part.plot === "string" ? { plot: part.plot } : {}) } : undefined;
}

/** Whether every non-blank line of `text` is a pipe table row and its second line is the header rule. */
function isPipeTable(text: string): boolean {
  const lines = text.trim().split(/\r?\n/);
  return lines.length >= 2 && lines.every((line) => line.trim().startsWith("|")) && /^\s*\|(\s*:?-+:?\s*\|)+\s*$/.test(lines[1]!);
}

/** Splits a stream into lines on CRLF or LF, with no cap on the line length. */
export function lineReader(onLine: (line: string) => void): { push: (chunk: Buffer) => void; flush: () => void } {
  const decoder = new StringDecoder("utf8");
  let rest = "";
  const take = (text: string): void => {
    const parts = (rest + text).split(/\r?\n/);
    rest = parts.pop() ?? "";
    for (const part of parts) { onLine(part); }
  };
  return {
    push: (chunk) => take(decoder.write(chunk)),
    flush: () => {
      take(decoder.end());
      if (rest) { const last = rest.replace(/\r$/, ""); rest = ""; onLine(last); }
    },
  };
}

/** Past this many characters of printed text a run keeps only the last TAIL_LINES lines it printed, so a runaway loop cannot fill the host's memory. */
const MAX_HELD_CHARS = 4_000_000;
const TAIL_LINES = 200;
const MAX_HELD_IMAGES = 50;

/** The parts of one run as they arrive: printed text of each stream (neighbours of one stream joined) and figures, bounded in memory. */
export class OutputCollector {
  private readonly parts: CellOutputPart[] = [];
  private held = 0;
  private images = 0;
  /** Lines printed past MAX_HELD_CHARS, of which the last TAIL_LINES are kept with their stream. */
  private dropped = 0;
  private readonly tail: { name: "stdout" | "stderr"; text: string }[] = [];
  private changed: (() => void) | undefined;

  /** Calls `listener` after each change. */
  onChange(listener: (() => void) | undefined): void { this.changed = listener; }

  addStream(name: "stdout" | "stderr", text: string): void {
    if (text === "") { return; }
    if (this.held + text.length > MAX_HELD_CHARS) {
      for (const line of text.split(/(?<=\n)/)) {
        this.tail.push({ name, text: line });
        if (this.tail.length > TAIL_LINES) { this.tail.shift(); this.dropped++; }
      }
    } else {
      this.held += text.length;
      appendStream(this.parts, name, text);
    }
    this.changed?.();
  }

  addPart(part: CellOutputPart): void {
    if (part.kind === "stream") { this.addStream(part.name, part.text); return; }
    if (part.kind === "image" && ++this.images > MAX_HELD_IMAGES) { return; }
    this.parts.push(part);
    this.changed?.();
  }

  /** The parts so far, with the dropped middle as one stderr note before the kept tail. */
  take(): CellOutputPart[] {
    const parts = [...this.parts];
    if (this.dropped > 0) { appendStream(parts, "stderr", `… ${this.dropped} more lines were printed and are not kept …\n`); }
    for (const { name, text } of this.tail) { appendStream(parts, name, text); }
    return parts;
  }

  /** The last `lines` lines of printed text, cleaned, for a view to show while the run goes on. */
  liveText(lines: number): string {
    const text = this.take().map((part) => part.kind === "stream" ? part.text : part.kind === "table" ? `${part.text}\n` : part.kind === "math" ? `${part.tex}\n` : "[figure]\n").join("");
    const clean = cleanStreamText(text.length > 200_000 ? text.slice(-200_000) : text).replace(/\n$/, "");
    return clean.split("\n").slice(-lines).map((line) => line.length > 500 ? `${line.slice(0, 499)}…` : line).join("\n");
  }
}

function appendStream(parts: CellOutputPart[], name: "stdout" | "stderr", text: string): void {
  const last = parts.at(-1);
  if (last?.kind === "stream" && last.name === name) { parts[parts.length - 1] = { ...last, text: last.text + text }; }
  else { parts.push({ kind: "stream", name, text }); }
}

/** At most MAX_WARNINGS warnings, then one `… N more` entry; each cut to MAX_WARNING_LENGTH characters. */
function capWarnings(warnings: readonly string[] | undefined): { warnings?: string[] } {
  if (warnings === undefined || warnings.length === 0) { return {}; }
  const kept = warnings.slice(0, MAX_WARNINGS).map((warning) => warning.length > MAX_WARNING_LENGTH ? warning.slice(0, MAX_WARNING_LENGTH - 1) + "…" : warning);
  const extra = warnings.length - kept.length;
  return { warnings: extra > 0 ? [...kept, `… ${extra} more`] : kept };
}

// ANSI escape sequences (CSI, OSC, two-character), then the control characters a terminal does not print.
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g;
const ESC = /\u001b[@-Z\\-_]/g;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** One line as a terminal leaves it: a carriage return moves back to its start and later characters write over earlier ones. */
function overwrite(line: string): string {
  if (!line.includes("\r")) { return line; }
  const out: string[] = [];
  let column = 0;
  for (const char of line) {
    if (char === "\r") { column = 0; continue; }
    out[column++] = char;
  }
  return out.join("");
}

/** Printed text as a terminal shows it: without colour codes, control characters or NUL bytes, and with each `\r` progress line reduced to what it ends as. */
function cleanStreamText(text: string): string {
  const plain = text.replace(/\r\n/g, "\n").replace(CSI, "").replace(OSC, "").replace(ESC, "").replace(CONTROL, "");
  return plain.includes("\r") ? plain.split("\n").map(overwrite).join("\n") : plain;
}

/** The stored size of one run's printed text: longer lines are cut, and past the line or character budget the middle is left out. */
const MAX_LINE_CHARS = 5_000;
const MAX_STORED_LINES = 2_000;
const MAX_STORED_CHARS = 200_000;
const HEAD_SHARE = 0.75;

function cutLine(line: string): string {
  return line.length <= MAX_LINE_CHARS ? line : `${line.slice(0, MAX_LINE_CHARS)}… (${line.length - MAX_LINE_CHARS} more characters)`;
}

/** @returns `text` within the stored budget: lines cut to MAX_LINE_CHARS, and the head and tail of a longer text around one `… N lines not shown …` line. */
function capOutputText(text: string): string {
  const ending = text.endsWith("\n") ? "\n" : "";
  const lines = (ending ? text.slice(0, -1) : text).split("\n").map(cutLine);
  const size = lines.reduce((total, line) => total + line.length + 1, 0);
  if (lines.length <= MAX_STORED_LINES && size <= MAX_STORED_CHARS) { return lines.join("\n") + ending; }
  const head: string[] = [];
  const tail: string[] = [];
  let used = 0;
  const headBudget = MAX_STORED_CHARS * HEAD_SHARE;
  for (const line of lines) {
    if (head.length >= MAX_STORED_LINES * HEAD_SHARE || used + line.length > headBudget) { break; }
    head.push(line);
    used += line.length + 1;
  }
  for (let i = lines.length - 1; i >= head.length; i--) {
    const line = lines[i]!;
    if (head.length + tail.length >= MAX_STORED_LINES || used + line.length > MAX_STORED_CHARS) { break; }
    tail.unshift(line);
    used += line.length + 1;
  }
  const left = lines.length - head.length - tail.length;
  return [...head, `… ${left} lines not shown …`, ...tail].join("\n") + ending;
}

/** The parts in order with each stream's text cleaned and capped; parts left empty are dropped. */
function cleanParts(parts: readonly CellOutputPart[]): CellOutputPart[] {
  const cleaned: CellOutputPart[] = [];
  for (const part of parts) {
    if (part.kind !== "stream") { cleaned.push(part); continue; }
    const text = capOutputText(cleanStreamText(part.text));
    if (text.trim() !== "") { appendStream(cleaned, part.name, text.endsWith("\n") ? text : `${text}\n`); }
  }
  return cleaned;
}

/**
 * Printed stdout and a text value (or an error) stay one `text`, as they always were; any other mix keeps its parts in `outputs`
 * and the value alone in `text`, so stderr, tables and earlier figures keep their place.
 */
function splitOutputs(parts: readonly CellOutputPart[], response: DriverResponse | undefined): { text?: string; outputs?: CellOutputPart[] } {
  const value = response?.error === undefined && response?.text !== undefined ? capOutputText(cleanStreamText(response.text)) : undefined;
  const plainValue = response?.latex === undefined && typeof response?.plot !== "string" && response?.image === undefined;
  if (plainValue && parts.every((part) => part.kind === "stream" && part.name === "stdout")) {
    const stdout = parts.map((part) => part.kind === "stream" ? part.text : "").join("").replace(/\r?\n$/, "");
    const text = [stdout, value].filter((part): part is string => part !== undefined && part !== "").join("\n");
    return text || value !== undefined ? { text } : {};
  }
  return { ...(value !== undefined ? { text: value } : {}), ...(parts.length > 0 ? { outputs: [...parts] } : {}) };
}

export function toResult(outcome: Outcome, language: CellLanguage, durationMs: number): CellResult {
  const response = outcome.kind === "response" ? outcome.response : undefined;
  const parts = cleanParts([...outcome.parts, ...(response?.outputs ?? [])]);
  if (outcome.kind === "ended") {
    return { status: outcome.status, language, ...(outcome.error !== undefined ? { error: outcome.error } : {}), ...splitOutputs(parts, undefined), durationMs };
  }
  const warnings = capWarnings(response!.warnings);
  const split = splitOutputs(parts, response);
  if (response!.error !== undefined) {
    return { status: "error", language, error: capOutputText(cleanStreamText(response!.error)), ...split, ...warnings, durationMs };
  }
  return {
    status: "ok",
    language,
    ...(response!.latex !== undefined ? { latex: response!.latex } : {}),
    ...split,
    ...(response!.image !== undefined ? { image: response!.image } : {}),
    ...(response!.controls !== undefined ? { controls: response!.controls } : {}),
    ...(typeof response!.plot === "string" ? { plot: response!.plot } : {}),
    ...warnings,
    durationMs,
  };
}
