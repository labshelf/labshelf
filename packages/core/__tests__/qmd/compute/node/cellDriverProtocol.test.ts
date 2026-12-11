/** Verifies the params/preview/controls plumbing of the cell run flow: createCellRuns previews, the session request line and controls in a driver response. */
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { toCellLanguage, type CellLanguage } from "../../../../src/qmd/compute/cellLanguage";
import { createCellRuns, type CellOutputPart, type CellResult, type CellRunState, type CellRunTarget, type CellRuns, type RunCellPort, type ICellRunner } from "../../../../src/qmd/compute/cellRunner";
import { createCellSessions, type DriverLaunch } from "../../../../src/qmd/compute/node/cellSessions";
import { findOutputs } from "../../../../src/qmd/item/cellOutput";
import { readOutputParams } from "../../../../src/qmd/item/cellOutput";
import { fakeLogger } from "../../../support/fakeLogger";
import { OutputCollector, parseFrame, toResult, type DriverResponse, type Outcome } from "../../../../src/qmd/compute/node/cellDriverProtocol";

const PY = toCellLanguage("python") as CellLanguage;
const CODE = "beta * 2\n";
const BODY = "```{python}\n#| label: c\n" + CODE + "```\n\nTail\n";
const PARAMS = { beta: 0.93, mode: "fast", on: true };
const CONTROLS = [
  { name: "beta", kind: "slider", min: 0, max: 1, step: 0.01, value: 0.93 },
  { name: "mode", kind: "select", choices: ["fast", "slow"], value: "fast" },
  { name: "on", kind: "checkbox", value: true },
];

// Requests, results and the target are built through casts so the file compiles against the types before and after the change.
type RunRequest = Parameters<CellRuns["run"]>[1];
const request = (patch: Record<string, unknown> = {}): RunRequest => ({ requestId: "r1", label: "c", code: CODE, language: PY, noteKey: "note-1", ...patch }) as unknown as RunRequest;
const okResult = (patch: Record<string, unknown> = {}): CellResult => ({ status: "ok", language: PY, text: "1.86", durationMs: 4, ...patch }) as unknown as CellResult;

interface FakeTarget { host: CellRunTarget; body: () => string; states: CellRunState[]; previews: CellResult[]; counts: { writes: number; pushes: number } }

function target(initial: string): FakeTarget {
  const state = { body: initial };
  const states: CellRunState[] = [];
  const previews: CellResult[] = [];
  const counts = { writes: 0, pushes: 0 };
  const host = {
    read: async () => state.body,
    write: async (next: string) => { state.body = next; counts.writes++; },
    push: () => { counts.pushes++; },
    post: (value: CellRunState) => { states.push(value); },
    fail: () => undefined,
    preview: (result: CellResult) => { previews.push(result); },
  } as unknown as CellRunTarget;
  return { host, body: () => state.body, states, previews, counts };
}

const portReturning = (result: CellResult): { port: RunCellPort; seen: unknown[] } => {
  const seen: unknown[] = [];
  return { seen, port: async (req) => { seen.push(req); return result; } };
};

/** Turns any failure into "not implemented: ..." so a red run shows the behaviour is absent; the original message is kept. */
const behaviour = <A extends unknown[]>(body: (...args: A) => Promise<void>) => async (...args: A): Promise<void> => {
  try {
    await body(...args);
  } catch (error) {
    throw new Error(`not implemented: cell params, previews and controls (${error instanceof Error ? error.message : String(error)})`);
  }
};

describe("createCellRuns previews", () => {
  it("2.1a a preview run calls preview with the result and never write or push", behaviour(async () => {
    const host = target(BODY);
    const result = okResult({ controls: CONTROLS });
    await createCellRuns().run(portReturning(result).port, request({ params: PARAMS, preview: true }), host.host);
    expect(host.previews).toHaveLength(1);
    expect(host.previews[0]).toEqual(result);
    expect(host.counts.writes).toBe(0);
    expect(host.counts.pushes).toBe(0);
    expect(host.body()).toBe(BODY);
  }));

  it("2.1a a preview run posts running then the end state", behaviour(async () => {
    const host = target(BODY);
    await createCellRuns().run(portReturning(okResult()).port, request({ params: PARAMS, preview: true }), host.host);
    expect(host.previews).toHaveLength(1);
    expect(host.states).toEqual(["running", "done"]);
  }));

  it("2.1a a preview run passes the requested params to the runner", behaviour(async () => {
    const host = target(BODY);
    const { port, seen } = portReturning(okResult());
    await createCellRuns().run(port, request({ params: PARAMS, preview: true }), host.host);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ code: CODE, language: PY, noteKey: "note-1", params: PARAMS });
  }));

  it("2.1a several previews in a row never write or push", behaviour(async () => {
    const host = target(BODY);
    const runs = createCellRuns();
    for (const beta of [0.1, 0.5, 0.9]) {
      await runs.run(portReturning(okResult()).port, request({ requestId: "p" + beta, params: { beta }, preview: true }), host.host);
    }
    expect(host.previews).toHaveLength(3);
    expect(host.counts).toEqual({ writes: 0, pushes: 0 });
    expect(host.body()).toBe(BODY);
  }));
});

describe("createCellRuns normal runs with params", () => {
  it("A3 previews write nothing; a normal run with params writes one output with the matching params attribute", behaviour(async () => {
    const host = target(BODY);
    const runs = createCellRuns();
    await runs.run(portReturning(okResult()).port, request({ requestId: "p1", params: { beta: 0.5 }, preview: true }), host.host);
    await runs.run(portReturning(okResult()).port, request({ requestId: "p2", params: { beta: 0.7 }, preview: true }), host.host);
    expect(host.counts).toEqual({ writes: 0, pushes: 0 });
    expect(findOutputs(host.body())).toHaveLength(0);

    await runs.run(portReturning(okResult()).port, request({ requestId: "n1", params: PARAMS }), host.host);
    expect(host.counts.writes).toBe(1);
    expect(host.counts.pushes).toBe(1);
    const outputs = findOutputs(host.body());
    expect(outputs).toHaveLength(1);
    expect(outputs[0]!.cell).toBe("c");
    expect(outputs[0]!.params).toBeDefined();
    expect(readOutputParams(outputs[0]!.params!)).toEqual(PARAMS);
    expect(host.previews).toHaveLength(2);
    expect(host.states).toEqual(["running", "done", "running", "done", "running", "done"]);
  }));

  it("A3 a normal run with params passes them to the runner", behaviour(async () => {
    const host = target(BODY);
    const { port, seen } = portReturning(okResult());
    await createCellRuns().run(port, request({ params: PARAMS }), host.host);
    expect(seen[0]).toMatchObject({ params: PARAMS });
  }));

  it("A3 a normal run without params writes an output without the params attribute", behaviour(async () => {
    const host = target(BODY);
    const runs = createCellRuns();
    await runs.run(portReturning(okResult()).port, request({ requestId: "p1", params: PARAMS, preview: true }), host.host);
    expect(host.previews).toHaveLength(1);
    await runs.run(portReturning(okResult()).port, request({ requestId: "n1" }), host.host);
    const outputs = findOutputs(host.body());
    expect(outputs).toHaveLength(1);
    expect(outputs[0]!.params).toBeUndefined();
  }));

  it("A3 a normal run with params replaces the output of the earlier run with the new params attribute", behaviour(async () => {
    const host = target(BODY);
    const runs = createCellRuns();
    await runs.run(portReturning(okResult()).port, request({ requestId: "n1", params: { beta: 0.2 } }), host.host);
    await runs.run(portReturning(okResult()).port, request({ requestId: "n2", params: { beta: 0.8 } }), host.host);
    const outputs = findOutputs(host.body());
    expect(outputs).toHaveLength(1);
    expect(readOutputParams(outputs[0]!.params!)).toEqual({ beta: 0.8 });
  }));
});

// A fake driver speaking the D3 protocol: it answers `echo` with the raw request line it received and `controls` with a controls array.
const DRIVER_SOURCE = String.raw`
const readline = require("node:readline");
const SENT = "\u0001LABSHELF:" + (process.env.LABSHELF_FRAME || "") + "\u0001";
const reply = (obj) => process.stdout.write(SENT + JSON.stringify(obj) + "\n");
const controls = ${JSON.stringify(CONTROLS)};
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const req = JSON.parse(line);
  const cmd = String(req.code).trim();
  if (cmd === "raw") { reply({ id: req.id, text: line }); }
  else if (cmd === "controls") { reply({ id: req.id, text: "frame", controls }); }
  else { reply({ id: req.id, text: "plain" }); }
});
rl.on("close", () => process["exit"](0));
`;

describe("createCellSessions params and controls", () => {
  let workDir = "";
  let driverPath = "";
  const live: Array<ReturnType<typeof createCellSessions>> = [];
  let current: ReturnType<typeof createCellSessions> | undefined;

  beforeAll(async () => {
    workDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "labshelf-protocol-")));
    driverPath = path.join(workDir, "driver.js");
    await fs.writeFile(driverPath, DRIVER_SOURCE, "utf8");
  });

  afterEach(async () => {
    current = undefined;
    await Promise.all(live.splice(0, live.length).map((sessions) => sessions.dispose().catch(() => undefined)));
  });

  afterAll(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
  });

  const run = async (code: string, extra: Record<string, unknown> = {}): Promise<CellResult> => {
    // One session per test, so later runs of a test reach the same driver.
    const sessions = current ?? createCellSessions({
      logger: fakeLogger(),
      launch: async () => ({ command: process.execPath, args: [driverPath] }),
    });
    if (!current) { current = sessions; live.push(sessions); }
    const req = { code, language: PY, noteKey: "note-a", ...extra } as unknown as Parameters<typeof sessions.run>[0];
    return sessions.run(req, { cwd: workDir, signal: new AbortController().signal, timeoutMs: 10_000 });
  };

  it("2.1b params reach the driver request line", behaviour(async () => {
    const result = await run("raw", { params: PARAMS });
    expect(result.status).toBe("ok");
    const line = JSON.parse(result.text!) as Record<string, unknown>;
    expect(line.code).toBe("raw");
    expect(typeof line.id).toBe("number");
    expect(line.params).toEqual(PARAMS);
  }));

  it("2.1b the request line omits params when the params are empty", behaviour(async () => {
    const withParams = JSON.parse((await run("raw", { params: PARAMS })).text!) as Record<string, unknown>;
    expect(withParams.params).toEqual(PARAMS);
    const result = await run("raw", { params: {} });
    expect(result.status).toBe("ok");
    const line = JSON.parse(result.text!) as Record<string, unknown>;
    expect(line).not.toHaveProperty("params");
    expect(line.code).toBe("raw");
  }));

  it("2.1b the request line omits params when the request has none", behaviour(async () => {
    const withParams = JSON.parse((await run("raw", { params: PARAMS })).text!) as Record<string, unknown>;
    expect(withParams.params).toEqual(PARAMS);
    const result = await run("raw");
    const line = JSON.parse(result.text!) as Record<string, unknown>;
    expect(line).not.toHaveProperty("params");
  }));

  it("2.1b controls in a driver response reach the CellResult", behaviour(async () => {
    const result = await run("controls", { params: { beta: 0.93 } });
    expect(result.status).toBe("ok");
    expect(result.text).toBe("frame");
    expect((result as { controls?: unknown }).controls).toEqual(CONTROLS);
  }));

  it("2.1b a response without controls gives a result without controls", behaviour(async () => {
    expect((await run("controls") as { controls?: unknown }).controls).toEqual(CONTROLS);
    const result = await run("plain");
    expect(result.status).toBe("ok");
    expect((result as { controls?: unknown }).controls).toBeUndefined();
  }));
});

jest.setTimeout(30_000);

/** Verifies that driver warnings travel beside the result: parseFrame keeps only an array of strings, toResult copies it on ok and error with a cap, and createCellSessions returns it in CellResult.warnings (1.1a, A1). */
describe("1.1 driver warnings in the protocol and sessions", () => {
  const PY = "python" as CellLanguage;

  // Responses and results are read through casts so the file compiles against the types before and after the change.
  const response = (patch: Record<string, unknown>): DriverResponse => ({ id: 1, ...patch }) as unknown as DriverResponse;
  const stdout = (...lines: string[]): CellOutputPart[] => lines.map((text) => ({ kind: "stream", name: "stdout", text: `${text}\n` }));
  const outcomeOf = (patch: Record<string, unknown>, parts: CellOutputPart[] = []): Outcome => ({ kind: "response", response: response(patch), parts });
  const warningsOf = (result: unknown): string[] | undefined => (result as { warnings?: string[] }).warnings;
  /** The response frame of a JSON payload after the marker. */
  const parseResponse = (payload: Record<string, unknown>): DriverResponse | undefined => {
    const frame = parseFrame(JSON.stringify({ id: 4, ...payload }));
    return frame?.kind === "response" ? frame.response : undefined;
  };

  describe("1.1 toResult and parseFrame carry warnings", () => {
    test("1.1a toResult copies the warnings of an ok response", () => {
      const result = toResult(outcomeOf({ text: "2", warnings: ["Warning: a", "Warning: b"] }), PY, 5);
      expect(result.status).toBe("ok");
      expect(result.text).toBe("2");
      expect(warningsOf(result)).toEqual(["Warning: a", "Warning: b"]);
    });

    test("1.1a toResult copies the warnings of an error response", () => {
      const result = toResult(outcomeOf({ error: "boom", warnings: ["UserWarning: w (line 1)"] }), PY, 5);
      expect(result.status).toBe("error");
      expect(result.error).toBe("boom");
      expect(warningsOf(result)).toEqual(["UserWarning: w (line 1)"]);
    });

    test("1.1a toResult keeps the warnings out of the text", () => {
      const result = toResult(outcomeOf({ text: "2", warnings: ["Warning: leaked"] }, stdout("printed")), PY, 5);
      expect(result.text).toBe("printed\n2");
      expect(result.text).not.toContain("leaked");
    });

    test("1.1a a response without warnings gives a result without warnings", () => {
      const result = toResult(outcomeOf({ text: "2" }), PY, 5);
      expect(warningsOf(result)).toBeUndefined();
    });

    test("1.1a parseFrame keeps a warnings array of strings", () => {
      const parsed = parseResponse({ text: "2", warnings: ["w1", "w2"] });
      expect(parsed).toBeDefined();
      expect(warningsOf(parsed)).toEqual(["w1", "w2"]);
    });

    test("1.1a parseFrame drops a warnings field that is a string", () => {
      const parsed = parseResponse({ text: "2", warnings: "w1" });
      expect(parsed).toBeDefined();
      expect(parsed?.text).toBe("2");
      expect(warningsOf(parsed)).toBeUndefined();
    });

    test("1.1a parseFrame drops a warnings array holding a non-string", () => {
      const parsed = parseResponse({ text: "2", warnings: ["w1", 7] });
      expect(parsed).toBeDefined();
      expect(warningsOf(parsed)).toBeUndefined();
    });

    test("1.1a parseFrame drops a warnings field that is an object", () => {
      const parsed = parseResponse({ text: "2", warnings: { 0: "w1" } });
      expect(parsed).toBeDefined();
      expect(warningsOf(parsed)).toBeUndefined();
    });

    test("1.1a the cap keeps twenty warnings unchanged", () => {
      const twenty = Array.from({ length: 20 }, (_, i) => `w${i}`);
      expect(warningsOf(toResult(outcomeOf({ text: "2", warnings: twenty }), PY, 5))).toEqual(twenty);
    });

    test("1.1a the cap keeps the first twenty and adds one '… N more' entry", () => {
      const all = Array.from({ length: 25 }, (_, i) => `w${i}`);
      const got = warningsOf(toResult(outcomeOf({ text: "2", warnings: all }), PY, 5)) ?? [];
      expect(got).toHaveLength(21);
      expect(got.slice(0, 20)).toEqual(all.slice(0, 20));
      expect(got[20]).toBe("… 5 more");
    });

    test("1.1a the cap applies on the error path too", () => {
      const all = Array.from({ length: 21 }, (_, i) => `w${i}`);
      const got = warningsOf(toResult(outcomeOf({ error: "boom", warnings: all }), PY, 5)) ?? [];
      expect(got).toHaveLength(21);
      expect(got[20]).toBe("… 1 more");
    });

    test("1.1a each warning is truncated to 500 characters", () => {
      const long = "x".repeat(800);
      const got = warningsOf(toResult(outcomeOf({ text: "2", warnings: [long, "short"] }), PY, 5)) ?? [];
      expect(got).toHaveLength(2);
      const first = got[0] ?? "";
      expect(first.length).toBeGreaterThan(0);
      expect(first.length).toBeLessThanOrEqual(500);
      expect(first.startsWith("x".repeat(400))).toBe(true);
      expect(got[1]).toBe("short");
    });
  });

  describe("1.1 a result with warnings is ok", () => {
    test("A1 toResult answers ok when a result comes with warnings", () => {
      expect(toResult(outcomeOf({ text: "2", warnings: ["Warning: w"] }), PY, 5).status).toBe("ok");
    });

    test("A1 toResult answers ok when only a latex result comes with warnings", () => {
      const result = toResult(outcomeOf({ latex: "x^{2}", warnings: ["Power::infy: Infinite expression 1/0 encountered."] }), PY, 5);
      expect(result.status).toBe("ok");
      expect(result.latex).toBe("x^{2}");
    });

    test("A1 toResult answers error when there is an error, whatever the warnings", () => {
      expect(toResult(outcomeOf({ error: "Get::noopen", warnings: ["Warning: w"] }), PY, 5).status).toBe("error");
    });
  });

  describe("1.1 createCellSessions returns the driver warnings", () => {
    let dir = "";
    let driverPath = "";
    const live: ICellRunner[] = [];

    // A driver that answers by command: ok (text + warnings), err (error + warnings), bad (warnings that is not an array).
    const DRIVER = String.raw`
const readline = require("node:readline");
const SENT = "\u0001LABSHELF:" + (process.env.LABSHELF_FRAME || "") + "\u0001";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (raw) => {
  const req = JSON.parse(raw);
  const code = String(req.code).trim();
  let body;
  if (code === "ok") { body = { text: "2", warnings: ["Warning: w1", "Warning: w2"] }; }
  else if (code === "err") { body = { error: "boom", warnings: ["Warning: w1"] }; }
  else if (code === "bad") { body = { text: "2", warnings: "not-an-array" }; }
  else { body = { text: "plain" }; }
  process.stdout.write(SENT + JSON.stringify({ id: req.id, ...body }) + "\n");
});
rl.on("close", () => { process.exitCode = 0; });
`;

    beforeAll(async () => {
      dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "labshelf-warnings-")));
      driverPath = path.join(dir, "driver.js");
      await fs.writeFile(driverPath, DRIVER, "utf8");
    });
    afterEach(async () => { await Promise.all(live.splice(0).map((runner) => runner.dispose().catch(() => undefined))); });
    afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });

    const runCode = async (code: string) => {
      const sessions = createCellSessions({
        logger: fakeLogger(),
        launch: async (): Promise<DriverLaunch | undefined> => ({ command: process.execPath, args: [driverPath] }),
      });
      live.push(sessions);
      return sessions.run({ code, language: PY, noteKey: "note-w" }, { cwd: dir, signal: new AbortController().signal, timeoutMs: 10_000 });
    };

    test("1.1a a run returns the warnings of an ok response in CellResult.warnings", async () => {
      const result = await runCode("ok");
      expect(result.status).toBe("ok");
      expect(result.text).toBe("2");
      expect(warningsOf(result)).toEqual(["Warning: w1", "Warning: w2"]);
    });

    test("1.1a a run returns the warnings of an error response", async () => {
      const result = await runCode("err");
      expect(result.status).toBe("error");
      expect(warningsOf(result)).toEqual(["Warning: w1"]);
    });

    test("1.1a a run drops a warnings field that is not an array of strings", async () => {
      const result = await runCode("bad");
      expect(result.status).toBe("ok");
      expect(result.text).toBe("2");
      expect(warningsOf(result)).toBeUndefined();
    });

    test("A1 a run with a result and warnings is ok", async () => {
      expect((await runCode("ok")).status).toBe("ok");
    });
  });
});

describe("G21 toResult keeps printed text, stderr and figures apart", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const out = (name: "stdout" | "stderr", text: string): CellOutputPart => ({ kind: "stream", name, text });
  const ok = (response: Omit<DriverResponse, "id">, parts: CellOutputPart[] = []): Outcome => ({ kind: "response", response: { id: 1, ...response }, parts });
  const frame = (payload: Record<string, unknown>) => parseFrame(JSON.stringify(payload));

  it("P1 printed lines beside a PNG value become a stdout part and the image is the figure alone", () => {
    const result = toResult(ok({ image: png }, [out("stdout", "printed next to a figure\n")]), "r", 1);
    expect(result.image).toBe(png);
    expect(result.text).toBeUndefined();
    expect(result.outputs).toEqual([{ kind: "stream", name: "stdout", text: "printed next to a figure\n" }]);
  });

  it("P1 a text value that looks like a PNG data URL stays text and never becomes the image", () => {
    const result = toResult(ok({ text: png }), "python", 1);
    expect(result.text).toBe(png);
    expect(result.image).toBeUndefined();
  });

  it("P1 printed lines beside a text value still join it as one text", () => {
    const result = toResult(ok({ text: "42" }, [out("stdout", "a\n"), out("stdout", "b\n")]), "python", 1);
    expect(result.text).toBe("a\nb\n42");
    expect(result.outputs).toBeUndefined();
  });

  it("P1 a run that printed nothing and has no value gives no outputs and no text", () => {
    const result = toResult(ok({}), "python", 1);
    expect(result.status).toBe("ok");
    expect(result).not.toHaveProperty("outputs");
    expect(result).not.toHaveProperty("text");
  });

  it("P8 driver parts keep their order and the process output comes first", () => {
    const outputs: CellOutputPart[] = [out("stdout", "x\n"), out("stderr", "e\n"), { kind: "image", src: png }];
    const result = toResult(ok({ text: "1", outputs: [...outputs] }, [out("stdout", "early\n")]), "python", 1);
    expect(result.text).toBe("1");
    expect(result.outputs).toEqual([out("stdout", "early\nx\n"), outputs[1], outputs[2]]);
  });

  it("keeps a table part and a math part in place among the printed text", () => {
    const table = "| a | b |\n| --- | --- |\n| 1 | 2 |";
    const parts: CellOutputPart[] = [out("stdout", "before\n"), { kind: "table", text: table }, { kind: "math", tex: "x^{2}" }];
    expect(toResult(ok({ text: "1" }, parts), "python", 1).outputs).toEqual(parts);
  });

  it("a printed line stays one stdout part with its ANSI colours and NUL bytes removed", () => {
    const result = toResult(ok({}, [out("stdout", "\u001b[31mred\u001b[0m\u0000 ok\n")]), "python", 1);
    expect(result.text).toBe("red ok");
  });

  it("a progress line rewritten with carriage returns ends as its last state", () => {
    const result = toResult(ok({}, [out("stderr", "10%\r50%\r100%\ndone\n")]), "python", 1);
    expect(result.outputs).toEqual([out("stderr", "100%\ndone\n")]);
  });

  it("a later shorter carriage-return write leaves the rest of the earlier line, as a terminal does", () => {
    const result = toResult(ok({}, [out("stdout", "abcdef\rXY\n")]), "python", 1);
    expect(result.text).toBe("XYcdef");
  });

  it("a line over 5000 characters is cut with the number of characters left out", () => {
    const result = toResult(ok({}, [out("stdout", `${"x".repeat(5_300)}\nnext\n`)]), "python", 1);
    const [first, second] = result.text!.split("\n");
    expect(first).toBe(`${"x".repeat(5_000)}… (300 more characters)`);
    expect(second).toBe("next");
  });

  it("more than 2000 lines keep the head and the tail around one 'lines not shown' line", () => {
    const text = Array.from({ length: 3_000 }, (_, i) => `line ${i}`).join("\n") + "\n";
    const lines = toResult(ok({}, [out("stdout", text)]), "python", 1).text!.split("\n");
    expect(lines[0]).toBe("line 0");
    expect(lines.at(-1)).toBe("line 2999");
    const marker = lines.findIndex((line) => line.includes("lines not shown"));
    expect(marker).toBeGreaterThan(0);
    expect(lines).toHaveLength(2_001);
    const left = Number(/… (\d+) lines not shown …/.exec(lines[marker]!)![1]);
    expect(lines.length - 1 + left).toBe(3_000);
  });

  it("an error message is cleaned like printed text", () => {
    const result = toResult(ok({ error: "\u001b[1mboom\u001b[0m" }), "python", 1);
    expect(result.status).toBe("error");
    expect(result.error).toBe("boom");
  });

  it("an ended outcome keeps what the run printed", () => {
    const result = toResult({ kind: "ended", status: "cancelled", parts: [out("stdout", "half\n")] }, "python", 1);
    expect(result.status).toBe("cancelled");
    expect(result.text).toBe("half");
  });

  describe("parseFrame", () => {
    it("reads the ready frame", () => {
      expect(frame({ ready: true })).toEqual({ kind: "ready" });
    });

    it("reads a stream part, a PNG image part, a pipe table part and a math part of a run", () => {
      expect(frame({ id: 2, part: { kind: "stream", name: "stderr", text: "w\n" } })).toEqual({ kind: "part", id: 2, part: out("stderr", "w\n") });
      expect(frame({ id: 2, part: { kind: "image", src: png, plot: "{}" } })).toEqual({ kind: "part", id: 2, part: { kind: "image", src: png, plot: "{}" } });
      const table = "| a |\n| --- |\n| 1 |";
      expect(frame({ id: 2, part: { kind: "table", text: `${table}\n` } })).toEqual({ kind: "part", id: 2, part: { kind: "table", text: table } });
      expect(frame({ id: 2, part: { kind: "math", tex: " x^{2} " } })).toEqual({ kind: "part", id: 2, part: { kind: "math", tex: "x^{2}" } });
    });

    it("reads a table part that is not a pipe table as printed stdout", () => {
      expect(frame({ id: 2, part: { kind: "table", text: "a  b\n1  2" } })).toEqual({ kind: "part", id: 2, part: out("stdout", "a  b\n1  2") });
    });

    it("drops a math part holding $$, a part with an unknown kind and an empty stream part", () => {
      expect(frame({ id: 2, part: { kind: "math", tex: "a $$ b" } })).toBeUndefined();
      expect(frame({ id: 2, part: { kind: "video", src: "x" } })).toBeUndefined();
      expect(frame({ id: 2, part: { kind: "stream", name: "stdout", text: "" } })).toBeUndefined();
    });

    it("reads a response with its id, text, a PNG image and its parts", () => {
      expect(frame({ id: 3, text: "1", image: png, outputs: [{ kind: "stream", name: "stdout", text: "a" }] })).toEqual({
        kind: "response",
        response: { id: 3, text: "1", image: png, outputs: [out("stdout", "a")] },
      });
    });

    it("drops output parts that are not a stream, a table, a math part or a PNG image, and an image that is not a PNG", () => {
      const parsed = frame({ id: 3, text: "1", image: "https://x/y.png", outputs: [{ kind: "image", src: "https://x/y.png" }, { kind: "stream", name: "log", text: "a" }, { kind: "stream", name: "stderr", text: "b" }] });
      expect(parsed).toEqual({ kind: "response", response: { id: 3, text: "1", outputs: [out("stderr", "b")] } });
    });

    it("returns undefined for text that is not JSON, JSON that is not an object and an object without an id", () => {
      expect(parseFrame("not json")).toBeUndefined();
      expect(parseFrame("[1]")).toBeUndefined();
      expect(parseFrame("3")).toBeUndefined();
      expect(parseFrame(JSON.stringify({ text: "1" }))).toBeUndefined();
    });
  });

  describe("OutputCollector", () => {
    it("joins neighbouring text of one stream and keeps a figure between two streams", () => {
      const collector = new OutputCollector();
      collector.addStream("stdout", "a\n");
      collector.addStream("stdout", "b\n");
      collector.addPart({ kind: "image", src: png });
      collector.addStream("stderr", "e\n");
      expect(collector.take()).toEqual([out("stdout", "a\nb\n"), { kind: "image", src: png }, out("stderr", "e\n")]);
    });

    it("liveText gives the last lines, cleaned, and tells the listener of each change", () => {
      const collector = new OutputCollector();
      let changes = 0;
      collector.onChange(() => { changes++; });
      collector.addStream("stdout", "one\ntwo\n\u001b[32mthree\u001b[0m\n");
      collector.addStream("stderr", "4%\r40%\r");
      expect(changes).toBe(2);
      expect(collector.liveText(2)).toBe("three\n40%");
    });
  });
});
