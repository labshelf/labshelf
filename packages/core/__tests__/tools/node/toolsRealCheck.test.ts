// Tests the fixes from the real-machine check of the Tools settings: LabShelf's R in a folder without whitespace, R's Test through micromamba run,
// pix2tex's Test on a TeX-rendered sample read loosely, and the Wolfram row's product name and kernel version.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ILogger } from "../../../src/ports/index.js";
import { createManagedRProvider, launchRscript, managedRFolder, managedRPaths, type ManagedRProvider } from "../../../src/qmd/compute/node/managedR.js";
import { wolframProduct, wolframVersion } from "../../../src/qmd/compute/node/locateTool.js";
import { R_PIN } from "../../../src/qmd/compute/rPin.js";
import { readsAsSample, samplePng } from "../../../src/tools/node/samplePng.js";
import { createToolDrivers, type ToolProviders } from "../../../src/tools/node/toolDrivers.js";
import { checkWolframLicence, type LibraryRun } from "../../../src/tools/node/toolLibraries.js";
import { createToolsService } from "../../../src/tools/node/toolsService.js";

const logger: ILogger = { log: async () => undefined, error: async () => undefined };
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "tools-realcheck-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

function providers(r: ManagedRProvider | undefined): ToolProviders {
  return {
    tex: {}, python: {}, pandoc: { offer: () => undefined }, chromium: {},
    pix2tex: { status: async () => "installed", pythonPath: () => "/p/python", weightsDir: () => "/p/weights" },
    ...(r ? { r } : {}),
  } as never;
}

describe("LabShelf R's folder", () => {
  it("moves out of a tools folder with whitespace on macOS and Linux, and stays put on Windows", () => {
    expect(managedRFolder("/Users/a/Library/Application Support/LabShelf", "darwin", "/Users/a")).toBe("/Users/a/Library/LabShelf/r");
    expect(managedRFolder("/Users/a/tools", "darwin", "/Users/a")).toBe("/Users/a/tools/r");
    expect(managedRFolder("/home/a/.local/share/LabShelf", "linux", "/home/a")).toBe("/home/a/.local/share/LabShelf/r");
    expect(managedRFolder("/home/a/My Tools", "linux", "/home/a")).toBe("/home/a/.labshelf/r");
    expect(managedRFolder("/w/App Data/LabShelf", "win32", "/w")).toBe(join("/w/App Data/LabShelf", "r"));
    expect(managedRPaths("/Users/a/Library/Application Support/LabShelf", "darwin", "/Users/a").env).toBe("/Users/a/Library/LabShelf/r/env");
  });

  it("refuses to install when even the fallback folder has whitespace, with a clear message", async () => {
    const provider = createManagedRProvider({ toolsDir: join(dir, "Application Support"), homeDir: join(dir, "John Doe"), platform: "darwin", arch: "arm64", logger, fetchImpl: fetch });
    expect(provider.paths.folder).toBe(join(dir, "John Doe", "Library", "LabShelf", "r"));
    expect(provider.installable()).toBe(false);
    expect(provider.unavailable()).toMatch(/space/);
    await expect(provider.install()).rejects.toThrow(/space/);
  });

  it("shows, tests and versions the moved copy through micromamba run, under the lock in its own folder", async () => {
    const toolsDir = join(dir, "Application Support", "LabShelf");
    const provider = createManagedRProvider({ toolsDir, homeDir: dir, platform: "darwin", arch: "arm64", logger, fetchImpl: fetch });
    const { paths } = provider;
    expect(paths.folder).toBe(join(dir, "Library", "LabShelf", "r"));
    await mkdir(join(paths.env, "bin"), { recursive: true });
    await writeFile(paths.rscript, "");
    await writeFile(paths.micromamba, "");
    await writeFile(paths.pinFile, JSON.stringify({ micromamba: R_PIN.micromamba, rBase: R_PIN.rBase }));
    const driver = createToolDrivers({ toolsDir, env: { PATH: join(dir, "none") }, platform: "darwin", homeDir: dir, providers: providers(provider) })
      .find((candidate) => candidate.id === "r")!;
    expect(driver.lockFolder).toBe(paths.folder);
    expect(await driver.labshelf()).toMatchObject({ installed: true, folder: paths.folder, path: paths.rscript, version: R_PIN.rBase });
    const run = ["run", "-p", paths.env, "-r", paths.root, "Rscript"];
    expect(driver.test(paths.rscript)).toEqual({ executable: paths.micromamba, args: [...run, "-e", "cat(1+1)"], expect: "2" });
    expect(driver.versionCommand(paths.rscript)).toEqual({ executable: paths.micromamba, args: [...run, "--version"] });
    expect(launchRscript(paths.rscript, ["x"], "darwin")).toEqual({ command: paths.micromamba, args: [...run, "x"] });
    expect(driver.test("/usr/bin/Rscript")).toEqual({ executable: "/usr/bin/Rscript", args: ["-e", "cat(1+1)"], expect: "2" });
  });

  it("reads micromamba 2.x's `list --json` object, so conda packages show as conda and are removed with micromamba", async () => {
    const provider0 = createManagedRProvider({ toolsDir: dir, homeDir: dir, platform: "linux", arch: "x64", logger, fetchImpl: fetch });
    const { paths } = provider0;
    await mkdir(join(paths.env, "bin"), { recursive: true });
    await writeFile(paths.pinFile, JSON.stringify({ micromamba: R_PIN.micromamba, rBase: R_PIN.rBase }));
    const calls: string[][] = [];
    const list = JSON.stringify({ log_history: [], packages: [{ name: "r-base", version: "4.5.3" }, { name: "r-jsonlite", version: "2.0.0" }] });
    const provider = createManagedRProvider({
      toolsDir: dir, homeDir: dir, platform: "linux", arch: "x64", logger, fetchImpl: fetch,
      run: async (_executable, args) => { calls.push(args); return args[0] === "list" ? { code: 0, output: list } : { code: 0, output: "jsonlite\t2.0.0\n" }; },
    });
    expect(await provider.libraries()).toEqual([{ name: "jsonlite", version: "2.0.0", origin: "conda" }]);
    await provider.removeLibrary("jsonlite");
    expect(calls[calls.length - 1]).toEqual(expect.arrayContaining(["remove", "r-jsonlite"]));
  });

  it("pins r-base to a 4.5 release, for which conda-forge builds its r-* packages", () => {
    expect(R_PIN.rBase).toMatch(/^4\.5\.\d+$/);
  });
});

describe("pix2tex's Test", () => {
  it("carries a small PNG rendered by TeX", () => {
    const png = samplePng();
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBeGreaterThan(100);
    expect(png.length).toBeLessThan(2_000);
  });

  it("reads the sample loosely: spacing and braces do not matter, other symbols do", () => {
    expect(readsAsSample("x+1=2")).toBe(true);
    expect(readsAsSample("{x} + 1 = {2}")).toBe(true);
    expect(readsAsSample("x+1\\,=\\,2")).toBe(true);
    expect(readsAsSample("\\scriptstyle x\\times1^{n}\\,2")).toBe(false);
    expect(readsAsSample("x+7=2")).toBe(false);
  });

  async function testWith(output: string) {
    const run: LibraryRun = async () => ({ code: 0, output });
    const driver = createToolDrivers({ toolsDir: dir, env: {}, platform: "darwin", homeDir: dir, providers: providers(undefined), run })
      .find((candidate) => candidate.id === "pix2tex")!;
    return driver.customTest!("/p/python");
  }

  it("is OK when the sample reads as x+1=2, and a warning when pix2tex runs but reads it otherwise", async () => {
    expect(await testWith("loading\nx + 1 = 2\n")).toEqual({ ok: true, text: 'pix2tex works: it read the sample "x+1=2" as x + 1 = 2' });
    expect(await testWith("\\scriptstyle x\\times1^{n}\\,2\n")).toEqual({
      ok: true, warning: true, text: 'pix2tex works, but read the sample "x+1=2" as \\scriptstyle x\\times1^{n}\\,2',
    });
  });
});

describe("the Wolfram row", () => {
  it("names the product from the path", () => {
    expect(wolframProduct("/Applications/Wolfram.app/Contents/MacOS/wolframscript")).toBe("Wolfram");
    expect(wolframProduct("/Applications/Mathematica.app/Contents/MacOS/wolframscript")).toBe("Mathematica");
    expect(wolframProduct("/Applications/Wolfram Engine.app/Contents/Resources/Wolfram Player.app/Contents/MacOS/wolframscript")).toBe("Wolfram Engine");
    expect(wolframProduct("/usr/local/Wolfram/WolframEngine/14.1/Executables/wolframscript")).toBe("Wolfram Engine");
    expect(wolframProduct("C:\\Program Files\\Wolfram Research\\Mathematica\\14.0\\wolframscript.exe")).toBe("Mathematica");
    expect(wolframProduct("/usr/local/bin/wolframscript")).toBe("Wolfram Engine");
  });

  it("reads the kernel version from the app's Info.plist on macOS and from the version folder elsewhere", async () => {
    const app = join(dir, "Wolfram.app");
    await mkdir(join(app, "Contents", "MacOS"), { recursive: true });
    await writeFile(join(app, "Contents", "Info.plist"), "<plist><dict><key>CFBundleName</key><string>Wolfram</string>\n<key>CFBundleShortVersionString</key>\n\t<string>14.3.0</string></dict></plist>");
    const script = join(app, "Contents", "MacOS", "wolframscript");
    await writeFile(script, "");
    expect(await wolframVersion(script, "darwin")).toBe("14.3.0");
    expect(await wolframVersion("/usr/local/Wolfram/Mathematica/14.1/Executables/wolframscript", "linux")).toBe("14.1");
    expect(await wolframVersion("C:\\Program Files\\Wolfram Research\\Wolfram\\14.2\\wolframscript.exe", "win32")).toBe("14.2");
    expect(await wolframVersion("/usr/local/bin/wolframscript", "linux")).toBeUndefined();
  });

  it("shows that version in the row, falling back to wolframscript's", async () => {
    const app = join(dir, "Mathematica.app");
    await mkdir(join(app, "Contents", "MacOS"), { recursive: true });
    await writeFile(join(app, "Contents", "Info.plist"), "<key>CFBundleShortVersionString</key><string>14.1.0</string>");
    const script = join(app, "Contents", "MacOS", "wolframscript");
    await writeFile(script, "");
    const drivers = createToolDrivers({ toolsDir: dir, env: {}, platform: "darwin", homeDir: dir, providers: providers(undefined) }).filter((driver) => driver.id === "wolfram");
    const run = async () => ({ code: 0, output: "WolframScript 1.10.0" });
    const row = async (path: string) => (await createToolsService({ toolsDir: dir, drivers, logger, run, overrides: () => ({ wolfram: path }) }).status())[0]!;
    expect((await row(script)).system).toEqual({ path: script, version: "14.1.0" });
    expect((await row("/usr/local/bin/wolframscript")).system).toEqual({ path: "/usr/local/bin/wolframscript", version: "1.10.0" });
  });

  it("names the product in the licence message", async () => {
    const run: LibraryRun = async () => ({ code: 0, output: "L1234\t1\t1\n" });
    expect(await checkWolframLicence(run, "/k", "Mathematica")).toEqual({ ok: true, text: "Mathematica is activated." });
    const off: LibraryRun = async () => ({ code: 1, output: "" });
    expect((await checkWolframLicence(off, "/k", "Wolfram")).text).toBe("Wolfram is not activated. Use Activate to sign in with your Wolfram ID.");
  });
});
