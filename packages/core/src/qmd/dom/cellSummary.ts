// The one summary line of a collapsed code cell (plan D8): '<Language> · <kind> · ran <when>', read from the cell, its output nodes and a clock.
import type { Node as ProseNode } from "prosemirror-model";
import { cellLanguageLabel } from "../compute/index.js";
import { parseDivOpener, readAttribute, readOutputImage, readOutputPlot } from "../item/index.js";
import { fenceCellLanguage } from "./inlineViews.js";
import { outputContent, readCellLabel } from "./outputView.js";

/** What a collapsed cell's summary says about its result. The out-of-date states depend on the editor (code hash, cells above) and are set by the view. */
export type CellSummaryState = "ok" | "error" | "out-of-date" | "maybe-out-of-date" | "none" | "unsupported";

/** A collapsed cell's summary: its text, its state and `hint`, the cell's label or else its first code line, so collapsed cells tell apart. */
export interface CellSummary { readonly text: string; readonly state: CellSummaryState; readonly hint?: string }

/** How long a hint may be before it is cut with an ellipsis. */
const HINT_MAX = 48;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The language as the language picker shows it, or the fence language as written. */
export function cellLanguageName(lang: string | null): string {
  const language = fenceCellLanguage(lang);
  return language ? cellLanguageLabel(language) : (lang ?? "").replace(/^[=.]/, "");
}

/** Whether an output block's opening line says `status="error"`. */
export function isErrorOutput(raw: string): boolean {
  const opener = parseDivOpener(raw.split(/\r\n|\n|\r/, 1)[0] ?? "");
  return opener !== undefined && readAttribute(opener, "status") === "error";
}

/** The kind word of a non-error result: 2D plot, 3D plot, image, LaTeX or text. */
function kindOf(content: string): string {
  const plot = readOutputPlot(content);
  if (plot) return plot.spec.dim === 3 ? "3D plot" : "2D plot";
  if (readOutputImage(content)) return "image";
  if (/^\s*\$\$[\s\S]*?\$\$\s*$/.test(content)) return "LaTeX";
  return "text";
}

const dayStart = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** 'just now', 'N min ago', 'N h ago' (same day), 'yesterday', else the day and month (and the year when it is not this year), in local time. */
function formatWhen(ran: number, now: Date): string {
  const ago = now.getTime() - ran;
  if (ago < MINUTE) return "just now";
  if (ago < HOUR) return `${Math.floor(ago / MINUTE)} min ago`;
  const then = new Date(ran);
  const today = dayStart(now);
  if (dayStart(then) === today) return `${Math.floor(ago / HOUR)} h ago`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
  if (dayStart(then) === yesterday) return "yesterday";
  const date = `${then.getDate()} ${MONTHS[then.getMonth()]!}`;
  return then.getFullYear() === now.getFullYear() ? date : `${date} ${then.getFullYear()}`;
}

/** The cell's label as written (not a `cell-<n>` position label), else its first non-empty code line, cut to {@link HINT_MAX} characters; undefined for an empty cell. */
function cellHint(cell: ProseNode): string | undefined {
  const label = readCellLabel((cell.attrs.options as string | null) ?? "");
  // A position label the host wrote (`cell-3`) says less than the code.
  const named = /^cell-\d+$/.test(label) ? "" : label;
  const line = named || ((cell.attrs.code as string | null) ?? "").split(/\r\n|\n|\r/).map((text) => text.trim()).find((text) => text !== "");
  if (!line) return undefined;
  return line.length > HINT_MAX ? `${line.slice(0, HINT_MAX - 1)}…` : line;
}

/**
 * The summary of a collapsed `cell` with its `outputs` (the output nodes after it), at `now`. An error output makes the kind 'error' and the state 'error',
 * so an error is never summarised as ok; without outputs the cell has 'no output' and was 'not run', or, in a language no host runs, says so ('unsupported').
 * Returns only 'ok', 'error', 'none' or 'unsupported'.
 */
export function cellSummary(cell: ProseNode, outputs: readonly ProseNode[], now: Date): CellSummary {
  const lang = cell.attrs.lang as string | null;
  const language = cellLanguageName(lang);
  const hint = cellHint(cell);
  const withHint = (summary: { text: string; state: CellSummaryState }): CellSummary => (hint ? { ...summary, hint } : summary);
  if (outputs.length === 0) {
    if (!fenceCellLanguage(lang)) return withHint({ text: `${language} · not supported: cells run Python, R or Mathematica`, state: "unsupported" });
    return withHint({ text: `${language} · no output · not run`, state: "none" });
  }
  const raws = outputs.map((output) => output.attrs.raw as string);
  const error = raws.some(isErrorOutput);
  const content = raws.map(outputContent).find((text) => text.trim() !== "");
  const kind = error ? "error" : content === undefined ? "no output" : kindOf(content);
  const times = outputs.map((output) => Date.parse((output.attrs.ran as string | null) ?? "")).filter((time) => !Number.isNaN(time));
  const parts = [language, kind];
  if (times.length > 0) parts.push(`ran ${formatWhen(Math.max(...times), now)}`);
  return withHint({ text: parts.join(" · "), state: error ? "error" : "ok" });
}
