// Tests the Tools settings service and its port host: rows from drivers, sizes, remove refused while locked, test runs, cache clearing that keeps words.txt, and the activity the port reports.
import { link, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeToolPreference } from "../../../src/latex/node/toolPreferences.js";
import type { ILogger } from "../../../src/ports/index.js";
import { clearFolder, measureFolder } from "../../../src/tools/node/toolDisk.js";
import type { ToolDriver } from "../../../src/tools/node/toolDrivers.js";
import { createToolsService, parseToolVersion, type ToolRun } from "../../../src/tools/node/toolsService.js";
import { createToolsPortHost } from "../../../src/tools/toolsPortHost.js";
import type { ToolsState } from "../../../src/tools/toolsModel.js";

const logger: ILogger = { log: async () => undefined, error: async () => undefined };
let dir: string;
let folder: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tools-service-"));
  folder = join(dir, "pandoc");
  await mkdir(join(folder, "3.14"), { recursive: true });
  await writeFile(join(folder, "3.14", "pandoc"), "x".repeat(1000));
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

function driver(overrides: Partial<ToolDriver> = {}): ToolDriver {
  return {
    id: "pandoc", name: "Pandoc", choice: true, lockFolder: dir,
    system: async () => "/usr/bin/pandoc",
    versionCommand: (program) => ({ executable: program, args: ["--version"] }),
    labshelf: async () => ({ installed: true, installable: true, folder, path: join(folder, "3.14", "pandoc"), version: "3.14" }),
    install: async () => undefined,
    test: (program) => ({ executable: program, args: ["--version"], expect: "pandoc" }),
    ...overrides,
  };
}

const run: ToolRun = async (executable) => ({ code: 0, output: executable.startsWith("/usr") ? "pandoc 3.1.9\nmore" : "pandoc 3.14" });
const service = (drivers: ToolDriver[], extra: Partial<Parameters<typeof createToolsService>[0]> = {}) =>
  createToolsService({ toolsDir: dir, drivers, logger, run, ...extra });

describe("rows", () => {
  it("shows both copies with version and size, the system one in use under Automatic, and the LabShelf actions", async () => {
    const [row] = await service([driver()]).status();
    expect(row).toMatchObject({
      system: { path: "/usr/bin/pandoc", version: "3.1.9" }, inUse: "system", preference: "automatic", locked: false,
      labshelf: { installed: true, version: "3.14", bytes: 1000 }, actions: ["reinstall", "remove", "test", "reveal"],
    });
  });

  it("follows the stored choice and offers Install when LabShelf's copy is missing", async () => {
    await writeToolPreference(dir, "pandoc", "labshelf");
    const [row] = await service([driver({ labshelf: async () => ({ installed: false, installable: true, folder }) })]).status();
    expect(row?.inUse).toBeUndefined();
    expect(row?.actions).toEqual(["install", "reveal"]);
  });

  it("parses TeX Live's year and dotted versions", () => {
    expect(parseToolVersion("tex", "TeX 3.141592653 (TeX Live 2025)")).toBe("TeX Live 2025");
    expect(parseToolVersion("r", "Rscript (R) version 4.4.1 (2024-06-14)")).toBe("4.4.1");
  });
});

describe("actions", () => {
  it("refuses Remove while a live process holds the lock, and removes once it is free", async () => {
    await writeFile(join(dir, ".lock"), JSON.stringify({ pid: process.pid, operation: "install", startedAt: "" }));
    const tools = service([driver()]);
    expect((await tools.status())[0]?.locked).toBe(true);
    expect(await tools.run("pandoc", "remove", () => undefined)).toMatchObject({ ok: false, text: expect.stringContaining("in use") });
    expect(await readdir(folder)).toEqual(["3.14"]);
    await rm(join(dir, ".lock"));
    expect(await tools.run("pandoc", "remove", () => undefined)).toMatchObject({ ok: true });
    expect(await readdir(dir)).not.toContain("pandoc");
  });

  it("removes a copy that holds its own lock but keeps no folder behind", async () => {
    const tools = service([driver({ lockFolder: folder })]);
    expect(await tools.run("pandoc", "remove", () => undefined)).toMatchObject({ ok: true });
    expect(await readdir(dir)).not.toContain("pandoc");
  });

  it("tests the copy in use and reports a failure with its output", async () => {
    expect(await service([driver()]).run("pandoc", "test", () => undefined)).toEqual({ ok: true, text: "Pandoc works: pandoc 3.1.9" });
    const failing = service([driver()], { run: async () => ({ code: 1, output: "licence expired" }) });
    expect(await failing.run("pandoc", "test", () => undefined)).toMatchObject({ ok: false, text: expect.stringContaining("licence expired") });
  });
});

describe("caches", () => {
  it("counts a hard-linked file once, as micromamba links its package cache into the environment", async () => {
    const copy = join(dir, "r");
    await mkdir(join(copy, "root", "pkgs"), { recursive: true });
    await mkdir(join(copy, "env"), { recursive: true });
    await writeFile(join(copy, "root", "pkgs", "lib.dylib"), "1234567890");
    await link(join(copy, "root", "pkgs", "lib.dylib"), join(copy, "env", "lib.dylib"));
    await writeFile(join(copy, "env", "own.txt"), "123");
    expect(await measureFolder(copy)).toBe(13);
  });

  it("measures and clears a cache but never the user's words.txt", async () => {
    const cache = join(dir, "dictionaries");
    await mkdir(join(cache, "de"), { recursive: true });
    await writeFile(join(cache, "de", "de.dic"), "12345");
    await writeFile(join(cache, "de", "words.txt"), "mine");
    expect(await measureFolder(cache, ["words.txt"])).toBe(5);
    const tools = service([], { caches: () => [{ id: "dictionaries", label: "Dictionaries", description: "", path: cache, keep: ["words.txt"] }] });
    expect((await tools.caches())[0]?.bytes).toBe(5);
    await tools.clearCache("all");
    expect(await readdir(join(cache, "de"))).toEqual(["words.txt"]);
  });

  it("clearFolder removes emptied folders but keeps the root", async () => {
    await mkdir(join(dir, "c", "a", "b"), { recursive: true });
    await writeFile(join(dir, "c", "a", "b", "f"), "1");
    await clearFolder(join(dir, "c"));
    expect(await readdir(join(dir, "c"))).toEqual([]);
  });
});

describe("port host", () => {
  it("reports the running action, then its outcome, then the rows read again", async () => {
    const states: ToolsState[] = [];
    let finish: () => void = () => undefined;
    const port = createToolsPortHost({
      toolsDir: dir, status: async () => [], caches: async () => [], setPreference: async () => undefined, clearCache: async () => undefined,
      run: (_id, _action, onProgress) => new Promise((resolve) => { onProgress("Downloading", 0.5); finish = () => resolve({ ok: true, text: "Installed" }); }),
    });
    port.watch((state) => states.push(state));
    const running = port.run("pandoc", "install");
    expect(states.at(-1)?.activity.pandoc).toEqual({ state: "running", action: "install", message: "Downloading", fraction: 0.5 });
    finish();
    await running;
    expect(states.at(-1)?.activity.pandoc).toEqual({ state: "done", action: "install", ok: true, text: "Installed" });
  });
});
