import type { CellLanguage } from "../../../src/qmd/compute/cellLanguage";
import { deriveCodeHash, findOutputs, formatPlotContent, readOutputParts, readOutputPlot } from "../../../src/qmd/item/cellOutput";
import { isOutputParamsStale, readOutputParams } from "../../../src/qmd/item/cellOutput";
import type { CellResult } from "../../../src/qmd/compute/cellRunner";
import { writeCellOutput } from "../../../src/qmd/compute/writeCellOutput";
import { findCellFences, splitLines } from "../../../src/qmd/item/index";
import { parsePlotSpec } from "../../../src/qmd/item/plotSpec";

const META = { ran: "2026-10-22T09:15:03.000Z" };
const CODE_A = 'import sympy as sp\nx = sp.symbols("x")\nsp.integrate(x, x)\n';
const CODE_B = "print(1 + 1)\n";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PLOT = '{"v":1,"dim":2,"axes":{"x":{},"y":{}},"traces":[{"type":"line","x":[0,1],"y":[0,2]}]}';

const okIn = (language: CellLanguage, patch: Record<string, unknown> = {}): CellResult => ({ status: "ok", language, image: PNG, durationMs: 5, ...patch }) as CellResult;
const cellIn = (language: string, label: string, code: string): string => "```{" + language + "}\n#| label: " + label + "\n" + code + "```\n";

const plotOf = async (language: CellLanguage, patch: Record<string, unknown> = {}): Promise<string> => {
  const body = `${cellIn(language, "fig", "plot(x)\n")}\nTail\n`;
  return findOutputs(await writeCellOutput(body, "fig", okIn(language, patch), META))[0]!.content;
};

/** A body whose cell `old` already holds a stored plot output with the given alt. */
const storedIn = (language: string, alt: string): string =>
  `${cellIn(language, "old", "plot(x)\n")}\n::: {.labshelf-output cell="old" source="abc" engine="${language}" ran="2026-10-01T00:00:00.000Z"}\n![${alt}](${PNG})\n:::\n\nTail\n`;

const cell = (code: string, options: string[] = []): string => "```{python}\n" + options.map((o) => `#| ${o}\n`).join("") + code + "```\n";
const ok = (latex: string): CellResult => ({ status: "ok", language: "python", latex, durationMs: 12 });

const LABELED = `Intro text\n\n${cell(CODE_A, ["label: bound"])}\nTail text\n`;

describe("writeCellOutput", () => {
  it("12.1a inserts the output block right after its cell with the hash, engine and ran", async () => {
    const written = await writeCellOutput(LABELED, "bound", ok("\\frac{x^2}{2}"), META);
    const outputs = findOutputs(written);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]).toMatchObject({ cell: "bound", source: await deriveCodeHash(CODE_A), engine: "python", ...META });
    const cellEnd = written.indexOf("```\n", written.indexOf("```{python}") + 3) + 4;
    expect(written.slice(cellEnd, outputs[0]!.start)).toMatch(/^\n?$/);
    expect(written.slice(outputs[0]!.end)).toContain("Tail text");
  });

  it("12.1a writes latex as a $$ block", async () => {
    const written = await writeCellOutput(LABELED, "bound", ok("\\frac{x^2}{2}"), META);
    expect(findOutputs(written)[0]!.content).toBe("$$ \\frac{x^2}{2} $$\n");
  });

  it("12.1a writes text without latex in a plain fenced code block", async () => {
    const written = await writeCellOutput(LABELED, "bound", { status: "ok", language: "python", text: "2", durationMs: 3 }, META);
    expect(findOutputs(written)[0]!.content).toBe("```\n2\n```\n");
  });

  it("12.1a puts the block after the cell it belongs to, not after another cell", async () => {
    const body = `${cell(CODE_A, ["label: first"])}\n${cell(CODE_B, ["label: second"])}\nEnd\n`;
    const written = await writeCellOutput(body, "first", ok("a"), META);
    const [output] = findOutputs(written);
    expect(output!.start).toBeLessThan(written.indexOf("label: second"));
    expect(output!.start).toBeGreaterThan(written.indexOf("label: first"));
  });

  it("12.1b replaces the existing block on a rerun instead of adding a second", async () => {
    const first = await writeCellOutput(LABELED, "bound", ok("one"), META);
    const second = await writeCellOutput(first, "bound", ok("two"), { ran: "2026-10-23T10:00:00.000Z" });
    const outputs = findOutputs(second);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]).toMatchObject({ cell: "bound", ran: "2026-10-23T10:00:00.000Z" });
    expect(outputs[0]!.content).toContain("two");
    expect(second).not.toContain("one");
  });

  it("12.1b a rerun after the code changed carries the new source hash", async () => {
    const first = await writeCellOutput(LABELED, "bound", ok("one"), META);
    const edited = first.replace("sp.integrate(x, x)", "sp.diff(x, x)");
    const second = await writeCellOutput(edited, "bound", ok("two"), META);
    const code = CODE_A.replace("sp.integrate(x, x)", "sp.diff(x, x)");
    expect(findOutputs(second)).toHaveLength(1);
    expect(findOutputs(second)[0]!.source).toBe(await deriveCodeHash(code));
  });

  it("12.1b a rerun leaves the block of another cell alone", async () => {
    const body = `${cell(CODE_A, ["label: first"])}\n${cell(CODE_B, ["label: second"])}\n`;
    const both = await writeCellOutput(await writeCellOutput(body, "first", ok("A1"), META), "second", ok("B1"), META);
    const rerun = await writeCellOutput(both, "first", ok("A2"), META);
    const outputs = findOutputs(rerun);
    expect(outputs.map((o) => o.cell).sort()).toEqual(["first", "second"]);
    expect(outputs.find((o) => o.cell === "second")!.content).toContain("B1");
    expect(outputs.find((o) => o.cell === "first")!.content).toContain("A2");
  });

  it("12.1c writes the error text in the block with status=error", async () => {
    const written = await writeCellOutput(LABELED, "bound", { status: "error", language: "python", error: "NameError: name 'q' is not defined", durationMs: 5 }, META);
    const outputs = findOutputs(written);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]!.content).toContain("NameError: name 'q' is not defined");
    const opener = written.split("\n").find((line) => line.startsWith("::: {.labshelf-output"))!;
    expect(opener).toMatch(/\bstatus="?error"?/);
    expect(opener).toContain("cell=\"bound\"");
  });

  it("12.1c a timeout result is not an ok block with latex", async () => {
    const written = await writeCellOutput(LABELED, "bound", { status: "ok", language: "python", latex: "1", durationMs: 1 }, META);
    expect(written.split("\n").find((line) => line.startsWith("::: {.labshelf-output"))!).not.toMatch(/status=/);
  });

  it("12.1c an error result replaces an earlier ok block", async () => {
    const first = await writeCellOutput(LABELED, "bound", ok("fine"), META);
    const second = await writeCellOutput(first, "bound", { status: "error", language: "python", error: "boom", durationMs: 1 }, META);
    expect(findOutputs(second)).toHaveLength(1);
    expect(second).toContain("boom");
    expect(second).not.toContain("fine");
  });

  it("12.1d writes #| label: cell-<n> into a cell without a label and references it in the output", async () => {
    const body = `${cell(CODE_A, ["label: first"])}\n${cell(CODE_B, ["echo: false"])}\nEnd\n`;
    const written = await writeCellOutput(body, "cell-2", ok("2"), META);
    expect(written.split("\n")).toContain("#| label: cell-2");
    expect(written).toContain("#| echo: false");
    expect(written.indexOf("#| label: cell-2")).toBeGreaterThan(written.indexOf("label: first"));
    const [output] = findOutputs(written);
    expect(output).toMatchObject({ cell: "cell-2", source: await deriveCodeHash(CODE_B) });
    expect(written.indexOf("#| label: cell-2")).toBeLessThan(output!.start);
  });

  it("12.1d numbers the first cell of the item cell-1", async () => {
    const written = await writeCellOutput(`${cell(CODE_B)}\nEnd\n`, "cell-1", ok("2"), META);
    expect(written.split("\n")).toContain("#| label: cell-1");
    expect(findOutputs(written)[0]!.cell).toBe("cell-1");
  });

  it("12.1d a rerun finds the cell by the written label and replaces its block", async () => {
    const first = await writeCellOutput(`${cell(CODE_B)}\nEnd\n`, "cell-1", ok("one"), META);
    const second = await writeCellOutput(first, "cell-1", ok("two"), META);
    expect(findOutputs(second)).toHaveLength(1);
    expect(second.match(/#\| label: cell-1/g)).toHaveLength(1);
    expect(second).toContain("two");
  });

  it("12.1d does not change the source hash of the cell when the label is added", async () => {
    const written = await writeCellOutput(`${cell(CODE_B)}`, "cell-1", ok("2"), META);
    expect(findOutputs(written)[0]!.source).toBe(await deriveCodeHash(CODE_B));
  });

  it("12.1e keeps the text before and after the cell byte-identical", async () => {
    const written = await writeCellOutput(LABELED, "bound", ok("y"), META);
    expect(written.startsWith(`Intro text\n\n${cell(CODE_A, ["label: bound"])}`)).toBe(true);
    expect(written.endsWith("\nTail text\n")).toBe(true);
  });

  it("12.1e keeps every other line unchanged when the cell already has a label", async () => {
    const written = await writeCellOutput(LABELED, "bound", ok("y"), META);
    const { start, end } = findOutputs(written)[0]!;
    const without = written.slice(0, start) + written.slice(end);
    expect(without.replace(/\n{2,}/g, "\n")).toBe(LABELED.replace(/\n{2,}/g, "\n"));
  });

  it("12.1e returns the body unchanged for a cancelled result", async () => {
    expect(await writeCellOutput(LABELED, "bound", { status: "cancelled", language: "python", durationMs: 1 }, META)).toBe(LABELED);
  });

  it("12.1e returns the body unchanged for a cancelled result with empty text and no outputs", async () => {
    expect(await writeCellOutput(LABELED, "bound", { status: "cancelled", language: "python", text: "", outputs: [], durationMs: 1 }, META)).toBe(LABELED);
  });

  it("12.1e returns the body unchanged for a missing-python result", async () => {
    expect(await writeCellOutput(LABELED, "bound", { status: "missing", language: "python", durationMs: 0 }, META)).toBe(LABELED);
  });

  it("12.1e a cancelled result leaves an unlabeled cell without a label", async () => {
    const body = `${cell(CODE_B)}\n`;
    expect(await writeCellOutput(body, "cell-1", { status: "cancelled", language: "python", durationMs: 1 }, META)).toBe(body);
  });

  it("12.1e a cancelled rerun keeps the old block", async () => {
    const first = await writeCellOutput(LABELED, "bound", ok("keep"), META);
    expect(await writeCellOutput(first, "bound", { status: "cancelled", language: "python", durationMs: 1 }, META)).toBe(first);
  });

  it("12.1e rejects content that closes the block early and does not return a body", async () => {
    await expect(writeCellOutput(LABELED, "bound", ok("x $$\n:::\nescaped"), META)).rejects.toThrow();
  });
});


it("stores a PNG returned by Python as a rendered plot rather than a base64 text block", async () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const written = await writeCellOutput(LABELED, "bound", { status: "ok", language: "python", image: png, durationMs: 10 }, META);
  expect(findOutputs(written)[0]!.content).toBe(`![Python plot](${png})\n`);
});

it("stores a text value that starts with a PNG data URL as text, never as an image", async () => {
  const text = "data:image/png;base64,iVBORw0KGgo=";
  const written = await writeCellOutput(LABELED, "bound", { status: "ok", language: "python", text, durationMs: 10 }, META);
  expect(findOutputs(written)[0]!.content).toBe("```\n" + text + "\n```\n");
});


it("leaves non-PNG data URLs as text rather than rendering active image formats", async () => {
  const text = "data:image/svg+xml;base64,PHN2Zy8+";
  const written = await writeCellOutput(LABELED, "bound", { status: "ok", language: "python", text, durationMs: 10 }, META);
  expect(findOutputs(written)[0]!.content).toContain("```\n" + text);
});

describe("writeCellOutput params", () => {
  const VALUES = { beta: 0.9, label: 'a "b";c', on: true };
  const opener = (written: string): string => written.split("\n").find((line) => line.startsWith("::: {.labshelf-output"))!;

  it("1.3a writes a params attribute that findOutputs and readOutputParams read back equal", async () => {
    const written = await writeCellOutput(LABELED, "bound", ok("y"), { ...META, params: VALUES });
    const [output] = findOutputs(written);
    expect(opener(written)).toContain("params=");
    expect(output!.params).toBeDefined();
    expect(readOutputParams(output!.params!)).toEqual(VALUES);
  });

  it("1.3b writes no params attribute without params", async () => {
    const written = await writeCellOutput(LABELED, "bound", ok("y"), META);
    expect(findOutputs(written)[0]!.params).toBeUndefined();
    expect(opener(written)).not.toContain("params");
  });

  it("1.3b writes no params attribute for an empty params object", async () => {
    const written = await writeCellOutput(LABELED, "bound", ok("y"), { ...META, params: {} });
    expect(opener(written)).not.toContain("params");
  });

  describe("isOutputParamsStale", () => {
    const OPTIONS = "#| label: bound\n#| param: beta = slider(0, 1, 0.9)\n#| param: on = checkbox(true)\n";
    const stored = async (params: Record<string, number | string | boolean>): Promise<string | undefined> =>
      findOutputs(await writeCellOutput(LABELED, "bound", ok("y"), { ...META, params }))[0]!.params;

    it("1.3c is false for matching values", async () => {
      expect(isOutputParamsStale(await stored({ beta: 0.9, on: true }), OPTIONS)).toBe(false);
    });

    it("1.3c is true when a param line's value differs", async () => {
      expect(isOutputParamsStale(await stored({ beta: 0.5, on: true }), OPTIONS)).toBe(true);
      expect(isOutputParamsStale(await stored({ beta: 0.9, on: false }), OPTIONS)).toBe(true);
    });

    it("1.3c is true when the cell has params and the output has none", () => {
      expect(isOutputParamsStale(undefined, OPTIONS)).toBe(true);
    });

    it("1.3c is false when neither has params", () => {
      expect(isOutputParamsStale(undefined, "#| label: bound\n")).toBe(false);
    });
  });
});

describe("writeCellOutput plot alt", () => {
  it("A6 writes an R plot output with the alt R plot", async () => {
    expect(await plotOf("r")).toBe(`![R plot](${PNG})\n`);
  });

  it("A6 writes a Mathematica plot output with the alt Mathematica plot", async () => {
    expect(await plotOf("mathematica")).toBe(`![Mathematica plot](${PNG})\n`);
  });

  it("A6 names Python, R and Mathematica plots Python plot, R plot and Mathematica plot", async () => {
    expect(await plotOf("python")).toBe(`![Python plot](${PNG})\n`);
    expect(await plotOf("r")).toBe(`![R plot](${PNG})\n`);
    expect(await plotOf("mathematica")).toBe(`![Mathematica plot](${PNG})\n`);
  });

  it("A6 puts the language name in the alt of a plot with a spec too", async () => {
    const content = await plotOf("r", { plot: PLOT });
    expect(readOutputPlot(content)?.image).toEqual({ alt: "R plot", src: PNG });
  });

  it("A6 gives a rerun of an R cell whose old output says Python plot the alt R plot", async () => {
    const written = await writeCellOutput(storedIn("r", "Python plot"), "old", okIn("r"), META);
    expect(findOutputs(written)).toHaveLength(1);
    expect(findOutputs(written)[0]!.content).toBe(`![R plot](${PNG})\n`);
  });

  it("A6 leaves another cell's stored output byte for byte when it writes an R plot, whatever alt it has", async () => {
    for (const alt of ["Python plot", "R plot", "Custom caption"]) {
      const before = storedIn("r", alt);
      const [old] = findOutputs(before);
      const body = `${before}\n${cellIn("r", "new", "plot(y)\n")}`;
      const written = await writeCellOutput(body, "new", okIn("r"), META);
      const kept = findOutputs(written).find((output) => output.cell === "old")!;
      expect(written.slice(kept.start, kept.end)).toBe(before.slice(old!.start, old!.end));
      expect(findOutputs(written).find((output) => output.cell === "new")!.content).toBe(`![R plot](${PNG})\n`);
    }
  });

  it("A6 leaves an existing Python plot alt under an R cell unchanged when the run was cancelled", async () => {
    const before = storedIn("r", "Python plot");
    expect(await writeCellOutput(before, "old", { status: "cancelled", language: "r", durationMs: 1 }, META)).toBe(before);
    const sibling = `${before}\n${cellIn("mathematica", "new", "Plot[x, {x, 0, 1}]\n")}`;
    const written = await writeCellOutput(sibling, "new", okIn("mathematica"), META);
    expect(written.startsWith(before)).toBe(true);
    expect(findOutputs(written).find((output) => output.cell === "new")!.content).toBe(`![Mathematica plot](${PNG})\n`);
  });

  it("A6 reads a stored image alt as written and formats the same content back", async () => {
    const spec = parsePlotSpec(PLOT)!;
    for (const alt of ["Python plot", "R plot", "Mathematica plot", "Custom caption"]) {
      const content = formatPlotContent({ alt, src: PNG }, spec);
      const read = readOutputPlot(content)!;
      expect(read.image).toEqual({ alt, src: PNG });
      expect(formatPlotContent(read.image, read.spec)).toBe(content);
    }
    expect(await plotOf("r")).toContain("![R plot]");
  });
});

// A ```{=format} raw block is never a code cell: no run, no label, no output; a rerun replaces the cell's own output.
const RAW_META = { ran: "2026-01-01T00:00:00.000Z" };
const rawError: CellResult = { status: "error", language: "python", error: "boom", durationMs: 1 };
const rawOk: CellResult = { status: "ok", language: "python", text: "2", durationMs: 1 };

const LATEX = "```{=latex}\n\\begin{tabular}{ll}\na & b \\\\\n\\end{tabular}\n```\n";
const FIGURE = "::: {.labshelf-figure source=abc}\n```{=latex}\n\\fi\n```\n\n```{python}\nx = 1\n```\n:::\n";
const PY = "```{python}\n1 + 1\n```\n";

describe("raw fences are not cells", () => {
  it("skips raw-format fences and fences inside divs when numbering cells", () => {
    const cells = findCellFences(splitLines(`${LATEX}\n${FIGURE}\n${PY}`));
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({ position: 1, label: undefined });
  });

  it("addresses cell-1 to the first real cell and leaves the raw block untouched", async () => {
    const body = `${LATEX}\n${FIGURE}\n${PY}`;
    const written = await writeCellOutput(body, "cell-1", rawOk, RAW_META);
    expect(written.startsWith(`${LATEX}\n${FIGURE}\n\`\`\`{python}\n#| label: cell-1\n1 + 1\n\`\`\`\n`)).toBe(true);
    expect(findOutputs(written)).toHaveLength(1);
  });

  it("writes nothing for a label that only a raw block would have had", async () => {
    const body = `${LATEX}\n${FIGURE}`;
    expect(await writeCellOutput(body, "cell-1", rawError, RAW_META)).toBe(body);
    expect(await writeCellOutput(body, "cell-2", rawError, RAW_META)).toBe(body);
  });

});

describe("a rerun replaces the cell's output", () => {
  it("replaces the block under the cell instead of adding one beside it", async () => {
    const once = await writeCellOutput(PY, "cell-1", rawError, RAW_META);
    const twice = await writeCellOutput(once, "cell-1", rawOk, { ran: "2026-01-02T00:00:00.000Z" });
    expect(findOutputs(twice)).toHaveLength(1);
    expect(twice).toContain("2026-01-02");
    expect(twice.match(/#\| label: cell-1/g)).toHaveLength(1);
  });
});

describe("G21 a result with several parts", () => {
  const content = async (result: CellResult): Promise<string> => findOutputs(await writeCellOutput(cellIn("python", "fig", CODE_B), "fig", result, META))[0]!.content;

  it("P1 writes the printed text in a fence and then the figure as an image, never the data URL as text", async () => {
    const stored = await content(okIn("python", { outputs: [{ kind: "stream", name: "stdout", text: "printed next to a figure\n" }] }));
    expect(stored).toBe("```\nprinted next to a figure\n```\n\n![Python plot](" + PNG + ")\n");
  });

  it("P3 writes every figure in order, the first with its plot fence", async () => {
    const stored = await content(okIn("python", { outputs: [{ kind: "image", src: PNG, plot: PLOT }] }));
    expect(stored.match(/!\[Python plot\]/g)).toHaveLength(2);
    expect(stored).toContain("```{=labshelf-plot}\n");
    expect(readOutputPlot(stored)).toBeNull();
  });

  it("P8 writes stderr in a {.stderr} fence after stdout", async () => {
    const stored = await content(okIn("python", { image: undefined, text: "42", outputs: [{ kind: "stream", name: "stdout", text: "to stdout\n" }, { kind: "stream", name: "stderr", text: "to STDERR\n" }] }));
    expect(stored).toBe("```\nto stdout\n```\n\n```{.stderr}\nto STDERR\n```\n\n```\n42\n```\n");
  });

  it("P5 a failed run keeps what the cell printed before the error", async () => {
    const stored = await content({ status: "error", language: "python", text: "before", error: "ZeroDivisionError: division by zero", durationMs: 1 } as CellResult);
    expect(stored).toBe("```\nbefore\n```\n\n```\nZeroDivisionError: division by zero\n```\n");
  });

  it("printed backticks get a longer fence so they never close it", async () => {
    const stored = await content(okIn("python", { image: undefined, text: "a\n```\nb" }));
    expect(stored).toBe("````\na\n```\nb\n````\n");
  });
});

describe("a stopped run that printed something", () => {
  const stored = async (result: CellResult): Promise<ReturnType<typeof findOutputs>[number]> => findOutputs(await writeCellOutput(cellIn("python", "fig", CODE_B), "fig", result, META))[0]!;

  it("writes what it printed and a last line 'stopped after N s'", async () => {
    const output = await stored({ status: "cancelled", language: "python", text: "step 1\nstep 2", durationMs: 4_200 });
    expect(output.content).toBe("```\nstep 1\nstep 2\n```\n\n```\nstopped after 4 s\n```\n");
  });

  it("marks the output as an error", async () => {
    const written = await writeCellOutput(cellIn("python", "fig", CODE_B), "fig", { status: "cancelled", language: "python", text: "x", durationMs: 1_000 }, META);
    expect(written).toContain('status="error"');
  });

  it("keeps the printed parts, stderr and a figure included, before the last line", async () => {
    const output = await stored({ status: "cancelled", language: "python", outputs: [{ kind: "stream", name: "stderr", text: "warn\n" }, { kind: "image", src: PNG }], durationMs: 2_000 });
    expect(output.content).toBe("```{.stderr}\nwarn\n```\n\n![Python plot](" + PNG + ")\n\n```\nstopped after 2 s\n```\n");
  });

  it("replaces the old block of a rerun", async () => {
    const first = await writeCellOutput(LABELED, "bound", ok("keep"), META);
    const second = await writeCellOutput(first, "bound", { status: "cancelled", language: "python", text: "partial", durationMs: 1_000 }, META);
    expect(findOutputs(second)).toHaveLength(1);
    expect(findOutputs(second)[0]!.content).toBe("```\npartial\n```\n\n```\nstopped after 1 s\n```\n");
  });
});

describe("tables and math parts", () => {
  const content = async (result: CellResult): Promise<string> => findOutputs(await writeCellOutput(cellIn("python", "fig", CODE_B), "fig", result, META))[0]!.content;
  const TABLE = "| a | b |\n| --- | --- |\n| 1 | 2 |";

  it("writes a table part as an unfenced pipe table between the printed text and the value", async () => {
    const stored = await content({ status: "ok", language: "python", text: "7", outputs: [{ kind: "stream", name: "stdout", text: "rows\n" }, { kind: "table", text: TABLE }], durationMs: 1 });
    expect(stored).toBe("```\nrows\n```\n\n" + TABLE + "\n\n```\n7\n```\n");
  });

  it("writes a math part as display math", async () => {
    const stored = await content({ status: "ok", language: "python", outputs: [{ kind: "math", tex: "x^{2}" }], durationMs: 1 });
    expect(stored).toBe("$$ x^{2} $$\n");
  });

  it("reads back what it wrote as a table part and a math part", async () => {
    const stored = await content({ status: "ok", language: "python", outputs: [{ kind: "table", text: TABLE }, { kind: "math", tex: "x^{2}" }], durationMs: 1 });
    expect(readOutputParts(stored)).toEqual([{ kind: "table", rows: [["a", "b"], ["1", "2"]] }, { kind: "math", tex: "x^{2}" }]);
  });
});
