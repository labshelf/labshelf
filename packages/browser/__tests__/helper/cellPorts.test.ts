// Pins the browser cell runner: it runs a cell through ILatexHelper.runCell and hands the caller's abort signal to the helper client, which posts cancelCell.
import type { ILatexHelper } from "@labshelf/core/helper";
import type { ILogger } from "@labshelf/core";
import { createCellPorts, createHelperCellRunner } from "../../src/helper/cellPorts";
import type { BrowserCellPort } from "../../src/runtimes";

const mockToast = jest.fn();
jest.mock("@labshelf/core/dom", () => ({ showToast: (...args: unknown[]) => mockToast(...args) }));

interface RunRequest { code: string; language: string; noteKey: string; cwd: string; timeoutMs: number; preview?: boolean }
interface RunResult { status: string; latex?: string; text?: string; error?: string; durationMs: number }

interface FakeRun { request: RunRequest; signal: AbortSignal; resolve(result: RunResult): void; reject(error: unknown): void }

function fakeHelper() {
  const runs: FakeRun[] = [];
  const helper = {
    runCell: (request: RunRequest, signal: AbortSignal) => new Promise<RunResult>((resolve, reject) => {
      runs.push({ request, signal, resolve, reject });
    }),
  };
  return { runs, helper: helper as unknown as ILatexHelper };
}

const req = (code: string) => ({ code, language: "python" as const, noteKey: "note-1" });
const OPTS = (signal: AbortSignal) => ({ cwd: "project-1", signal, timeoutMs: 60_000 });

describe("createHelperCellRunner", () => {
  it("12.8a runs the code through the helper with its cwd and timeout and returns the result", async () => {
    const { helper, runs } = fakeHelper();
    const runner = createHelperCellRunner(helper);
    const pending = runner.run(req("print(1 + 1)\n"), OPTS(new AbortController().signal));
    expect(runs).toHaveLength(1);
    expect(runs[0]!.request).toEqual({ code: "print(1 + 1)\n", language: "python", noteKey: "note-1", cwd: "project-1", timeoutMs: 60_000 });
    runs[0]!.resolve({ status: "ok", latex: "2", durationMs: 12 });
    await expect(pending).resolves.toEqual({ status: "ok", latex: "2", durationMs: 12 });
  });

  it("3.1c passes params through to the helper and leaves them out when the request has none", () => {
    const { helper, runs } = fakeHelper();
    const runner = createHelperCellRunner(helper);
    void runner.run({ ...req("beta * 2"), params: { beta: 0.5 } }, OPTS(new AbortController().signal));
    void runner.run(req("1"), OPTS(new AbortController().signal));
    expect(runs[0]!.request).toEqual({ code: "beta * 2", language: "python", noteKey: "note-1", cwd: "project-1", timeoutMs: 60_000, params: { beta: 0.5 } });
    expect(runs[1]!.request).not.toHaveProperty("params");
  });

  it("3.2 forwards preview: true to the helper and omits it for a normal run", () => {
    const { helper, runs } = fakeHelper();
    const runner = createHelperCellRunner(helper);
    void runner.run({ ...req("1"), preview: true }, OPTS(new AbortController().signal));
    void runner.run(req("2"), OPTS(new AbortController().signal));
    expect(runs[0]!.request).toEqual({ code: "1", language: "python", noteKey: "note-1", cwd: "project-1", timeoutMs: 60_000, preview: true });
    expect(runs[1]!.request).not.toHaveProperty("preview");
  });

  it("12.8a returns a missing result unchanged so the host can show the install prompt", async () => {
    const { helper, runs } = fakeHelper();
    const pending = createHelperCellRunner(helper).run(req("1"), OPTS(new AbortController().signal));
    runs[0]!.resolve({ status: "missing", durationMs: 0 });
    await expect(pending).resolves.toEqual({ status: "missing", durationMs: 0 });
  });

  it("12.8a returns an error result with its error text", async () => {
    const { helper, runs } = fakeHelper();
    const pending = createHelperCellRunner(helper).run(req("1/0"), OPTS(new AbortController().signal));
    runs[0]!.resolve({ status: "error", error: "ZeroDivisionError", durationMs: 3 });
    await expect(pending).resolves.toEqual({ status: "error", error: "ZeroDivisionError", durationMs: 3 });
  });

  it("12.8a does not abort the helper's signal while the caller's signal is live", () => {
    const { helper, runs } = fakeHelper();
    void createHelperCellRunner(helper).run(req("sleep()"), OPTS(new AbortController().signal));
    expect(runs[0]!.signal.aborted).toBe(false);
  });

  it("12.8a aborting the caller's signal aborts the signal the helper client watches, so it posts cancelCell", () => {
    const { helper, runs } = fakeHelper();
    const controller = new AbortController();
    void createHelperCellRunner(helper).run(req("sleep()"), OPTS(controller.signal));
    controller.abort();
    expect(runs[0]!.signal.aborted).toBe(true);
  });

  it("12.8a aborting one run does not abort another run of the same runner", () => {
    const { helper, runs } = fakeHelper();
    const runner = createHelperCellRunner(helper);
    const first = new AbortController();
    void runner.run(req("a"), OPTS(first.signal));
    void runner.run(req("b"), OPTS(new AbortController().signal));
    first.abort();
    expect(runs[0]!.signal.aborted).toBe(true);
    expect(runs[1]!.signal.aborted).toBe(false);
  });

  it("12.8a hands the helper an already aborted signal when the caller aborted before running", () => {
    const { helper, runs } = fakeHelper();
    const controller = new AbortController();
    controller.abort();
    void createHelperCellRunner(helper).run(req("1"), OPTS(controller.signal));
    expect(runs[0]!.signal.aborted).toBe(true);
  });

  it("12.8a returns the cancelled result the helper resolves with after an abort", async () => {
    const { helper, runs } = fakeHelper();
    const controller = new AbortController();
    const pending = createHelperCellRunner(helper).run(req("sleep()"), OPTS(controller.signal));
    controller.abort();
    runs[0]!.resolve({ status: "cancelled", durationMs: 40 });
    await expect(pending).resolves.toEqual({ status: "cancelled", durationMs: 40 });
  });
});

describe("createCellPorts", () => {
  const logger = { log: async () => undefined, error: async () => undefined } as unknown as ILogger;
  const helperIn = (state: string) => ({ status: () => ({ state }), connect: async () => ({ state }), runCell: jest.fn(async () => ({ status: "ok", text: "helper", durationMs: 1 })), restartCell: jest.fn(async () => undefined) });
  const pageCells = () => {
    const port = { run: jest.fn(async () => ({ status: "ok", language: "python", text: "page", durationMs: 1 })), restart: jest.fn(), dispose: jest.fn() };
    return { port, create: jest.fn(() => port as unknown as BrowserCellPort) };
  };
  const signal = new AbortController().signal;
  beforeEach(() => mockToast.mockClear());

  it("runs a cell through the helper while it is ready, and never builds the page's interpreters", async () => {
    const { create } = pageCells();
    const ports = createCellPorts(() => helperIn("ready") as unknown as ILatexHelper, logger, create);
    await expect(ports.runCell(req("1"), signal)).resolves.toMatchObject({ text: "helper" });
    expect(create).not.toHaveBeenCalled();
  });

  it("runs and restarts cells in the page without a helper, and says so once", async () => {
    const { port, create } = pageCells();
    const helper = helperIn("not-installed");
    const ports = createCellPorts(() => helper as unknown as ILatexHelper, logger, create);
    await expect(ports.runCell(req("1"), signal)).resolves.toMatchObject({ text: "page" });
    await ports.runCellIn("project-1")(req("2"), signal);
    await ports.restartCell("note-1", "python");
    expect(create).toHaveBeenCalledTimes(1);
    expect(port.restart).toHaveBeenCalledWith("note-1", "python");
    expect(helper.restartCell).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it("asks for the helper where the app has no interpreters of its own", async () => {
    await expect(createCellPorts(() => helperIn("not-installed") as unknown as ILatexHelper, logger).runCell(req("1"), signal)).rejects.toThrow(/LabShelf Helper is not ready/);
  });

  it("reports a page cell that runs past its limit as timed out, and one the user stops as cancelled", async () => {
    const untilAborted = (_request: unknown, stop: AbortSignal) => new Promise((resolve) => stop.addEventListener("abort", () => resolve({ status: "cancelled", language: "python", durationMs: 1 })));
    const create = () => ({ run: untilAborted, restart: () => undefined, dispose: () => undefined }) as unknown as BrowserCellPort;
    const ports = createCellPorts(() => helperIn("not-installed") as unknown as ILatexHelper, logger, create);
    const limit = jest.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort());
    const late = new AbortController();
    const timeout = AbortSignal.any([late.signal]);
    limit.mockReturnValueOnce(timeout);
    const slow = ports.runCell(req("1"), signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    late.abort();
    await expect(slow).resolves.toMatchObject({ status: "timeout", error: expect.stringContaining("300 s") });
    limit.mockReturnValueOnce(new AbortController().signal);
    const user = new AbortController();
    const stopped = ports.runCell(req("1"), user.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    user.abort();
    await expect(stopped).resolves.toMatchObject({ status: "cancelled" });
    limit.mockRestore();
  });
});
