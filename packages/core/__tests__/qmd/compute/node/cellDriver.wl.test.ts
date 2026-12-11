/** Verifies that the Wolfram Language driver sets request params as Global` symbols and turns a Manipulate last value into a frame plus its controls; skipped when locateTool finds no wolframscript. */
import * as path from "node:path";

import type { ICellRunner } from "../../../../src/qmd/compute/cellRunner";
import { createNodeCellRunner, type PythonProvider } from "../../../../src/qmd/compute/node/index";
import { fakeLogger } from "../../../support/fakeLogger";
import { cleanupTempDirs, makeTempDir } from "../../../support/tempDirs";
import { usableWolframscript } from "./wolframProbe";

const NODE_DIR = path.resolve(__dirname, "../../../../src/qmd/compute/node");
const missingPython: PythonProvider = {
  status: async () => ({ state: "missing" }),
  install: async () => ({ state: "missing" }),
};

jest.setTimeout(180_000);

type Params = Record<string, number | string | boolean>;

/** The result fields these tests read; `controls` and `params` exist only after spec 2.1, so they are typed here. */
interface WlResult {
  status: string;
  latex?: string;
  text?: string;
  image?: string;
  error?: string;
  controls?: Array<Record<string, unknown>>;
  outputs?: Array<{ kind: string; name?: string; text?: string; src?: string }>;
  warnings?: string[];
}

let runner: ICellRunner | undefined;

afterEach(cleanupTempDirs);
afterAll(async () => { await runner?.dispose(); });

/** The runner over the real wolframscript, or undefined (with a logged reason) when none is installed or it cannot evaluate. */
async function mathematicaRunner(): Promise<ICellRunner | undefined> {
  const wolframscript = await usableWolframscript("cellDriver.wl");
  if (wolframscript === undefined) { return undefined; }
  // The options are built loosely so this file compiles on the tree before and after spec 2.1 widens them.
  runner ??= createNodeCellRunner({
    python: missingPython,
    drivers: {
      python: path.join(NODE_DIR, "cellDriver.py"),
      mathematica: path.join(NODE_DIR, "cellDriver.wl"),
      r: path.join(NODE_DIR, "cellDriver.R"),
    },
    locate: async (language: string) => (language === "mathematica" ? wolframscript : undefined),
    logger: fakeLogger(),
  } as unknown as Parameters<typeof createNodeCellRunner>[0]);
  return runner;
}

const run = async (active: ICellRunner, noteKey: string, code: string, params?: Params): Promise<WlResult> =>
  (await active.run(
    { code, language: "mathematica", noteKey, ...(params !== undefined ? { params } : {}) } as unknown as Parameters<ICellRunner["run"]>[0],
    { cwd: await makeTempDir("wl-cwd-"), signal: new AbortController().signal, timeoutMs: 150_000 },
  )) as unknown as WlResult;

/** @returns the base64 body of the PNG data URL in the result's `image`, or undefined when the result has no PNG. */
function pngOf(result: WlResult): string | undefined {
  return /data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(result.image ?? "")?.[1];
}

/** Turns any failure into "not implemented: ..." so a red run shows the behaviour is absent; the original message is kept. */
const behaviour = <A extends unknown[]>(body: (...args: A) => Promise<void>) => async (...args: A): Promise<void> => {
  try {
    await body(...args);
  } catch (error) {
    throw new Error(`not implemented: Mathematica params and Manipulate controls (${error instanceof Error ? error.message : String(error)})`);
  }
};

const SIN_PLOT = "Manipulate[Plot[Sin[a x], {x, 0, 6}], {a, 1, 5}]";

describe("2.3 The Mathematica driver sets params as Global` symbols and, for a Manipulate last value, returns the frame at the requested values plus its controls.", () => {
  it("2.3a a slider Manipulate returns a PNG and the slider control", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-m-slider", SIN_PLOT);
    expect(result.status).toBe("ok");
    expect(pngOf(result)).toBeDefined();
    expect(result.controls).toEqual([{ name: "a", kind: "slider", min: 1, max: 5, value: 1 }]);
  }));

  it("2.3a with params a = 3 the PNG differs from the one at the initial value", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const initial = await run(active, "wl-m-differs", SIN_PLOT);
    const requested = await run(active, "wl-m-differs", SIN_PLOT, { a: 3 });
    expect(requested.status).toBe("ok");
    const frame = pngOf(requested);
    expect(frame).toBeDefined();
    expect(frame).not.toBe(pngOf(initial));
  }));

  it("2.3a the same params give the same PNG twice", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const first = await run(active, "wl-m-stable", SIN_PLOT, { a: 3 });
    const second = await run(active, "wl-m-stable", SIN_PLOT, { a: 3 });
    expect(pngOf(first)).toBeDefined();
    expect(pngOf(second)).toBe(pngOf(first));
  }));

  it("A4 params leave the control ranges as the cell declares them", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-m-ranges", SIN_PLOT, { a: 3 });
    expect(result.status).toBe("ok");
    expect(result.controls).toHaveLength(1);
    expect(result.controls?.[0]).toMatchObject({ name: "a", kind: "slider", min: 1, max: 5 });
  }));

  it("A4 a param that names no control is ignored: same PNG and same control as with no params", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const plain = await run(active, "wl-m-unknown", SIN_PLOT);
    const withUnknown = await run(active, "wl-m-unknown", SIN_PLOT, { zzz: 9 });
    expect(withUnknown.status).toBe("ok");
    expect(pngOf(withUnknown)).toBeDefined();
    expect(pngOf(withUnknown)).toBe(pngOf(plain));
    expect(withUnknown.controls).toEqual(plain.controls);
  }));

  it("A4 a step gives the slider a step", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-m-step", "Manipulate[Plot[Sin[a x], {x, 0, 6}], {a, 0, 1, 0.25}]");
    expect(result.status).toBe("ok");
    expect(result.controls).toEqual([{ name: "a", kind: "slider", min: 0, max: 1, step: 0.25, value: 0 }]);
  }));

  it("A4 an initial value in {{a, init}, min, max} is the control value", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-m-init", "Manipulate[Plot[Sin[a x], {x, 0, 6}], {{a, 2}, 1, 5}]");
    expect(result.status).toBe("ok");
    expect(result.controls).toEqual([{ name: "a", kind: "slider", min: 1, max: 5, value: 2 }]);
  }));

  it("A4 a labelled {{a, init, label}, min, max, step} spec is a slider named a", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-m-label", "Manipulate[Plot[Sin[a x], {x, 0, 6}], {{a, 2, \"Frequency\"}, 1, 5, 0.5}]");
    expect(result.status).toBe("ok");
    expect(result.controls).toEqual([{ name: "a", kind: "slider", min: 1, max: 5, step: 0.5, value: 2 }]);
  }));

  it("A4 a list of choices is a select control and params pick the frame", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const code = "Manipulate[Plot[c x, {x, 0, 1}], {c, {1, 2, 3}}]";
    const initial = await run(active, "wl-m-select", code);
    expect(initial.status).toBe("ok");
    expect(initial.controls).toEqual([{ name: "c", kind: "select", choices: [1, 2, 3], value: 1 }]);
    const picked = await run(active, "wl-m-select", code, { c: 3 });
    expect(picked.status).toBe("ok");
    expect(pngOf(picked)).toBeDefined();
    expect(pngOf(picked)).not.toBe(pngOf(initial));
  }));

  it("A4 {t, {True, False}} is a checkbox control and params pick the frame", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const code = "Manipulate[Plot[If[t, x, -x], {x, 0, 1}], {t, {True, False}}]";
    const initial = await run(active, "wl-m-check", code);
    expect(initial.status).toBe("ok");
    expect(initial.controls).toEqual([{ name: "t", kind: "checkbox", value: true }]);
    const off = await run(active, "wl-m-check", code, { t: false });
    expect(off.status).toBe("ok");
    expect(pngOf(off)).toBeDefined();
    expect(pngOf(off)).not.toBe(pngOf(initial));
  }));

  it("A4 two controls are both reported in order", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-m-two", "Manipulate[Plot[a Sin[b x], {x, 0, 6}], {a, 1, 2}, {b, 3, 4}]");
    expect(result.status).toBe("ok");
    expect(result.controls).toEqual([
      { name: "a", kind: "slider", min: 1, max: 2, value: 1 },
      { name: "b", kind: "slider", min: 3, max: 4, value: 3 },
    ]);
  }));

  it("A4 an unsupported control spec makes the cell an error naming the spec", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-m-unsupported", "Manipulate[Plot[a x, {x, 0, 1}], {a, 1}]");
    expect(result.status).toBe("error");
    expect(result.error).toMatch(/\{\s*a,\s*1\s*\}/);
    expect(result.controls).toBeUndefined();
  }));

  it("A4 a valid Manipulate runs fine after one with an unsupported spec in the same session", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    await run(active, "wl-m-after", "Manipulate[Plot[a x, {x, 0, 1}], {a, 1}]");
    const result = await run(active, "wl-m-after", SIN_PLOT);
    expect(result.status).toBe("ok");
    expect(result.controls).toEqual([{ name: "a", kind: "slider", min: 1, max: 5, value: 1 }]);
  }));

  it("A4 a param is a Global` symbol the cell code can use", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-p-number", "beta + 1", { beta: 2 });
    expect(result.status).toBe("ok");
    expect(result.latex).toBe("3");
  }));

  it("A4 a string param is a string and a boolean param is a boolean", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const text = await run(active, "wl-p-kinds", "StringLength[label]", { label: "hello" });
    expect(text.status).toBe("ok");
    expect(text.latex).toBe("5");
    const flag = await run(active, "wl-p-kinds", "If[flag === True, 10, 20]", { flag: true });
    expect(flag.status).toBe("ok");
    expect(flag.latex).toBe("10");
  }));

  it("A4 a param value is data: a string holding code is not evaluated", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-p-data", "{StringQ[payload], injected}", { payload: "injected = 99" });
    expect(result.status).toBe("ok");
    expect(result.latex).toMatch(/True/);
    expect(result.latex).toMatch(/injected/);
    expect(result.latex).not.toMatch(/99/);
  }));

  it("A4 a variable defined by an earlier cell survives a run with params", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    await run(active, "wl-p-keep", "kept = 7");
    const result = await run(active, "wl-p-keep", "kept + beta", { beta: 1 });
    expect(result.status).toBe("ok");
    expect(result.latex).toBe("8");
  }));

  it("A4 a param whose name is not an identifier is rejected without running the cell", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-p-invalid", "ranCell = 1", { "1bad": 1 });
    expect(result.status).toBe("error");
    expect(result.error).toContain("Invalid parameter name 1bad");
    const probe = await run(active, "wl-p-invalid", "If[ValueQ[ranCell], 1, 0]");
    expect(probe.status).toBe("ok");
    expect(probe.latex).toBe("0");
  }));

  it("A4 a param name with a context mark is rejected and the driver keeps working", behaviour(async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-p-context", "1 + 1", { "System`Pi": 3 });
    expect(result.status).toBe("error");
    expect(result.error).toContain("Invalid parameter name System`Pi");
    const next = await run(active, "wl-p-context", "Pi // N");
    expect(next.status).toBe("ok");
    expect(next.latex).toMatch(/^3\.14/);
  }));
});

/** Verifies that the Wolfram Language driver returns messages beside a result as warnings (ok), and an error only when there is no result; skipped when wolframscript is missing or cannot evaluate (1.1c, A1). */
describe("1.1 Mathematica driver warnings", () => {
  const NODE_DIR = path.resolve(__dirname, "../../../../src/qmd/compute/node");
  const missingPython: PythonProvider = {
    status: async () => ({ state: "missing" }),
    install: async () => ({ state: "missing" }),
  };


  interface WlResult { status: string; latex?: string; text?: string; error?: string; warnings?: string[] }

  let runner: ICellRunner | undefined;

  afterEach(cleanupTempDirs);
  afterAll(async () => { await runner?.dispose(); });

  /** The runner over the real wolframscript, or undefined (with a logged reason) when none is installed or it cannot evaluate. */
  async function mathematicaRunner(): Promise<ICellRunner | undefined> {
    const wolframscript = await usableWolframscript("cellDriver.wl warnings");
    if (wolframscript === undefined) { return undefined; }
    runner ??= createNodeCellRunner({
      python: missingPython,
      drivers: {
        python: path.join(NODE_DIR, "cellDriver.py"),
        mathematica: path.join(NODE_DIR, "cellDriver.wl"),
        r: path.join(NODE_DIR, "cellDriver.R"),
      },
      locate: async (language: string) => (language === "mathematica" ? wolframscript : undefined),
      logger: fakeLogger(),
    } as unknown as Parameters<typeof createNodeCellRunner>[0]);
    return runner;
  }

  const run = async (active: ICellRunner, noteKey: string, code: string): Promise<WlResult> =>
    (await active.run(
      { code, language: "mathematica", noteKey } as unknown as Parameters<ICellRunner["run"]>[0],
      { cwd: await makeTempDir("wl-cwd-"), signal: new AbortController().signal, timeoutMs: 150_000 },
    )) as unknown as WlResult;

  /** The value as shown to the user: the latex when present, else the text. */
  const shown = (result: WlResult): string => (result.latex ?? result.text ?? "").trim();

  describe("1.1 the Mathematica driver returns messages beside a result as warnings", () => {
    it("1.1c 1/0; 2 is ok with the value 2", async () => {
      const active = await mathematicaRunner();
      if (!active) { return; }
      const result = await run(active, "wl-w-ok", "1/0; 2");
      expect(result.error).toBeUndefined();
      expect(result.status).toBe("ok");
      expect(shown(result)).toBe("2");
    });

    it("1.1c 1/0; 2 returns a Power::infy warning", async () => {
      const active = await mathematicaRunner();
      if (!active) { return; }
      const result = await run(active, "wl-w-infy", "1/0; 2");
      expect(result.warnings?.some((entry) => entry.includes("Power::infy"))).toBe(true);
    });

    it("1.1c the message is not in the result text", async () => {
      const active = await mathematicaRunner();
      if (!active) { return; }
      const result = await run(active, "wl-w-text", "1/0; 2");
      expect(result.text ?? "").not.toContain("Power::infy");
    });

    it("1.1c Get[\"nofile.m\"] is an error", async () => {
      const active = await mathematicaRunner();
      if (!active) { return; }
      const result = await run(active, "wl-w-get", "Get[\"nofile.m\"]");
      expect(result.status).toBe("error");
    });

    it("1.1c a cell without messages has no warnings", async () => {
      const active = await mathematicaRunner();
      if (!active) { return; }
      const result = await run(active, "wl-w-none", "1 + 1");
      expect(result.status).toBe("ok");
      expect(result.warnings ?? []).toEqual([]);
    });

    it("A1 a Mathematica result plus warnings is ok", async () => {
      const active = await mathematicaRunner();
      if (!active) { return; }
      const result = await run(active, "wl-w-a1", "1/0; 40 + 2");
      expect(result.status).toBe("ok");
      expect(shown(result)).toBe("42");
      expect(result.warnings?.length).toBeGreaterThanOrEqual(1);
    });
  });
});

describe("1.1 the Mathematica driver lists the session's variables", () => {
  it("1.1c lists values with their heads and summaries and hides functions", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    expect((await run(active, "wl-vars", "x = 150; m = {{1, 2}, {3, 4}}; g[y_] := y; Null")).status).toBe("ok");
    const result = await active.variables?.("wl-vars", "mathematica" as Parameters<NonNullable<ICellRunner["variables"]>>[1]);
    if (result?.state !== "ok") { throw new Error(`variables: ${JSON.stringify(result)}`); }
    const byName = new Map(result.variables.map((variable) => [variable.name, variable]));
    expect(byName.get("x")).toEqual({ name: "x", type: "Integer", summary: "150" });
    expect(byName.get("m")).toEqual({ name: "m", type: "List", summary: "{2, 2}" });
    expect(byName.has("g")).toBe(false);
    expect(result.truncated).toBe(false);
  });
});

describe("G21 the Mathematica driver shows forms as text, reports syntax errors by line, draws lists of plots and keeps large values fast", () => {
  type Spec = { traces: Array<{ color?: string; name?: string; x: Array<number | null> }> };
  const specOf = (result: WlResult): Spec => JSON.parse((result as WlResult & { plot?: string }).plot ?? "null") as Spec;

  it("F3 a TeXForm value is its TeX source as text, escaped once", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-g21-tex", "TeXForm[x^2/y]");
    expect(result).toMatchObject({ status: "ok", text: "\\frac{x^2}{y}" });
    expect(result.latex).toBeUndefined();
  });

  it("F6 a syntax error names its line, not the driver's ToExpression", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    expect((await run(active, "wl-g21-syntax", "f[x_ :=")).error).toBe("Syntax error: incomplete expression on line 1");
    expect((await run(active, "wl-g21-syntax", "a = 1\nb = )2")).error).toBe("Syntax error on line 2, column 5");
  });

  it("F7 a list of plots is one PNG of the plots side by side", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-g21-list", "{Plot[x, {x, 0, 1}], Plot[x^2, {x, 0, 1}]}");
    expect(result.status).toBe("ok");
    expect(pngOf(result)).toBeDefined();
  });

  it("a plot's PNG keeps its alpha channel, so its ground is transparent rather than black", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const png = Buffer.from(pngOf(await run(active, "wl-alpha", "Plot[Sin[x], {x, 0, 6}]")) ?? "", "base64");
    // IHDR colour type (byte 25): 6 is RGBA, 2 is RGB without alpha.
    expect(png.readUInt8(25)).toBe(6);
  });

  it("F8 text printed before a plot stays as a stdout part beside the PNG", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-g21-print", "Print[\"side effect\"]; Plot[Tan[x], {x, 0, 3}]");
    expect(pngOf(result)).toBeDefined();
    expect(result.text).toBeUndefined();
    expect(result.outputs).toEqual([{ kind: "stream", name: "stdout", text: expect.stringContaining("side effect") }]);
  });

  it("F9 a curve split at a pole is one trace of one colour, and legend labels name the traces", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const tan = specOf(await run(active, "wl-g21-legend", "Plot[Tan[x], {x, 0, 3}]"));
    expect(tan.traces).toHaveLength(1);
    expect(tan.traces[0]!.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(tan.traces[0]!.x).toContain(null);
    const legended = specOf(await run(active, "wl-g21-legend", "Plot[{Sin[x], Cos[x]}, {x, 0, 6}, PlotLegends -> \"Expressions\"]"));
    expect(legended.traces.map((trace) => trace.name)).toEqual(["Sin[x]", "Cos[x]"]);
    expect(new Set(legended.traces.map((trace) => trace.color)).size).toBe(2);
  });

  it("F13 F14 a large list or matrix is text headed by its size, not TeX", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const list = await run(active, "wl-g21-large", "Range[5000]");
    expect(list.latex).toBeUndefined();
    expect(list.text).toMatch(/^5000-element list\n\{1, 2, 3/);
    const matrix = await run(active, "wl-g21-large", "Table[0.5, {300}, {300}]");
    expect(matrix.text?.split("\n")[0]).toBe("300×300 matrix");
    expect(matrix.text!.length).toBeLessThanOrEqual(20_100);
  });
});

describe("the Mathematica driver sends live parts and refuses a keyboard", () => {
  it("Input[] fails with Input::nostdin instead of waiting for a keyboard", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-live-input", "Input[\"name?\"]");
    expect(JSON.stringify(result)).toContain("Input::nostdin");
  });

  it("Print sends one-line stdout parts that keep their order before the value", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-live-print", "Print[\"one\"]; Print[\"two\"]; 40 + 2");
    expect(result.status).toBe("ok");
    expect(result.latex).toBe("42");
    const printed = (result.outputs ?? []).filter((part) => part.kind === "stream").map((part) => part.text ?? "").join("");
    expect(printed.replace(/\r?\n/g, "|")).toBe("one|two|");
  });

  it("a Dataset of rows is a table part, not text", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-live-dataset", "Dataset[{<|\"a\" -> 1, \"b\" -> 2|>, <|\"a\" -> 3, \"b\" -> 4|>}]");
    expect(result.status).toBe("ok");
    const tables = (result.outputs ?? []).filter((part) => part.kind === "table");
    expect(tables).toHaveLength(1);
    expect(tables[0]?.text).toMatch(/^\|\s*a\s*\|\s*b\s*\|/);
  });

  it("an Association is shown as text", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-live-assoc", "<|\"k\" -> 1|>");
    expect(result.status).toBe("ok");
    expect(result.text).toContain("k");
    expect(result.image).toBeUndefined();
  });

  it("a Row of graphics is an image", async () => {
    const active = await mathematicaRunner();
    if (!active) { return; }
    const result = await run(active, "wl-live-row", "Row[{Plot[x, {x, 0, 1}], Plot[x^2, {x, 0, 1}]}]");
    expect(result.status).toBe("ok");
    expect(pngOf(result)).toBeDefined();
  });
});
