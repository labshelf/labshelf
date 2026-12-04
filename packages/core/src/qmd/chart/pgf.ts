// The pgfplots picture of a chart (plan charts, D7): a tikzpicture holding one axis (a 3D axis for 3D charts) with an
// \addplot per visible function or trace, for the charts pgfplots can draw; null for the rest, which stay image-only.
// The text has no guard: formatChartBlock wraps it in the \pgfplotsset guard. DOM-free.
// CONTRACT: documents/contracts/qmd-items.md#charts
import { parseExpr, formatPgfExpr } from "../../drawing/index.js";
import { escapeLatexText } from "../../latex/index.js";
import { traceName } from "./traces.js";
import { EXPORT_THEME, type ChartAxis, type ChartFn, type ChartModel, type ChartTable, type ChartTrace } from "./model.js";

type Cell = number | string | null;

/** The PNG export's size in pixels, the aspect when the layout sets none. */
const DEFAULT_PX = { width: 640, height: 400 };
/** The most table rows written as coordinates, so LaTeX's main memory holds the figure; a longer table is sampled evenly. */
const MAX_ROWS = 2000;
const DEFAULT_SAMPLES_2D = 100;
/** The samples of y = f(x) and x = f(y) without their own: enough that a curve leaving the view at a pole ends near its edge. */
const DEFAULT_SAMPLES_GRAPH = 400;
/** The most date ticks on a date axis. */
const DATE_TICKS = 6;
const DAY_MS = 86400000;
/** An ISO date, optionally with a time: 2026-02-01, 2026-02-01 12:30, 2026-02-01T12:30:00. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?$/;
/** Parameter names pgfmath can take as a declared function: letters only, and none of its own names or a plot variable. */
const DECLARABLE = /^[A-Za-z]+$/;
const PGF_RESERVED = new Set(["e", "pi", "x", "y", "z", "t", "u", "v", "deg", "rad", "rnd", "rand", "true", "false", "ln", "log", "exp", "abs", "min", "max", "mod", "int", "frac", "real", "sqrt", "sin", "cos", "tan", "sec", "cosec", "cot", "floor", "ceil", "round", "sign", "veclen", "pow", "and", "or", "not", "ifthenelse", "dim", "width", "height", "depth", "scalar", "array", "factorial", "div", "gcd", "isprime", "iseven", "isodd", "Mod", "neg", "sinh", "cosh", "tanh", "asin", "acos", "atan", "atan2"]);
const DEFAULT_SAMPLES_3D = 30;
const MAX_SAMPLES = 400;
const DEFAULT_VIEW: [number, number] = [-10, 10];
const DEFAULT_ANGLE: [number, number] = [0, 2 * Math.PI];
/** Plotly's default 3D camera eye. */
const DEFAULT_EYE = { x: 1.25, y: 1.25, z: 1.25 };
const FILL_OPACITY = 0.3;
class Unmappable extends Error {}

/** Stops the picture with the reason, in words for the user, that pgfplots cannot draw the chart. */
function unmappable(reason = "a number in the figure is not finite"): never {
  throw new Unmappable(reason);
}

/** A number in short decimal form: six significant digits, never -0. */
function num(value: number): string {
  if (!Number.isFinite(value)) { unmappable(); }
  const short = Number(value.toPrecision(6));
  return short === 0 ? "0" : String(short);
}

/** A #rgb or #rrggbb colour as an xcolor rgb,255 expression; null for any other colour text. */
function rgb(colour: string): string | null {
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(colour.trim())?.[1];
  if (hex === undefined) { return null; }
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  return `{rgb,255:red,${r};green,${g};blue,${b}}`;
}

/** The colour of the item at `index`: its own when it is a hex colour, else the palette's. */
function colourOf(own: string | undefined, index: number): string {
  return (own !== undefined ? rgb(own) : null) ?? rgb(EXPORT_THEME.palette[index % EXPORT_THEME.palette.length]!)!;
}

function opts(list: readonly string[]): string {
  return list.length > 0 ? `[${list.join(", ")}]` : "";
}

function samplesOf(steps: number | undefined, fallback: number): number {
  return steps !== undefined && Number.isFinite(steps) && steps >= 1 ? Math.min(MAX_SAMPLES, Math.max(2, Math.round(steps))) : fallback;
}

function range(name: string, r: readonly [number, number]): string {
  return `${name}=${num(r[0])}:${num(r[1])}`;
}

/** The parts of a function printed in pgfmath syntax, with the chart's variables inlined; unmappable when one does not parse. */
function exprs(fn: ChartFn, count: number, own: readonly string[], model: ChartModel): string[] {
  const params = model.vars.map((v) => v.name).filter((name) => !own.includes(name));
  // A declared parameter stays by name (declare function in the axis options); any other is inlined as its value.
  const env: Record<string, number> = {};
  for (const v of model.vars) { if (!isDeclarable(v.name)) { env[v.name] = v.value; } }
  const out: string[] = [];
  for (let part = 0; part < count; part += 1) {
    const text = fn.expr[part];
    if (text === undefined) { unmappable(); }
    const parsed = parseExpr(text, { vars: own, params });
    if (!parsed.ok) { unmappable(`the expression ${text} has no pgfplots form`); }
    out.push(formatPgfExpr(parsed.ast, env));
  }
  return out;
}

interface Plot { line: string; name: string | undefined }

const isDeclarable = (name: string): boolean => DECLARABLE.test(name) && !PGF_RESERVED.has(name);

/** The axis option declaring the parameters a picture keeps by name, as zero-argument pgfmath functions; none without such parameters. */
function declaredParams(model: ChartModel): string[] {
  const declared = model.vars.filter((v) => isDeclarable(v.name));
  return declared.length === 0 ? [] : [`declare function={${declared.map((v) => `${v.name}=${num(v.value)};`).join("")}}`];
}

/** The x and y views of a 2D function chart, the editor's: the axes' ranges, -10 to 10 by default. */
function viewsOf(model: ChartModel): { x: readonly [number, number]; y: readonly [number, number] } {
  return { x: model.layout.xaxis.range ?? DEFAULT_VIEW, y: model.layout.yaxis.range ?? DEFAULT_VIEW };
}

function fn2dPlot(fn: ChartFn, index: number, model: ChartModel): Plot {
  if ((fn.rel ?? "=") !== "=") { unmappable("an inequality has no pgfplots form"); }
  const colour = `color=${colourOf(fn.color, index)}`;
  const steps = Array.isArray(fn.steps) ? fn.steps[0] : fn.steps;
  const samples = `samples=${samplesOf(steps, DEFAULT_SAMPLES_2D)}`;
  const graphSamples = `samples=${samplesOf(steps, DEFAULT_SAMPLES_GRAPH)}`;
  const view = viewsOf(model);
  switch (fn.kind) {
    case "y": {
      // Values outside the y view are dropped and the line jumps there, so a pole draws no connector across the axis.
      const [f] = exprs(fn, 1, ["x"], model);
      const domain = range("domain", fn.domain ?? view.x);
      return { line: `\\addplot${opts([domain, graphSamples, range("restrict y to domain", view.y), colour, "no markers"])}{${f}};`, name: fn.name };
    }
    case "x": {
      const [f] = exprs(fn, 1, ["y"], model);
      const domain = range("domain", fn.domain ?? view.y);
      return { line: `\\addplot${opts(["variable=y", domain, graphSamples, range("restrict x to domain", view.x), colour, "no markers"])}({${f}},{y});`, name: fn.name };
    }
    case "param": {
      const [x, y] = exprs(fn, 2, ["t"], model);
      const domain = range("domain", fn.domain ?? DEFAULT_ANGLE);
      return { line: `\\addplot${opts(["variable=t", domain, samples, colour, "no markers"])}({${x}},{${y}});`, name: fn.name };
    }
    case "polar": {
      // formatPgfExpr writes θ as x, the plot's variable here.
      const [r] = exprs(fn, 1, ["θ"], model);
      const domain = range("domain", fn.domain ?? DEFAULT_ANGLE);
      return { line: `\\addplot${opts([domain, samples, colour, "no markers"])}({(${r})*cos(x)},{(${r})*sin(x)});`, name: fn.name };
    }
    default:
      return unmappable("an implicit curve has no pgfplots form");
  }
}

function fn3dPlot(fn: ChartFn, index: number, model: ChartModel): Plot {
  const [n1, n2] = Array.isArray(fn.steps) ? fn.steps : [fn.steps, fn.steps];
  const samples = `samples=${samplesOf(n1, DEFAULT_SAMPLES_3D)}`;
  const samplesY = `samples y=${samplesOf(n2, DEFAULT_SAMPLES_3D)}`;
  switch (fn.kind) {
    case "surface": {
      const [f] = exprs(fn, 1, ["x", "y"], model);
      const domain = range("domain", fn.domain ?? DEFAULT_VIEW);
      const domainY = range("domain y", fn.domain2 ?? DEFAULT_VIEW);
      return { line: `\\addplot3${opts(["surf", domain, domainY, samples, samplesY])}{${f}};`, name: fn.name };
    }
    case "param3d": {
      const [x, y, z] = exprs(fn, 3, ["u", "v"], model);
      const domain = range("domain", fn.domain ?? DEFAULT_ANGLE);
      const domainY = range("domain y", fn.domain2 ?? DEFAULT_ANGLE);
      return { line: `\\addplot3${opts(["surf", "variable=u", "variable y=v", domain, domainY, samples, samplesY])}({${x}},{${y}},{${z}});`, name: fn.name };
    }
    case "curve3d": {
      const [x, y, z] = exprs(fn, 3, ["t"], model);
      const domain = range("domain", fn.domain ?? DEFAULT_ANGLE);
      return { line: `\\addplot3${opts(["variable=t", domain, samples, "samples y=0", `color=${colourOf(fn.color, index)}`, "no markers"])}({${x}},{${y}},{${z}});`, name: fn.name };
    }
    default:
      return unmappable("this kind of 3D function has no pgfplots form");
  }
}

/** The index of a spreadsheet column letter (A is 0, AA is 26). */
function columnIndex(letter: string): number {
  let index = 0;
  for (const char of letter) { index = index * 26 + (char.charCodeAt(0) - 64); }
  return index - 1;
}

function columnOf(table: ChartTable, letter: string | undefined): Cell[] {
  if (letter === undefined) { return []; }
  return table.cols[columnIndex(letter)]?.values ?? [];
}

function isText(cells: readonly Cell[]): boolean {
  return cells.some((cell) => typeof cell === "string" && cell.trim() !== "");
}

/** The category of a cell on a text axis: its trimmed text, or null for a gap; a number is its decimal text. */
function categoryOf(cell: Cell | undefined): string | null {
  if (typeof cell === "number") { return Number.isFinite(cell) ? String(cell) : null; }
  return typeof cell === "string" && cell.trim() !== "" ? cell.trim() : null;
}

/** How the cells of a column become coordinates: a number axis, a category axis (the category's index) or a date axis (days after `start`). */
type Scale = { kind: "number" } | { kind: "category"; categories: readonly string[] } | { kind: "date"; start: number };
const NUMBERS: Scale = { kind: "number" };

/** The time of an ISO date cell in milliseconds (UTC); null for any other cell. */
function dateOf(cell: Cell | undefined): number | null {
  if (typeof cell !== "string" || !ISO_DATE.test(cell.trim())) { return null; }
  const text = cell.trim();
  const time = Date.parse(text.length === 10 ? `${text}T00:00:00Z` : /Z$/.test(text) ? text.replace(" ", "T") : `${text.replace(" ", "T")}Z`);
  return Number.isFinite(time) ? time : null;
}

/** The coordinate of one cell on its scale; null for a gap. */
function coordinate(cell: Cell | undefined, scale: Scale): string | null {
  if (scale.kind === "category") {
    const category = categoryOf(cell);
    return category === null ? null : String(scale.categories.indexOf(category));
  }
  if (scale.kind === "date") {
    const time = dateOf(cell);
    return time === null ? null : num((time - scale.start) / DAY_MS);
  }
  return typeof cell === "number" && Number.isFinite(cell) ? num(cell) : null;
}

/** The points of the columns on their scales; a row with a gap is skipped, or with `gaps` written as nan so a line breaks there. */
function coordinates(columns: readonly (readonly Cell[])[], scales: readonly Scale[], gaps = false): string {
  const rows = Math.max(0, ...columns.map((c) => c.length));
  const points: string[] = [];
  for (let i = 0; i < rows; i += 1) {
    const parts = columns.map((c, j) => coordinate(c[i], scales[j] ?? NUMBERS));
    if (parts.every((p): p is string => p !== null)) { points.push(`(${parts.join(",")})`); }
    else if (gaps && parts.some((p) => p !== null)) { points.push(`(${parts.map((p) => p ?? "nan").join(",")})`); }
  }
  return `coordinates {${points.join(" ")}}`;
}

/** At most DATE_TICKS ticks over `days` days from `start`, on whole days, each labelled with its ISO date. */
function dateTicks(start: number, days: number): string[] {
  const step = Math.max(1, Math.ceil(days / (DATE_TICKS - 1)));
  const ticks: number[] = [];
  for (let d = 0; d <= days; d += step) { ticks.push(d); }
  const label = (d: number): string => new Date(start + d * DAY_MS).toISOString().slice(0, 10);
  return [`xtick={${ticks.join(",")}}`, `xticklabels={${ticks.map((d) => `{${label(d)}}`).join(",")}}`];
}

function markOptions(mode: string | undefined, fallback: string): string[] {
  const m = mode ?? fallback;
  return m === "markers" ? ["only marks"] : m === "lines+markers" ? ["mark=*"] : ["no markers"];
}

interface DataAxis { options: string[]; plots: Plot[]; is3d: boolean; labels: { x: string | undefined; y: string | undefined } }

/** The name of the column every trace takes for `axis`, escaped, as that axis's label; undefined when the traces differ or it has none. */
function sharedColumnLabel(table: ChartTable, letters: readonly (string | undefined)[]): string | undefined {
  const first = letters[0];
  if (first === undefined || letters.some((l) => l !== first)) { return undefined; }
  const name = table.cols[columnIndex(first)]?.name?.trim();
  return name ? escapeLatexText(name) : undefined;
}

function dataPlots(model: ChartModel, table: ChartTable): DataAxis {
  const traces = model.traces;
  if (traces.length === 0) { unmappable("the figure has no series"); }
  const is3d = traces.every((t) => t.type === "scatter3d");
  const other = traces.find((t) => !is3d && t.type !== "scatter" && t.type !== "bar");
  if (other !== undefined) { unmappable(`a ${other.type} series has no pgfplots form; use Line, Scatter, Area or Bar`); }
  const allBars = traces.every((t) => t.type === "bar");
  const horizontal = allBars && traces.every((t) => t.orientation === "h");
  if (traces.some((t) => t.type === "bar" && (t.orientation === "h") !== horizontal)) { unmappable("bars of one figure have to be all vertical or all horizontal"); }
  // The category axis is x for vertical bars and lines, y for horizontal bars; it holds categories when any trace has text on it,
  // drawn at their indices and labelled with their escaped names, so any name prints as typed.
  const textual = !is3d && traces.some((t) => isText(columnOf(table, t.x)));
  // A text axis of ISO dates is a date axis: days after the first date, spaced by value, with a few date ticks.
  const xCells = traces.flatMap((t) => columnOf(table, t.x)).filter((c) => c !== null && !(typeof c === "string" && c.trim() === ""));
  const dateTimes = textual && !horizontal ? xCells.map(dateOf) : [];
  const dated = dateTimes.length > 0 && dateTimes.every((t): t is number => t !== null);
  const symbolic = textual && !dated;
  const categories: string[] = [];
  if (symbolic) {
    for (const trace of traces) {
      for (const cell of columnOf(table, trace.x)) {
        const c = categoryOf(cell);
        if (c !== null && !categories.includes(c)) { categories.push(c); }
      }
    }
  }
  const start = dated ? Math.min(...(dateTimes as number[])) : 0;
  const xScale: Scale = symbolic ? { kind: "category", categories } : dated ? { kind: "date", start } : NUMBERS;
  let gapped = false;
  const plots = traces.map((trace: ChartTrace, index: number): Plot => {
    const colour = colourOf(trace.color, index);
    const name = trace.showlegend === false ? undefined : traceName(trace, table); // as the preview's legend names it
    const xs = columnOf(table, trace.x);
    const ys = columnOf(table, trace.y);
    if (trace.type === "scatter3d") {
      const zs = columnOf(table, trace.z?.[0]);
      return { line: `\\addplot3${opts([`color=${colour}`, ...markOptions(trace.mode, "markers")])} ${coordinates([xs, ys, zs], [])};`, name };
    }
    if (trace.type === "bar") {
      const own = allBars ? [] : ["ybar"];
      const points = horizontal ? coordinates([ys, xs], [NUMBERS, xScale]) : coordinates([xs, ys], [xScale]);
      return { line: `\\addplot${opts([...own, `fill=${colour}`, `draw=${colour}`])} ${points};`, name };
    }
    // A line breaks at a missing value, as in the editor; markers alone just leave the row out.
    const lines = (trace.mode ?? "lines") !== "markers";
    const points = coordinates([xs, ys], [xScale], lines);
    gapped ||= lines && points.includes("nan");
    if (trace.fill !== undefined && trace.fill !== "none") {
      return { line: `\\addplot${opts([`color=${colour}`, `fill=${colour}`, `fill opacity=${FILL_OPACITY}`, "no markers"])} ${points} \\closedcycle;`, name };
    }
    return { line: `\\addplot${opts([`color=${colour}`, ...markOptions(trace.mode, "lines")])} ${points};`, name };
  });
  const options: string[] = [];
  if (allBars) { options.push(`${horizontal ? "xbar" : "ybar"}${model.layout.barmode === "stack" ? " stacked" : ""}`); }
  if (gapped) { options.push("unbounded coords=jump"); }
  if (dated) {
    const days = Math.max(...(dateTimes as number[]).map((t) => (t - start) / DAY_MS));
    options.push(...dateTicks(start, Math.ceil(days)));
  }
  if (symbolic) {
    const axis = horizontal ? "y" : "x";
    options.push(`${axis}tick={${categories.map((_, i) => i).join(",")}}`, `${axis}ticklabels={${categories.map((c) => `{${escapeLatexText(c)}}`).join(",")}}`);
  }
  const xName = sharedColumnLabel(table, traces.map((t) => t.x));
  const yName = sharedColumnLabel(table, traces.map((t) => t.y));
  return { options, plots, is3d, labels: horizontal ? { x: yName, y: xName } : { x: xName, y: yName } };
}

function axisOptions(letter: "x" | "y" | "z", axis: ChartAxis | undefined, fallbackLabel: string | undefined, rangeAllowed: boolean): string[] {
  const out: string[] = [];
  const label = axis?.title ?? fallbackLabel;
  if (label !== undefined && label !== "") { out.push(`${letter}label={${axis?.title !== undefined ? escapeLatexText(label) : label}}`); }
  if (axis?.type === "log") { out.push(`${letter}mode=log`); }
  const r = axis?.range;
  if (rangeAllowed && r !== undefined && (axis?.type !== "log" || (r[0] > 0 && r[1] > 0))) { out.push(`${letter}min=${num(r[0])}`, `${letter}max=${num(r[1])}`); }
  if (axis?.grid === true) { out.push(`${letter}majorgrids`); }
  return out;
}

/** pgfplots' view={azimuth}{elevation} looking from the camera eye toward the centre (azimuth 0 looks from -y toward +y). */
function viewOf(model: ChartModel): string {
  const camera = model.layout.camera;
  const eye = camera?.eye ?? DEFAULT_EYE;
  const centre = camera?.center ?? { x: 0, y: 0, z: 0 };
  const [dx, dy, dz] = [eye.x - centre.x, eye.y - centre.y, eye.z - centre.z];
  const flat = Math.hypot(dx, dy);
  const az = flat === 0 ? 0 : (Math.atan2(dx, -dy) * 180) / Math.PI;
  const el = flat === 0 && dz === 0 ? 30 : (Math.atan2(dz, flat) * 180) / Math.PI;
  const round = (v: number): string => num(Math.round(v * 1e4) / 1e4);
  return `view={${round(az)}}{${round(el)}}`;
}

/** The table's rows, every n-th of them when it has more than MAX_ROWS, and the note the picture then carries. */
function sampled(table: ChartTable): { table: ChartTable; note: string | null } {
  const rows = Math.max(0, ...table.cols.map((c) => c.values.length));
  if (rows <= MAX_ROWS) { return { table, note: null }; }
  const step = Math.ceil(rows / MAX_ROWS);
  const cols = table.cols.map((c) => ({ ...c, values: c.values.filter((_, i) => i % step === 0) }));
  return { table: { ...table, cols }, note: `% One row in every ${step} of the table's ${rows} rows is plotted, so LaTeX can hold the figure; the chart keeps all of them.` };
}

function picture(model: ChartModel, table: ChartTable | null): string {
  const layout = model.layout;
  let plots: Plot[];
  let extra: string[] = [];
  let note: string | null = null;
  let is3d = model.kind === "fn3d";
  let labels: { x: string | undefined; y: string | undefined } = { x: undefined, y: undefined };
  if (model.kind === "data") {
    if (table === null) { unmappable("the figure has no table"); }
    const rows = sampled(table);
    note = rows.note;
    const data = dataPlots(model, rows.table);
    plots = data.plots;
    extra = data.options;
    is3d = data.is3d;
    labels = data.labels;
  } else {
    const visible = model.fns.map((fn, index) => ({ fn, index })).filter(({ fn }) => fn.hidden !== true);
    if (visible.length === 0) { unmappable("the figure has no visible function"); }
    plots = visible.map(({ fn, index }) => (is3d ? fn3dPlot(fn, index, model) : fn2dPlot(fn, index, model)));
    extra = declaredParams(model);
    if (!is3d) {
      // The editor's view: the axes span it, and a curve leaving it jumps rather than joining across a pole.
      const view = viewsOf(model);
      extra.push("unbounded coords=jump");
      if (layout.xaxis.range === undefined) { extra.push(`xmin=${num(view.x[0])}`, `xmax=${num(view.x[1])}`); }
      if (layout.yaxis.range === undefined) { extra.push(`ymin=${num(view.y[0])}`, `ymax=${num(view.y[1])}`); }
    }
  }
  const isFn = model.kind !== "data";
  const widthPx = layout.width ?? DEFAULT_PX.width;
  const heightPx = layout.height ?? DEFAULT_PX.height;
  const options = [
    "width=\\linewidth",
    `height=${num(heightPx / widthPx)}\\linewidth`,
    ...(model.title !== undefined && model.title !== "" ? [`title={${escapeLatexText(model.title)}}`] : []),
    ...axisOptions("x", layout.xaxis, isFn ? "$x$" : labels.x, true),
    ...axisOptions("y", layout.yaxis, isFn ? "$y$" : labels.y, true),
    ...(is3d ? [...axisOptions("z", layout.zaxis, isFn ? "$z$" : undefined, true), viewOf(model)] : []),
    ...extra,
    "trig format plots=rad",
  ];
  const lines = ["\\begin{tikzpicture}", ...(note === null ? [] : [note]), `\\begin{axis}${opts(options)}`];
  for (const plot of plots) {
    lines.push(plot.line);
    if (layout.legend.show && plot.name !== undefined && plot.name !== "") { lines.push(`\\addlegendentry{${escapeLatexText(plot.name)}}`); }
  }
  lines.push("\\end{axis}", "\\end{tikzpicture}");
  return lines.join("\n");
}

/**
 * The pgfplots text of a chart, between the guard lines and without them: a tikzpicture with one axis and an \addplot per
 * visible function or trace; a table over 2000 rows is plotted every n-th row, said in a comment. Otherwise the reason, in
 * words for the user, that pgfplots cannot draw it: pie, heatmap, contour, surface, mesh3d, histogram and box traces,
 * implicit curves, relations other than '=', a chart with nothing visible, a data chart with no table, or an expression that
 * does not parse.
 */
export function chartPgf(model: ChartModel, table: ChartTable | null): { text: string } | { reason: string } {
  try {
    return { text: picture(model, table) };
  } catch (error) {
    if (error instanceof Unmappable) { return { reason: error.message }; }
    throw error;
  }
}

/** The pgfplots text of a chart (chartPgf), or null when pgfplots cannot draw it and the chart stays image-only. */
export function formatChartPgf(model: ChartModel, table: ChartTable | null): string | null {
  const pgf = chartPgf(model, table);
  return "text" in pgf ? pgf.text : null;
}
