// Converts a LabShelf notebook (.qmd) into a Jupyter notebook (nbformat 4.5): its text, its cells and the outputs stored under them.
// CONTRACT: documents/contracts/qmd-items.md#outputs
import { extractLineContent, findCellFences, findCodeFences, findOutputs, parseItemFile, splitLines } from "../qmd/item/index.js";
import { toCellLanguage, type CellLanguage } from "../qmd/compute/index.js";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

interface TextPiece { kind: "text"; text: string }
interface CellPiece { kind: "cell"; language: CellLanguage; code: string; output: string; failed: boolean; source: string }
type Piece = TextPiece | CellPiece;

const ANY_OPENER = /^ {0,3}`{3,}[ \t]*\{?[ \t]*([A-Za-z]+)/;
const CELL_OPENER = /^ {0,3}`{3,}[ \t]*\{[ \t]*([A-Za-z]+)/;

const KERNELS: Readonly<Record<CellLanguage, { name: string; display_name: string; language: string }>> = {
  python: { name: "python3", display_name: "Python 3", language: "python" },
  r: { name: "ir", display_name: "R", language: "R" },
  mathematica: { name: "wolframlanguage", display_name: "Wolfram Language", language: "Wolfram Language" },
};

/** The body's text and its runnable cells in order, each cell with the output block that names it. */
function splitBody(body: string): Piece[] {
  const lines = splitLines(body);
  const offsets = [0];
  for (const line of lines) { offsets.push(offsets.at(-1)! + line.length); }
  const outputs = findOutputs(body);
  const cuts: { start: number; end: number; piece?: CellPiece }[] = outputs.map(({ start, end }) => ({ start, end }));
  for (const cell of findCellFences(lines)) {
    const output = outputs.find((candidate) => candidate.cell === cell.name);
    // LabShelf also runs a fence without braces; one that ran or carries a label was used as a cell, any other is an example.
    const opener = cell.label !== undefined || output !== undefined ? ANY_OPENER : CELL_OPENER;
    const language = toCellLanguage(opener.exec(extractLineContent(lines[cell.open]!))?.[1]);
    if (language === undefined) { continue; }
    const head = output === undefined ? "" : body.slice(output.start, body.indexOf("\n", output.start));
    const start = offsets[cell.open]!;
    const end = offsets[cell.close + 1]!;
    const code = lines.slice(cell.open + 1, cell.close).join("").replace(/\r\n?/g, "\n").replace(/\n$/, "");
    cuts.push({
      start, end,
      piece: { kind: "cell", language, code, output: output?.content ?? "", failed: /\bstatus="?error\b/.test(head), source: body.slice(start, end) },
    });
  }
  const pieces: Piece[] = [];
  let from = 0;
  for (const cut of cuts.sort((a, b) => a.start - b.start)) {
    pieces.push({ kind: "text", text: body.slice(from, cut.start) });
    if (cut.piece) { pieces.push(cut.piece); }
    from = cut.end;
  }
  pieces.push({ kind: "text", text: body.slice(from) });
  return pieces;
}

/** The language of most cells, the first one on a tie; Python when nothing runs. */
function mainLanguage(pieces: readonly Piece[]): CellLanguage {
  const counts = new Map<CellLanguage, number>();
  for (const piece of pieces) {
    if (piece.kind === "cell") { counts.set(piece.language, (counts.get(piece.language) ?? 0) + 1); }
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "python";
}

/** Text as Jupyter stores it: one string per line, each but the last ending in a newline. */
const sourceLines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

const IMAGE = /^!\[[^\]]*\]\(data:image\/png;base64,([A-Za-z0-9+/]+={0,2})\)[ \t]*$/;
const MATH = /^\$\$ (.+) \$\$$/;
const RAW_FENCE = /^\s*`+\{=/;

function errorOutput(printed: string): Json {
  const trace = printed.replace(/\n$/, "").split("\n");
  const last = trace.at(-1) ?? "";
  const named = /^([A-Za-z_][\w.]*):[ \t]*(.*)$/.exec(last);
  return { output_type: "error", ename: named?.[1] ?? "Error", evalue: named?.[2] ?? last, traceback: trace };
}

const display = (data: { [mime: string]: Json }): Json => ({ output_type: "display_data", data, metadata: {} });

/** The stored output Markdown as Jupyter outputs: PNG lines, `$$ … $$` lines, printed fences and, for a failed cell, its last fence as the error. */
function jupyterOutputs(piece: CellPiece): Json[] {
  const lines = splitLines(piece.output);
  const fences = findCodeFences(lines);
  const lastFence = [...fences.keys()].filter((open) => !RAW_FENCE.test(lines[open]!)).at(-1);
  const outputs: Json[] = [];
  let loose = "";
  const flush = (): void => {
    const text = loose.trim();
    if (text !== "") { outputs.push(display({ "text/markdown": sourceLines(text), "text/plain": sourceLines(text) })); }
    loose = "";
  };
  for (let i = 0; i < lines.length; i++) {
    const line = extractLineContent(lines[i]!);
    const close = fences.get(i);
    if (close !== undefined) {
      flush();
      const printed = lines.slice(i + 1, close).join("").replace(/\r\n?/g, "\n");
      if (piece.failed && i === lastFence) { outputs.push(errorOutput(printed)); }
      else if (!RAW_FENCE.test(line)) { outputs.push({ output_type: "stream", name: line.includes(".stderr") ? "stderr" : "stdout", text: sourceLines(printed) }); }
      i = close;
      continue;
    }
    const png = IMAGE.exec(line)?.[1];
    const tex = MATH.exec(line.trim())?.[1];
    if (png === undefined && tex === undefined) { loose += lines[i]!; continue; }
    flush();
    outputs.push(png !== undefined ? display({ "image/png": png, "text/plain": ["<Figure>"] }) : display({ "text/latex": [`$$${tex!}$$`], "text/plain": [tex!] }));
  }
  flush();
  return outputs;
}

/** Text between cells loses the blank lines that only separated it from them, and Pandoc's ```{.python} becomes the ```python Jupyter highlights. */
const trimBlank = (text: string): string => text.replace(/\r\n?/g, "\n").replace(/^( {0,3}(?:`{3,}|~{3,}))[ \t]*\{\.([\w-]+)\}[ \t]*$/gm, "$1$2").replace(/^(?:[ \t]*\n)+/, "").trimEnd();

const YAML_HEADER = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/;

/** The .ipynb text of a notebook file. A cell in another language than the notebook's is kept as Markdown, except R in a Python notebook, which Jupyter runs with `%%R`. */
export function exportJupyterNotebook(qmd: string): string {
  const pieces = parseItemFile(qmd).segments.flatMap((segment): Piece[] => splitBody(segment.kind === "item" ? segment.body : segment.text));
  const language = mainLanguage(pieces);
  const cells: Json[] = [];
  const add = (cell: { [key: string]: Json }): void => { cells.push({ id: `cell-${cells.length + 1}`, metadata: {}, ...cell }); };
  const markdown = (text: string): void => { if (text !== "") { add({ cell_type: "markdown", source: sourceLines(text) }); } };
  pieces.forEach((piece, index) => {
    if (piece.kind === "text") {
      const text = trimBlank(piece.text);
      const header = index === 0 ? YAML_HEADER.exec(text)?.[0] ?? "" : "";
      if (header !== "") { add({ cell_type: "raw", source: sourceLines(header.trimEnd()) }); }
      markdown(trimBlank(text.slice(header.length)));
      return;
    }
    const viaMagic = piece.language === "r" && language === "python";
    if (piece.language !== language && !viaMagic) { markdown(piece.source.trim()); return; }
    add({ cell_type: "code", execution_count: null, source: sourceLines(viaMagic ? `%%R\n${piece.code}` : piece.code), outputs: jupyterOutputs(piece) });
  });
  const kernel = KERNELS[language];
  return `${JSON.stringify({ cells, metadata: { kernelspec: kernel, language_info: { name: kernel.language } }, nbformat: 4, nbformat_minor: 5 }, null, 1)}\n`;
}
