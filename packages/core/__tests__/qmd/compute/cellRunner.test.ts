import { parseItemFile, serializeItemFile } from "../../../src/qmd/item/itemFile";
import { findOutputs } from "../../../src/qmd/item/cellOutput";
import { toCellLanguage, type CellLanguage } from "../../../src/qmd/compute/cellLanguage";
import { cellTimeoutMs, createCellRuns, toCellRunState, type CellResult, type CellRunState, type CellRunTarget, type CellRuns } from "../../../src/qmd/compute/cellRunner";
import { writeCellOutput } from "../../../src/qmd/compute/writeCellOutput";

// The meta engine is deliberately not a cell language: the written engine must come from the result's language.
const META = { engine: "stale-engine", ran: "2026-10-22T09:15:03.000Z" };
const CODE = "1 + 1\n";
const cell = (language: string, label = "c"): string => "```{" + language + "}\n#| label: " + label + "\n" + CODE + "```\n";

// Results and requests are built through casts so the file compiles against the types before and after the change.
const result = (language: CellLanguage, patch: Record<string, unknown> = {}): CellResult => ({ status: "ok", language, text: "2", durationMs: 4, ...patch }) as unknown as CellResult;
type RunRequest = Parameters<CellRuns["run"]>[1];
const request = (language: CellLanguage, label = "c"): RunRequest => ({ requestId: "r1", label, code: CODE, language, noteKey: "note-1" }) as unknown as RunRequest;

function target(initial: string): { host: CellRunTarget; body: () => string; states: string[]; writes: number } {
  const state = { body: initial, states: [] as string[], writes: 0 };
  const host: CellRunTarget = {
    read: async () => state.body,
    write: async (next) => { state.body = next; state.writes++; },
    push: () => undefined,
    post: (value: CellRunState) => { state.states.push(value); },
    fail: () => undefined,
  };
  return { host, body: () => state.body, states: state.states, get writes() { return state.writes; } };
}

describe("writeCellOutput engine", () => {
  it("1.2a writes engine mathematica for a mathematica cell", async () => {
    const language = toCellLanguage("mathematica")!;
    const written = await writeCellOutput(`Intro\n\n${cell("mathematica")}\nTail\n`, "c", result(language), META);
    expect(findOutputs(written)[0]!.engine).toBe("mathematica");
  });

  it("A1 writes engine python for a python cell", async () => {
    const language = toCellLanguage("python")!;
    const written = await writeCellOutput(`${cell("python")}\nTail\n`, "c", result(language), META);
    expect(findOutputs(written)[0]!.engine).toBe("python");
  });

  it("A1 writes engine r for an r cell", async () => {
    const language = toCellLanguage("r")!;
    const written = await writeCellOutput(`${cell("r")}\nTail\n`, "c", result(language), META);
    expect(findOutputs(written)[0]!.engine).toBe("r");
  });

  it("A1 writes the language as engine for an error result", async () => {
    const language = toCellLanguage("mathematica")!;
    const written = await writeCellOutput(`${cell("mathematica")}\n`, "c", result(language, { status: "error", error: "boom" }), META);
    expect(findOutputs(written)[0]!.engine).toBe("mathematica");
  });

  it("1.2b leaves the note body unchanged for a missing result", async () => {
    const language = toCellLanguage("mathematica")!;
    const body = `Intro\n\n${cell("mathematica")}\nTail\n`;
    expect(await writeCellOutput(body, "c", result(language, { status: "missing" }), META)).toBe(body);
  });

  it("1.2b leaves the body unchanged for a missing result of each language", async () => {
    for (const name of ["python", "mathematica", "r"]) {
      const language = toCellLanguage(name)!;
      const body = `${cell(name)}\nTail\n`;
      expect(await writeCellOutput(body, "c", result(language, { status: "missing" }), META)).toBe(body);
    }
  });

  it("1.2b keeps an existing output block when the result is missing", async () => {
    const language = toCellLanguage("r")!;
    const first = await writeCellOutput(`${cell("r")}\nTail\n`, "c", result(language), META);
    expect(await writeCellOutput(first, "c", result(language, { status: "missing" }), META)).toBe(first);
  });

  it("A1 keeps the fence language of the cell after writing an output into a mixed note", async () => {
    const language = toCellLanguage("mathematica")!;
    const body = `${cell("python", "p")}\n${cell("mathematica", "m")}\n${cell("r", "r1")}`;
    const written = await writeCellOutput(body, "m", result(language), META);
    expect(written).toContain("```{python}");
    expect(written).toContain("```{mathematica}");
    expect(written).toContain("```{r}");
    expect(findOutputs(written).map((output) => [output.cell, output.engine])).toEqual([["m", "mathematica"]]);
  });
});

describe("CellRuns.run engine", () => {
  it("A1 writes the request language as the engine of the stored output", async () => {
    const language = toCellLanguage("mathematica")!;
    const host = target(`Intro\n\n${cell("mathematica")}\nTail\n`);
    await createCellRuns().run(async () => result(language), request(language), host.host);
    expect(findOutputs(host.body())[0]!.engine).toBe("mathematica");
    expect(host.states).toEqual(["running", "done"]);
  });

  it("A1 writes engine r when an r request runs", async () => {
    const language = toCellLanguage("r")!;
    const host = target(`${cell("r")}\nTail\n`);
    await createCellRuns().run(async () => result(language), request(language), host.host);
    expect(findOutputs(host.body())[0]!.engine).toBe("r");
  });

  it("1.2b a missing result leaves the note body unchanged, writes nothing and posts missing", async () => {
    const language = toCellLanguage("mathematica")!;
    const body = `${cell("mathematica")}\nTail\n`;
    const host = target(body);
    await createCellRuns().run(async () => result(language, { status: "missing" }), request(language), host.host);
    expect(host.body()).toBe(body);
    expect(host.writes).toBe(0);
    expect(host.states).toEqual(["running", "missing"]);
  });
});

describe("cell status missing", () => {
  it("1.2d maps a missing result to the missing run state, and CellResult carries language and restarted", () => {
    const language = toCellLanguage("mathematica")!;
    // Compiles before and after the change; the shape below is the final CellResult.
    const shaped = result(language, { status: "missing", restarted: true });
    expect(shaped).toMatchObject({ status: "missing", language: "mathematica", restarted: true });
    expect(toCellRunState(shaped.status)).toBe("missing");
  });
});

describe("note body round trip", () => {
  it("A1 round-trips an item file with python, mathematica and r fences byte for byte", () => {
    const languages = ["python", "mathematica", "r"].map((name) => toCellLanguage(name));
    expect(languages).toEqual(["python", "mathematica", "r"]);
    const body = cell("python", "p") + "\n" + cell("mathematica", "m") + "\n" + cell("r", "r1");
    const text = `# Note\n\n::: {#a1 .labshelf-item}\n${body}:::\n\nTail\n`;
    const parsed = parseItemFile(text);
    expect(parsed.segments.some((segment) => segment.kind === "item")).toBe(true);
    expect(serializeItemFile(parsed)).toBe(text);
  });

  it("A1 round-trips CRLF fences of the three languages byte for byte", () => {
    expect(toCellLanguage("wolfram")).toBe("mathematica");
    const body = ["python", "mathematica", "r"].map((name, index) => cell(name, `c${index}`)).join("\n").replace(/\n/g, "\r\n");
    const text = `::: {#a2 .labshelf-item}\r\n${body}:::\r\n`;
    expect(serializeItemFile(parseItemFile(text))).toBe(text);
  });
});

// Tests that createCellRuns posts the run info (duration, warnings) with the end state of a run whose port returned a result, and never otherwise.
describe("1.2 cell runs post the run info", () => {
  const CODE = "1 + 1\n";
  const NOTE = "```{python}\n#| label: c\n" + CODE + "```\n";
  const python = toCellLanguage("python")!;

  // Results and requests are built through casts so the file compiles before and after the change.
  const result = (patch: Record<string, unknown> = {}): CellResult => ({ status: "ok", language: python, text: "2", durationMs: 4, ...patch }) as unknown as CellResult;
  type RunRequest = Parameters<CellRuns["run"]>[1];
  const request = (patch: Record<string, unknown> = {}): RunRequest => ({ requestId: "r1", label: "c", code: CODE, language: python, noteKey: "note-1", ...patch }) as unknown as RunRequest;

  /** A target that records every post with exactly the arguments it was called with. */
  function target() {
    const posts: unknown[][] = [];
    const failures: unknown[] = [];
    const previews: CellResult[] = [];
    const host = {
      read: async () => NOTE,
      write: async () => undefined,
      push: () => undefined,
      post: (...args: unknown[]) => { posts.push(args); },
      fail: (error: unknown) => { failures.push(error); },
      preview: (value: CellResult) => { previews.push(value); },
    } as unknown as CellRunTarget;
    return { host, posts, failures, previews };
  }

  describe("createCellRuns run info", () => {
    it("1.2b posts done with the duration and the warnings of a result that has warnings", async () => {
      const t = target();
      await createCellRuns().run(async () => result({ durationMs: 12, warnings: ["Power::infy", "second"] }), request(), t.host);
      expect(t.posts).toEqual([["running"], ["done", { durationMs: 12, warnings: ["Power::infy", "second"] }]]);
    });

    it("G22 posts restarted with the run info when the run had to start a fresh session", async () => {
      const t = target();
      await createCellRuns().run(async () => result({ durationMs: 5, restarted: true }), request(), t.host);
      expect(t.posts.at(-1)).toEqual(["done", { durationMs: 5, restarted: true }]);
    });

    it("1.2b posts running without any info", async () => {
      const t = target();
      await createCellRuns().run(async () => result(), request(), t.host);
      expect(t.posts[0]).toEqual(["running"]);
    });

    it("1.2b posts done with just the duration for a result without warnings", async () => {
      const t = target();
      await createCellRuns().run(async () => result({ durationMs: 7 }), request(), t.host);
      expect(t.posts.at(-1)![0]).toBe("done");
      expect(t.posts.at(-1)![1]).toEqual({ durationMs: 7 });
    });

    it("1.2b posts error with the duration for an error result", async () => {
      const t = target();
      await createCellRuns().run(async () => result({ status: "error", error: "boom", text: undefined, durationMs: 3 }), request(), t.host);
      expect(t.posts.at(-1)![0]).toBe("error");
      expect(t.posts.at(-1)![1]).toEqual({ durationMs: 3 });
    });

    it("1.2b posts error with the duration for a timeout result", async () => {
      const t = target();
      await createCellRuns().run(async () => result({ status: "timeout", text: undefined, durationMs: 60000 }), request(), t.host);
      expect(t.posts.at(-1)![0]).toBe("error");
      expect(t.posts.at(-1)![1]).toEqual({ durationMs: 60000 });
    });

    it("1.2b posts cancelled without info for a cancelled result", async () => {
      const t = target();
      await createCellRuns().run(async () => result({ status: "cancelled", durationMs: 2 }), request(), t.host);
      expect(t.posts).toEqual([["running"], ["cancelled"]]);
    });

    it("1.2b posts cancelled without info when the run was aborted although the port returned ok", async () => {
      const t = target();
      const runs = createCellRuns();
      const running = runs.run(async () => { runs.cancel("r1"); return result({ warnings: ["w"] }); }, request(), t.host);
      await running;
      expect(t.posts).toEqual([["running"], ["cancelled"]]);
    });

    it("1.2b posts missing without info for a missing result", async () => {
      const t = target();
      await createCellRuns().run(async () => result({ status: "missing", durationMs: 0 }), request(), t.host);
      expect(t.posts).toEqual([["running"], ["missing"]]);
    });

    it("1.2b posts error without info after a thrown failure", async () => {
      const t = target();
      await createCellRuns().run(async () => { throw new Error("socket closed"); }, request(), t.host);
      expect(t.failures).toHaveLength(1);
      expect(t.posts).toEqual([["running"], ["error"]]);
    });

    it("1.2b posts error without info when the host has no runner", async () => {
      const t = target();
      await createCellRuns().run(undefined, request(), t.host);
      expect(t.posts).toEqual([["error"]]);
    });

    it("1.2b posts no info with the end state of a preview run", async () => {
      const t = target();
      await createCellRuns().run(async () => result({ warnings: ["w"] }), request({ preview: true }), t.host);
      expect(t.previews).toHaveLength(1);
      expect(t.posts.at(-1)).toEqual(["done"]);
    });
  });
});

describe("G21 F17 a run sends the cell's `#|` option lines beside its code", () => {
  const r = toCellLanguage("r")!;
  const sent = async (body: string, label: string, code: string): Promise<unknown[]> => {
    const requests: unknown[] = [];
    const host = target(body).host;
    await createCellRuns().run(async (req) => { requests.push(req); return result(r); }, { ...request(r, label), code } as unknown as RunRequest, host);
    return requests;
  };

  it("passes the code unchanged and the option lines as `options`, so a parse error keeps the code's line numbers", async () => {
    const body = "```{r}\n#| label: a\n#| fig-width: 3\n#| fig-height: 2\nb <- (2 +\n```\n";
    expect(await sent(body, "a", "b <- (2 +\n")).toEqual([expect.objectContaining({ code: "b <- (2 +\n", options: "#| label: a\n#| fig-width: 3\n#| fig-height: 2\n" })]);
  });

  it("finds the options of an unlabeled cell by its position", async () => {
    const body = "```{r}\n1\n```\n\n```{r}\n#| fig-height: 2\nplot(1:3)\n```\n";
    expect(await sent(body, "cell-2", "plot(1:3)\n")).toEqual([expect.objectContaining({ options: "#| fig-height: 2\n" })]);
  });

  it("sends no options for a cell without option lines", async () => {
    const [req] = await sent("```{r}\nplot(1:3)\n```\n", "cell-1", "plot(1:3)\n");
    expect(req).not.toHaveProperty("options");
  });
});

describe("G22 A2 a run that fails to start shows its error as the cell's output", () => {
  it("writes the port's error into the cell's output block and posts error", async () => {
    const python = toCellLanguage("python")!;
    const t = target(cell("python"));
    const message = "labshelf.cells.pythonPath is set to /nope, which is not a file. Correct it or clear it in Settings.";
    await createCellRuns().run(async () => { throw new Error(message); }, request(python), t.host);
    expect(t.states.at(-1)).toBe("error");
    const [output] = findOutputs(t.body());
    expect(output).toMatchObject({ cell: "c" });
    expect(t.body()).toContain(message);
  });
});

describe("G20 cellTimeoutMs", () => {
  it("reads the timeout setting in seconds, 300 s when unset or unreadable", () => {
    expect(cellTimeoutMs(undefined)).toBe(300_000);
    expect(cellTimeoutMs("x")).toBe(300_000);
    expect(cellTimeoutMs(Number.NaN)).toBe(300_000);
    expect(cellTimeoutMs(1800)).toBe(1_800_000);
  });

  it("keeps the timeout between 5 s and a day", () => {
    expect(cellTimeoutMs(1)).toBe(5_000);
    expect(cellTimeoutMs(10 ** 9)).toBe(86_400_000);
  });
});
