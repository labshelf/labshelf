// Tests wave 2 of the Tools settings on Node: LabShelf's R (libraries with the CRAN fallback, strict names, the micromamba run launch), pip and system R
// libraries, the Wolfram licence, Activate with and without a terminal, and the strict choice of copy for cells and TeX builds.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeToolPreference } from "../../../src/latex/node/toolPreferences.js";
import type { ILogger } from "../../../src/ports/index.js";
import { createManagedRProvider, launchRscript, managedRPaths, R_PIN_FILE, type RRun } from "../../../src/qmd/compute/node/managedR.js";
import { locatePreferredTool } from "../../../src/qmd/compute/node/locateTool.js";
import { createNodeCellRunner } from "../../../src/qmd/compute/node/nodeCellRunner.js";
import { R_PIN } from "../../../src/qmd/compute/rPin.js";
import { isLicenceActive, parsePipList, systemRCode } from "../../../src/tools/node/toolLibraries.js";
import type { ToolDriver } from "../../../src/tools/node/toolDrivers.js";
import { createToolsService } from "../../../src/tools/node/toolsService.js";
import { ensureToolchain } from "../../../src/writing/build/node/buildProject.js";
import { createToolsPortHost } from "../../../src/tools/toolsPortHost.js";
import type { ToolsState } from "../../../src/tools/toolsModel.js";
import type { CellLanguage } from "../../../src/qmd/compute/cellLanguage.js";

const logger: ILogger = { log: async () => undefined, error: async () => undefined };
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "tools-wave2-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function installFakeR(toolsDir: string, platform: NodeJS.Platform = "linux"): Promise<string> {
  const paths = managedRPaths(toolsDir, platform);
  await mkdir(join(paths.env, "bin"), { recursive: true });
  await writeFile(paths.rscript, "");
  await writeFile(paths.micromamba, "");
  await writeFile(paths.pinFile, JSON.stringify({ micromamba: R_PIN.micromamba, rBase: R_PIN.rBase }));
  return paths.rscript;
}

describe("LabShelf R", () => {
  it("reads as installed from its pin and runs Rscript through micromamba run", async () => {
    const rscript = await installFakeR(dir);
    const provider = createManagedRProvider({ toolsDir: dir, platform: "linux", arch: "x64", logger, fetchImpl: fetch });
    expect(await provider.status()).toEqual({ installed: true, version: R_PIN.rBase });
    expect(provider.installable()).toBe(true);
    const paths = managedRPaths(dir, "linux");
    expect(launchRscript(rscript, ["--vanilla", "driver.R"], "linux")).toEqual({
      command: paths.micromamba, args: ["run", "-p", paths.env, "-r", paths.root, "Rscript", "--vanilla", "driver.R"],
    });
    expect(launchRscript("/usr/bin/Rscript", ["x"])).toEqual({ command: "/usr/bin/Rscript", args: ["x"] });
  });

  it("installs from conda-forge, falls back to CRAN when conda-forge has no package, and refuses names that are not package names", async () => {
    await installFakeR(dir);
    const calls: string[][] = [];
    const run: RRun = async (_executable, args) => {
      calls.push(args);
      if (args[0] === "install" && args.includes("r-ggplot2")) return { code: 0, output: "" };
      if (args[0] === "install") return { code: 1, output: "error    libmamba Could not solve for environment specs\n  nothing provides requested r-mypkg" };
      return { code: 0, output: "" };
    };
    const provider = createManagedRProvider({ toolsDir: dir, platform: "linux", arch: "x64", logger, fetchImpl: fetch, run });
    await provider.installLibrary("ggplot2");
    expect(calls[0]).toEqual(expect.arrayContaining(["install", "-y", "--no-rc", "-c", "conda-forge", "--override-channels", "r-ggplot2"]));
    await provider.installLibrary("MyPkg");
    const fallback = calls[calls.length - 1]!;
    expect(fallback.slice(0, 1)).toEqual(["run"]);
    expect(fallback.join(" ")).toContain('install.packages("MyPkg"');
    expect(fallback.join(" ")).toContain('type = "source"');
    await expect(provider.installLibrary("x; rm -rf ~")).rejects.toThrow("not a package name");
    await expect(provider.installLibrary("--force")).rejects.toThrow("not a package name");
  });

  it("falls back to CRAN on micromamba 2.10's real answer for a package conda-forge lacks", async () => {
    await installFakeR(dir);
    const calls: string[][] = [];
    const run: RRun = async (_executable, args) => {
      calls.push(args);
      if (args[0] === "install") {
        return {
          code: 1,
          output: "error    libmamba Could not solve for environment specs\n    The following package could not be installed\n"
            + "    └─ r-fortunes =* * does not exist (perhaps a typo or a missing channel).\ncritical libmamba Could not solve for environment specs",
        };
      }
      return { code: 0, output: "" };
    };
    const provider = createManagedRProvider({ toolsDir: dir, platform: "linux", arch: "x64", logger, fetchImpl: fetch, run });
    await provider.installLibrary("fortunes");
    expect(calls[calls.length - 1]!.join(" ")).toContain('install.packages("fortunes"');
  });

  it("keeps the pinned r-base on a conda install, and builds from CRAN when conda-forge has no build for that R", async () => {
    await installFakeR(dir);
    const calls: string[][] = [];
    const run: RRun = async (_executable, args) => {
      calls.push(args);
      if (args[0] === "install") {
        return {
          code: 1,
          output: "error    libmamba Could not solve for environment specs\n    The following packages are incompatible\n"
            + "    ├─ r-base =4.6.2 * is requested and can be installed;\n    └─ r-jsonlite =* * is not installable because there are no viable options\n"
            + "       ├─ r-jsonlite 2.0.0 would require\n       │  └─ r-base >=4.5,<4.6.0a0 *, which conflicts with any installable versions previously reported;\n"
            + "critical libmamba Could not solve for environment specs",
        };
      }
      return { code: 0, output: "" };
    };
    const provider = createManagedRProvider({ toolsDir: dir, platform: "linux", arch: "x64", logger, fetchImpl: fetch, run });
    await provider.installLibrary("jsonlite");
    expect(calls[0]).toEqual(expect.arrayContaining(["install", "r-jsonlite", `r-base=${R_PIN.rBase}`]));
    expect(calls[calls.length - 1]!.join(" ")).toContain('install.packages("jsonlite"');
  });

  it("runs micromamba without CONDARC and MAMBARC, which make --no-rc abort", async () => {
    await installFakeR(dir);
    const envs: (NodeJS.ProcessEnv | undefined)[] = [];
    const run: RRun = async (_executable, _args, options) => {
      envs.push(options.env);
      return { code: 0, output: "[]" };
    };
    const saved = { CONDARC: process.env["CONDARC"], MAMBARC: process.env["MAMBARC"] };
    process.env["CONDARC"] = "/somewhere/condarc";
    process.env["MAMBARC"] = "/somewhere/mambarc";
    try {
      const provider = createManagedRProvider({ toolsDir: dir, platform: "linux", arch: "x64", logger, fetchImpl: fetch, run });
      await provider.installLibrary("jsonlite");
      await provider.libraries();
    } finally {
      for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
    expect(envs.length).toBeGreaterThan(1);
    for (const env of envs) {
      expect(env).toBeDefined();
      expect(env!["CONDARC"]).toBeUndefined();
      expect(env!["MAMBARC"]).toBeUndefined();
      expect(env!["PATH"]).toBe(process.env["PATH"]);
    }
  });

  it("lists R packages with their origin", async () => {
    await installFakeR(dir);
    const run: RRun = async (_executable, args) => args[0] === "list"
      ? { code: 0, output: JSON.stringify([{ name: "r-base", version: "4.6.2" }, { name: "r-data.table", version: "1.16" }, { name: "zlib", version: "1" }]) }
      : { code: 0, output: "data.table\t1.16\nmypkg\t0.1\n" };
    const provider = createManagedRProvider({ toolsDir: dir, platform: "linux", arch: "x64", logger, fetchImpl: fetch, run });
    expect(await provider.libraries()).toEqual([
      { name: "data.table", version: "1.16", origin: "conda" }, { name: "mypkg", version: "0.1", origin: "R" },
    ]);
  });
});

describe("library helpers", () => {
  it("parses pip's JSON with a notice after it", () => {
    expect(parsePipList('[{"name": "numpy", "version": "2.1.0"}]\n[notice] A new release of pip is available\n')).toEqual([{ name: "numpy", version: "2.1.0" }]);
  });

  it("writes the system R change into the user library and rejects unsafe names", () => {
    expect(systemRCode("install", "zoo")).toContain("R_LIBS_USER");
    expect(systemRCode("install", "zoo")).toContain("dir.create(lib, recursive = TRUE");
    expect(systemRCode("remove", "zoo")).toContain('remove.packages("zoo", lib = lib)');
    expect(() => systemRCode("install", 'zoo"); system("x')).toThrow();
  });

  it("reads a Wolfram licence as active only with a nonzero count and exit 0", () => {
    expect(isLicenceActive(0, "L1234-5678\t1\t1\n")).toBe(true);
    expect(isLicenceActive(1, "0\t0\t0\n")).toBe(false);
    expect(isLicenceActive(0, "L1\t0\t0\n")).toBe(false);
  });
});

function wolframDriver(overrides: Partial<ToolDriver> = {}): ToolDriver {
  return {
    id: "wolfram", name: "Wolfram", choice: false, capabilities: { guide: "wolframEngine" },
    system: async () => "/opt/Wolfram Engine/wolframscript",
    versionCommand: (program) => ({ executable: program, args: ["-version"] }),
    labshelf: async () => ({ installed: false, installable: false }),
    test: (program) => ({ executable: program, args: ["-code", "1+1"] }),
    extraActions: async (systemPath) => (systemPath ? ["activate", "checkLicence"] : []),
    runExtra: async (action) => (action === "checkLicence" ? "The Wolfram Engine is activated." : undefined),
    activateCommand: (program) => ({ executable: program, args: ["-activate"] }),
    ...overrides,
  };
}

describe("Wolfram activation", () => {
  const run = async () => ({ code: 0, output: "14.1" });
  it("offers Activate and Check licence once found; Activate opens a terminal, or says what to run without one", async () => {
    const opened: unknown[] = [];
    const withTerminal = createToolsService({ toolsDir: dir, drivers: [wolframDriver()], logger, run, openTerminal: async (...args) => { opened.push(args); } });
    expect((await withTerminal.status())[0]?.actions).toEqual(expect.arrayContaining(["activate", "checkLicence"]));
    expect(await withTerminal.run("wolfram", "activate", () => undefined)).toMatchObject({ ok: true });
    expect(opened).toEqual([["Activate Wolfram", "/opt/Wolfram Engine/wolframscript", ["-activate"]]]);
    const without = createToolsService({ toolsDir: dir, drivers: [wolframDriver()], logger, run });
    expect((await without.run("wolfram", "activate", () => undefined)).text).toContain('"/opt/Wolfram Engine/wolframscript" -activate');
    expect(await without.run("wolfram", "checkLicence", () => undefined)).toEqual({ ok: true, text: "The Wolfram Engine is activated." });
  });

  it("uses a custom test when the driver has one", async () => {
    const service = createToolsService({ toolsDir: dir, drivers: [wolframDriver({ customTest: async () => ({ ok: false, text: "not activated" }) })], logger, run });
    expect(await service.run("wolfram", "test", () => undefined)).toEqual({ ok: false, text: "not activated" });
  });
});

describe("libraries through the service and the port", () => {
  it("lists the copy in use and reports a change with the new list", async () => {
    const changes: unknown[] = [];
    const driver = wolframDriver({
      id: "python", name: "Python", choice: true, capabilities: { libraries: true },
      libraries: {
        list: async (source, program) => ({ source, libraries: [{ name: program, version: "1" }], canChange: source === "labshelf" }),
        change: async (...args) => { changes.push(args.slice(0, 4)); },
      },
    });
    const service = createToolsService({ toolsDir: dir, drivers: [driver], logger, run: async () => ({ code: 0, output: "3.12" }) });
    const port = createToolsPortHost({ ...service, toolsDir: dir });
    let last: ToolsState | undefined;
    port.watch((state) => { last = state; });
    await port.listLibraries("python");
    expect(last?.libraries?.python).toMatchObject({ source: "system", canChange: false });
    await port.changeLibrary("python", "install", "numpy");
    expect(changes).toEqual([["system", "/opt/Wolfram Engine/wolframscript", "install", "numpy"]]);
    expect(last?.activity.python).toMatchObject({ state: "done", action: "installLibrary", ok: true });
  });
});

describe("strict choice", () => {
  it("never falls back: System without a system copy, and LabShelf R not installed, say so", async () => {
    await writeToolPreference(dir, "python", "system");
    await writeToolPreference(dir, "r", "labshelf");
    const env = { PATH: join(dir, "empty") };
    expect(await locatePreferredTool("python", { toolsDir: dir, env, platform: "linux" })).toEqual({
      unmet: "system", message: "Python: the system copy is chosen but none was found. Change it in Settings > Tools.",
    });
    expect(await locatePreferredTool("Rscript", { toolsDir: dir, env, platform: "linux" })).toMatchObject({ unmet: "labshelf" });
    const rscript = await installFakeR(dir);
    expect(await locatePreferredTool("Rscript", { toolsDir: dir, env, platform: "linux" })).toBe(rscript);
  });

  it("fails the cell with the message instead of running the managed Python", async () => {
    let managedAsked = false;
    const runner = createNodeCellRunner({
      python: { status: async () => { managedAsked = true; return { state: "installed", version: "3.12", sympy: "1" }; }, install: async () => ({ state: "missing" }), pythonPath: () => "/managed/python" },
      drivers: { python: "d.py", mathematica: "d.wl", r: "d.R" },
      locate: async () => ({ unmet: "system", message: "Python: the system copy is chosen but none was found. Change it in Settings > Tools." }),
    });
    const result = await runner.run({ code: "1", language: "python" as CellLanguage, noteKey: "n" }, { cwd: dir, signal: new AbortController().signal, timeoutMs: 1000 });
    expect(result).toMatchObject({ status: "error", error: expect.stringContaining("Settings > Tools") });
    expect(managedAsked).toBe(false);
    await runner.dispose();
  });

  it("does not offer a LabShelf TeX under System", async () => {
    let asked = false;
    const result = await ensureToolchain({ kind: "ready", folder: dir, settings: {} } as never, {
      logger,
      prompt: { chooseInstall: async () => { asked = true; return undefined; } } as never,
      tex: { resolve: async () => "missing", preference: async () => "system" } as never,
    });
    expect(result).toEqual({ status: "toolchain-missing", reason: "choice-unmet", message: "TeX: the system copy is chosen but none was found. Change it in Settings > Tools." });
    expect(asked).toBe(false);
  });
});
