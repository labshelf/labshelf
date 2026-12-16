// Pins the page's builds in place of LabShelf Helper: the Helper keeps every project call while it is ready, else the page compiles the library's files
// with the editors' unsaved text, skips a build that would change nothing, and reports a cancelled or failed one.
import type { ILogger, LocalStat } from "@labshelf/core";
import type { HelperState, ILatexHelper } from "@labshelf/core/helper";

import type { BrowserCompileInput, BrowserCompileResult } from "../../src/runtimes/compileTypes";
import { createProjectHelper } from "../../src/runtimes/projectHelper";

const READY: HelperState = { state: "ready", helperVersion: "1", tex: { source: "tinytex", complete: true }, host: "helper" };
const PDF = new Uint8Array([37, 80, 68, 70]);

/** A library holding `files` by path; changing a text changes its modification time. */
function library(files: Record<string, string>) {
  const reads: string[] = [];
  const isFolder = (path: string): boolean => Object.keys(files).some((file) => file.startsWith(`${path}/`));
  return {
    reads,
    fs: {
      listDir: async (folder: string) => [...new Set(Object.keys(files).filter((file) => file.startsWith(`${folder}/`)).map((file) => file.slice(folder.length + 1).split("/")[0]!))],
      stat: async (path: string): Promise<LocalStat | undefined> => path in files ? { isFile: true, isDirectory: false, mtimeMs: files[path]!.length, size: files[path]!.length }
        : isFolder(path) ? { isFile: false, isDirectory: true, mtimeMs: 0, size: 0 } : undefined,
      readFile: async (path: string) => { reads.push(path); return new TextEncoder().encode(files[path]!); },
    },
  };
}

function setup(files: Record<string, string>, state: HelperState, compile: (input: BrowserCompileInput, signal: AbortSignal) => Promise<BrowserCompileResult> = async () => ({ pdf: PDF, problems: [] })) {
  const native = {
    connect: jest.fn(async () => state), status: jest.fn(() => state), openProject: jest.fn(async () => ({ files: ["x"] })), closeProject: jest.fn(async () => undefined),
    edit: jest.fn(async () => undefined), save: jest.fn(async () => undefined), compile: jest.fn(async () => ({ status: "succeeded", problems: [], changed: [] })), cancel: jest.fn(async () => undefined),
  };
  const inputs: BrowserCompileInput[] = [];
  const open = new Map<string, string>();
  const onFirstBuild = jest.fn();
  const lib = library(files);
  const helper = createProjectHelper(native as unknown as ILatexHelper, {
    fs: lib.fs, logger: { log: async () => undefined, error: async () => undefined } as unknown as ILogger, onFirstBuild,
    readOpenText: (_project, path) => open.get(path), compile: (input, signal) => { inputs.push(input); return compile(input, signal); },
  });
  const build = (patch: { main?: string; mode?: "full" | "preview"; haltOnError?: boolean } = {}) => helper.compile({ projectId: "p", main: "main.tex", mode: "full", ...patch }, () => undefined);
  return { helper, native, inputs, open, onFirstBuild, lib, build };
}

it("leaves everything to a Helper that is ready", async () => {
  const t = setup({ "papers/a/main.tex": "x" }, READY);
  expect(await t.helper.connect()).toBe(READY);
  await t.helper.openProject("p", "papers/a");
  await t.build();
  await t.helper.cancel("p");
  expect([t.native.openProject, t.native.compile, t.native.cancel].map((call) => call.mock.calls.length)).toEqual([1, 1, 1]);
  expect(t.inputs).toEqual([]);
});

describe("without a Helper", () => {
  const FILES = { "papers/a/main.tex": "saved", "papers/a/fig/a.png": "png", "papers/a/main.aux": "old", "papers/a/main.pdf": "old", "papers/a/main.bbl": "kept", "papers/a/.git/HEAD": "ref", "papers/b/main.tex": "other" };
  const opened = async (...args: Parameters<typeof setup> extends [unknown, unknown, ...infer Rest] ? Rest : never) => {
    const t = setup(FILES, { state: "not-installed" }, ...args);
    expect((await t.helper.connect()).state).toBe("ready");
    await t.helper.openProject("p", "papers/a");
    return t;
  };

  it("compiles the project's own files, the unsaved text first, without old build output", async () => {
    const t = await opened();
    t.open.set("main.tex", "typed");
    const result = await t.build();
    expect(result).toMatchObject({ status: "succeeded", changed: [], pdf: PDF });
    expect([...t.inputs[0]!.files.keys()]).toEqual(["fig/a.png", "main.bbl", "main.tex"]);
    expect(new TextDecoder().decode(t.inputs[0]!.files.get("main.tex"))).toBe("typed");
    expect(t.native.openProject).not.toHaveBeenCalled();
    expect(t.onFirstBuild).toHaveBeenCalledTimes(1);
  });

  it("answers the last result when nothing changed since, and reads only what changed", async () => {
    const t = await opened();
    t.open.set("main.tex", "one");
    const first = await t.build({ mode: "preview" });
    expect(await t.build()).toBe(first);
    t.open.set("main.tex", "two");
    await t.build();
    expect(t.inputs).toHaveLength(2);
    expect(t.lib.reads.filter((path) => path.endsWith("a.png"))).toHaveLength(1);
    expect(t.onFirstBuild).toHaveBeenCalledTimes(1);
  });

  it("reports a cancelled build, and a failed compiler as a problem of the main file", async () => {
    const hanging = await opened((_input, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
    const build = hanging.build();
    while (hanging.inputs.length === 0) { await new Promise((resolve) => setTimeout(resolve, 0)); }
    await hanging.helper.cancel("p");
    expect((await build).status).toBe("cancelled");
    const broken = await opened(async () => { throw new Error("no network"); });
    expect(await broken.build()).toMatchObject({ status: "failed", problems: [{ severity: "error", message: "no network", file: "main.tex" }] });
  });

  it("keeps the PDF of a document with errors unless the build halts on them", async () => {
    const t = await opened(async () => ({ pdf: PDF, problems: [{ severity: "error", message: "bad" }] }));
    expect(await t.build()).toMatchObject({ status: "succeeded", problems: [{ message: "bad", file: "main.tex" }] });
    expect((await t.build({ haltOnError: true })).status).toBe("failed");
  });

  it("forgets a closed project", async () => {
    const t = await opened();
    await t.helper.closeProject("p");
    expect(t.native.closeProject).not.toHaveBeenCalled();
    await t.build();
    expect(t.native.compile).toHaveBeenCalledTimes(1);
  });
});
