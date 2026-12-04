// The cell driver wire format: sentinel-framed JSON response lines, the ready line, line splitting, and the mapping of an outcome to a CellResult.
import { StringDecoder } from "node:string_decoder";

import { pngOutput } from "../../item/index.js";
import type { CellLanguage } from "../cellLanguage.js";
import type { CellControl, CellOutputPart, CellResult, CellStatus } from "../cellRunner.js";

export const SENTINEL = "\u0001LABSHELF\u0001";

export interface DriverResponse { id: number; latex?: string; text?: string; error?: string; controls?: CellControl[]; plot?: string; outputs?: CellOutputPart[]; math?: unknown; variables?: unknown; truncated?: unknown; warnings?: string[] }

const MAX_WARNINGS = 20;
const MAX_WARNING_LENGTH = 500;

export type Outcome = { kind: "response"; response: DriverResponse; output: string[] } | { kind: "ended"; status: CellStatus; error?: string; output: string[] };

export function parseResponse(line: string): DriverResponse | undefined {
  try {
    const parsed: unknown = JSON.parse(line.slice(SENTINEL.length));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) { return undefined; }
    const id = (parsed as { id?: unknown }).id;
    if (typeof id !== "number") { return undefined; }
    const { warnings, outputs, ...rest } = parsed as DriverResponse & { warnings?: unknown; outputs?: unknown };
    const valid = Array.isArray(warnings) && warnings.every((warning) => typeof warning === "string");
    const parts = Array.isArray(outputs) ? outputs.filter(isOutputPart) : [];
    return { ...rest, ...(valid ? { warnings } : {}), ...(parts.length > 0 ? { outputs: parts } : {}) } as DriverResponse;
  } catch {
    return undefined;
  }
}

/** A stream part with its text, or an image part whose `src` is a PNG data URL and whose `plot`, when present, is a string. */
function isOutputPart(value: unknown): value is CellOutputPart {
  if (typeof value !== "object" || value === null) { return false; }
  const part = value as Record<string, unknown>;
  if (part.kind === "stream") { return (part.name === "stdout" || part.name === "stderr") && typeof part.text === "string" && part.text !== ""; }
  return part.kind === "image" && typeof part.src === "string" && pngOutput(part.src) !== null && (part.plot === undefined || typeof part.plot === "string");
}

export function isReadyLine(line: string): boolean {
  try {
    const parsed: unknown = JSON.parse(line.slice(SENTINEL.length));
    return typeof parsed === "object" && parsed !== null && (parsed as { ready?: unknown }).ready === true;
  } catch {
    return false;
  }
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

/** At most MAX_WARNINGS warnings, then one `… N more` entry; each cut to MAX_WARNING_LENGTH characters. */
function capWarnings(warnings: readonly string[] | undefined): { warnings?: string[] } {
  if (warnings === undefined || warnings.length === 0) { return {}; }
  const kept = warnings.slice(0, MAX_WARNINGS).map((warning) => warning.length > MAX_WARNING_LENGTH ? warning.slice(0, MAX_WARNING_LENGTH - 1) + "…" : warning);
  const extra = warnings.length - kept.length;
  return { warnings: extra > 0 ? [...kept, `… ${extra} more`] : kept };
}

/** The parts in order, the process output first as stdout, with neighbouring parts of one stream joined. */
function mergeParts(printed: string, parts: readonly CellOutputPart[]): CellOutputPart[] {
  const merged: CellOutputPart[] = [];
  for (const part of printed ? [{ kind: "stream", name: "stdout", text: printed + "\n" } as const, ...parts] : parts) {
    const last = merged.at(-1);
    if (part.kind === "stream" && last?.kind === "stream" && last.name === part.name) {
      merged[merged.length - 1] = { ...last, text: (last.text.endsWith("\n") ? last.text : last.text + "\n") + part.text };
    } else {
      merged.push(part);
    }
  }
  return merged;
}

/**
 * Printed stdout and a text value (or an error) stay one `text`, as they always were; any other mix keeps its parts in `outputs`
 * and the value alone in `text`, so printed text never runs into a PNG and stderr and earlier figures are not lost.
 */
function splitOutputs(printed: string, response: DriverResponse | undefined): { text?: string; outputs?: CellOutputPart[] } {
  const parts = mergeParts(printed, response?.outputs ?? []);
  const value = response?.error === undefined ? response?.text : undefined;
  const plainValue = response?.latex === undefined && typeof response?.plot !== "string" && !(value !== undefined && pngOutput(value));
  if (plainValue && parts.every((part) => part.kind === "stream" && part.name === "stdout")) {
    const stdout = parts.map((part) => part.kind === "stream" ? part.text : "").join("").replace(/\r?\n$/, "");
    const text = [stdout, value].filter((part): part is string => part !== undefined && part !== "").join("\n");
    return text || value !== undefined ? { text } : {};
  }
  return { ...(value !== undefined ? { text: value } : {}), outputs: parts };
}

export function toResult(outcome: Outcome, language: CellLanguage, durationMs: number): CellResult {
  const printed = outcome.output.join("\n");
  if (outcome.kind === "ended") {
    return { status: outcome.status, language, ...(outcome.error !== undefined ? { error: outcome.error } : {}), ...splitOutputs(printed, undefined), durationMs };
  }
  const { response } = outcome;
  const warnings = capWarnings(response.warnings);
  const split = splitOutputs(printed, response);
  if (response.error !== undefined) {
    return { status: "error", language, error: response.error, ...split, ...warnings, durationMs };
  }
  return {
    status: "ok",
    language,
    ...(response.latex !== undefined ? { latex: response.latex } : {}),
    ...split,
    ...(response.controls !== undefined ? { controls: response.controls } : {}),
    ...(typeof response.plot === "string" ? { plot: response.plot } : {}),
    ...warnings,
    durationMs,
  };
}
