// Writes a cell's run result into its item body as the output block right after the cell.
// CONTRACT: documents/contracts/qmd-items.md#outputs
import { deriveCodeHash, extractLineContent, extractLineEnding, findCellFences, findOutputs, formatOutput, formatOutputParams, formatPlotContent, isBlankLine, parsePlotSpec, pngOutput, splitLines, STDERR_FENCE } from "../item/index.js";
import type { CellParamValue } from "../item/index.js";
import type { CellOutputPart, CellResult } from "./cellRunner.js";
import { plotAlt, plotContent } from "./plotContent.js";

interface CellLocation {
  readonly open: number;
  readonly close: number;
  /** The cell has no `#| label:` line and is addressed as `cell-<n>`. */
  readonly unlabeled: boolean;
}

/**
 * Returns `body` with the result's output block inserted after the cell labelled `cellLabel`, or replacing that
 * cell's existing block. An unlabeled cell is addressed as `cell-<n>` (1-based) and gets that label written.
 * Missing results, cancelled ones that printed nothing, and a label no cell has, return `body` unchanged.
 */
export async function writeCellOutput(body: string, cellLabel: string, result: CellResult, meta: { ran: string; params?: Record<string, CellParamValue> }): Promise<string> {
  if (result.status === "missing" || (result.status === "cancelled" && !hasPrinted(result))) { return body; }
  const lines = splitLines(body);
  const cell = findCell(lines, cellLabel);
  if (!cell) { return body; }
  const eol = extractLineEnding(body);
  const code = lines.slice(cell.open + 1, cell.close).join("");
  const error = result.status !== "ok";
  const block = formatOutput({
    cell: cellLabel,
    source: await deriveCodeHash(code),
    engine: result.language,
    ran: meta.ran,
    ...(meta.params && Object.keys(meta.params).length > 0 ? { params: formatOutputParams(meta.params) } : {}),
    content: formatCellContent(result),
    ...(error ? { status: "error" as const } : {}),
  }, eol);

  // The cell's own block right under it is the one a rerun replaces, before any other block that names the label.
  const outputs = findOutputs(body);
  const after = offsetOfLine(lines, nextContentLine(lines, cell.close + 1));
  const existing = outputs.find((output) => output.start === after && output.cell === cellLabel) ?? outputs.find((output) => output.cell === cellLabel);
  const labelLine = cell.unlabeled ? `#| label: ${cellLabel}${eol}` : "";
  const openEnd = offsetOfLine(lines, cell.open + 1);
  if (existing) {
    const labeled = body.slice(0, openEnd) + labelLine + body.slice(openEnd);
    const shift = existing.start >= openEnd ? labelLine.length : 0;
    return labeled.slice(0, existing.start + shift) + block + labeled.slice(existing.end + shift);
  }
  const closeLine = lines[cell.close]!;
  const closeEnd = offsetOfLine(lines, cell.close + 1);
  const separator = closeLine === extractLineContent(closeLine) ? eol : "";
  return body.slice(0, openEnd) + labelLine + body.slice(openEnd, closeEnd) + separator + block + body.slice(closeEnd);
}

/** Whether a stopped run printed or drew anything, which it then keeps. */
function hasPrinted(result: CellResult): boolean {
  return (result.text !== undefined && result.text !== "") || (result.outputs?.length ?? 0) > 0;
}

/** The error line of a run that ended without its own error text. */
function endText(result: CellResult): string {
  const seconds = Math.round(result.durationMs / 1000);
  if (result.status === "timeout") { return `timed out after ${seconds} s`; }
  return result.status === "cancelled" ? `stopped after ${seconds} s` : "";
}

/**
 * The stored Markdown of a result: its parts in order (stdout fenced, stderr in a `{.stderr}` fence, tables as pipe tables, display math as `$$ … $$`,
 * figures as PNG lines with their plot fence), then its value or error, one blank line between them.
 */
export function formatCellContent(result: CellResult): string {
  const failed = result.status !== "ok";
  // A failed or stopped run's `text` is what the cell printed before it ended.
  const printed: CellOutputPart[] = failed && result.text ? [{ kind: "stream", name: "stdout", text: result.text }] : [];
  const parts = [...printed, ...(result.outputs ?? [])].map((part) => formatPart(result, part));
  const value = failed ? fenced(result.error ?? endText(result)) : formatValue(result);
  return [...parts, value].filter((part) => part !== "").join("\n");
}

function formatValue(result: CellResult): string {
  if (result.latex !== undefined) { return `$$ ${result.latex} $$\n`; }
  const plot = plotContent(result);
  if (plot !== null) { return plot; }
  if (result.image !== undefined && pngOutput(result.image)) { return `![${plotAlt(result)}](${result.image})\n`; }
  return result.text === undefined ? "" : fenced(result.text);
}

function formatPart(result: CellResult, part: CellOutputPart): string {
  if (part.kind === "stream") { return fenced(part.text, part.name === "stderr" ? STDERR_FENCE : "```"); }
  if (part.kind === "table") { return `${part.text.trim()}\n`; }
  if (part.kind === "math") { return `$$ ${part.tex} $$\n`; }
  const spec = part.plot === undefined ? null : parsePlotSpec(part.plot);
  const image = { alt: plotAlt(result), src: part.src };
  return spec ? formatPlotContent(image, spec) : `![${image.alt}](${image.src})\n`;
}

/** `text` in a fence opened by `opener`; a fence of more backticks than any run inside it, so printed backticks never close it. */
function fenced(text: string, opener = "```"): string {
  const longest = Math.max(2, ...Array.from(text.matchAll(/`{3,}/g), (match) => match[0].length));
  const ticks = "`".repeat(longest + 1);
  return opener.replace(/^`+/, ticks) + "\n" + text.replace(/(?:\r\n|\n|\r)$/, "") + "\n" + ticks + "\n";
}

/** The cell labelled `label`, or the unlabeled n-th cell when `label` is `cell-<n>`; raw-format fences and fences inside divs are not cells. */
/** @returns the leading `#|` option lines of the cell labelled `cellLabel` (an unlabeled cell is `cell-<n>`), each ending in a newline; empty when it has none or no cell has the label. */
export function readCellOptions(body: string, cellLabel: string): string {
  const lines = splitLines(body);
  const cell = findCell(lines, cellLabel);
  if (!cell) { return ""; }
  let options = "";
  for (let line = cell.open + 1; line < cell.close && /^#\|/.test(lines[line]!); line++) { options += `${extractLineContent(lines[line]!)}\n`; }
  return options;
}

function findCell(lines: readonly string[], label: string): CellLocation | undefined {
  const cells = findCellFences(lines);
  const own = cells.find((cell) => cell.label === label);
  if (own) { return { open: own.open, close: own.close, unlabeled: false }; }
  const nth = cells.find((cell) => cell.label === undefined && label === `cell-${cell.position}`);
  return nth && { open: nth.open, close: nth.close, unlabeled: true };
}

/** The first non-blank line from `line` on. */
function nextContentLine(lines: readonly string[], line: number): number {
  let next = line;
  while (next < lines.length && isBlankLine(lines[next]!)) { next++; }
  return next;
}

function offsetOfLine(lines: readonly string[], line: number): number {
  let offset = 0;
  for (let i = 0; i < line; i++) { offset += lines[i]!.length; }
  return offset;
}
