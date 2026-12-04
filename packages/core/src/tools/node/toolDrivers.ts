// One driver per tool of the Tools settings, over the providers that already find and install each one: where the system copy is, what LabShelf's copy is,
// how to install, test and remove it, its libraries, and the Wolfram Engine's guided activation. The service turns them into rows.
import * as os from "node:os";
import { dirname, join } from "node:path";
import { promises as fs } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";

import type { ChromiumCandidate } from "../../decks/node/findChromium.js";
import { findChromium } from "../../decks/node/findChromium.js";
import type { ManagedChromiumProvider } from "../../decks/node/managedChromium.js";
import type { Pix2texProvider } from "../../equations/node/installPix2tex.js";
import { createTlmgr, findExecutable, findManagedTex, runCancellable, type ManagedTexProvider } from "../../latex/node/index.js";
import { createSystemTexProvider } from "../../latex/node/systemTex.js";
import type { ILogger } from "../../ports/index.js";
import { kernelBeside, locateSystemTool, wolframProduct, wolframVersion } from "../../qmd/compute/node/locateTool.js";
import type { PythonProvider } from "../../qmd/compute/node/managedPython.js";
import { launchRscript, R_LIST_PACKAGES, parseRPackageLines, type ManagedRProvider } from "../../qmd/compute/node/managedR.js";
import type { PandocProvider } from "../../writing/project/node/managedPandoc.js";
import type { ToolAction, ToolCapabilities, ToolId, ToolLabShelfCopy, ToolLibraryList, ToolSource } from "../toolsModel.js";
import { readsAsSample, SAMPLE_LATEX, samplePng } from "./samplePng.js";
import { changePipPackage, changeSystemRPackage, checkWolframLicence, listPipPackages, type LibraryRun } from "./toolLibraries.js";

export type ToolProgress = (message: string, fraction?: number) => void;

/** A trivial run that proves a copy works: the arguments, and the text its output must contain. */
export interface ToolTest { executable: string; args: string[]; expect?: string }

/** How an action that is more than a run ended; `warning` marks one that worked with a caveat (pix2tex misread its sample). */
export interface ToolOutcome { ok: boolean; text: string; warning?: boolean }

/** The libraries of a row, for the copy in use: `program` is that copy's program. */
export interface ToolLibraries {
  list(source: ToolSource, program: string): Promise<ToolLibraryList>;
  /** Absent when no copy's libraries can change here (TeX). */
  change?(source: ToolSource, program: string, change: "install" | "remove", name: string, onProgress: ToolProgress): Promise<void>;
}

export interface ToolDriver {
  id: ToolId;
  name: string;
  /** False for pix2tex, which runs only from its own environment. */
  choice: boolean;
  downloadUrl?: string;
  pathSetting?: string;
  capabilities?: ToolCapabilities;
  /** The system copy's program, or undefined when none is found. */
  system(override: string | undefined): Promise<string | undefined>;
  /** The program and arguments that print the system copy's version. */
  versionCommand(program: string): { executable: string; args: string[] };
  /** The system copy's version read without running it (Wolfram's kernel version); undefined falls back to versionCommand. */
  systemVersion?(program: string): Promise<string | undefined>;
  labshelf(): Promise<ToolLabShelfCopy>;
  /** The folder whose `.lock` guards LabShelf's copy. */
  lockFolder?: string;
  install?(onProgress: ToolProgress): Promise<void>;
  /** Reinstalls in place when the provider can; otherwise the service removes, then installs. */
  reinstall?(onProgress: ToolProgress): Promise<void>;
  /** Extra actions that apply now, beyond install, reinstall, remove, test and reveal; `systemPath` is the system copy when found. */
  extraActions?(systemPath?: string): Promise<ToolAction[]>;
  /** Runs an extra action on `program`, the copy in use; resolves with the text to show, throws when it fails. */
  runExtra?(action: ToolAction, onProgress: ToolProgress, program?: string): Promise<string | void>;
  test(program: string): ToolTest;
  /** A test that is more than one run (Wolfram's licence then 1+1, pix2tex on a sample image); replaces `test` when present. */
  customTest?(program: string): Promise<ToolOutcome>;
  /** The program a terminal runs for a sign-in the user completes there (wolframscript's activation). */
  activateCommand?(program: string): { executable: string; args: string[] };
  libraries?: ToolLibraries;
  /** One more line for the row. */
  detail?(): Promise<string | undefined>;
}

export interface ToolProviders {
  tex: ManagedTexProvider;
  python: PythonProvider;
  pandoc: PandocProvider;
  chromium: ManagedChromiumProvider;
  pix2tex: Pix2texProvider;
  /** LabShelf's R; without it R is detect-only. */
  r?: ManagedRProvider;
}

export interface ToolDriverOptions {
  toolsDir: string;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  homeDir?: string;
  providers: ToolProviders;
  logger?: ILogger;
  /** Runs library commands and the Wolfram and pix2tex tests; tests inject a fake. */
  run?: LibraryRun;
}

const exe = (platform: NodeJS.Platform, name: string): string => (platform === "win32" ? `${name}.exe` : name);
const fraction = (onProgress: ToolProgress, label: string) => (value: number | null): void => onProgress(label, value ?? undefined);
const versionFlag = (flag: string) => (program: string) => ({ executable: program, args: [flag] });
const defaultRun: LibraryRun = (executable, args, { timeoutMs, onOutput }) =>
  runCancellable(executable, args, os.tmpdir(), new AbortController().signal, { timeoutMs, ...(onOutput ? { onOutput } : {}) });
const runOf = (options: ToolDriverOptions): LibraryRun => options.run ?? defaultRun;
const silentLogger: ILogger = { log: async () => undefined, error: async () => undefined };

/** TeX: the count of installed packages from tlmgr beside latexmk; missing ones keep installing during a build. */
function texLibraries(options: ToolDriverOptions): ToolLibraries {
  return {
    async list(source, latexmk) {
      const names = await createTlmgr(dirname(latexmk), options.logger ?? silentLogger).listInstalled();
      return { source, libraries: [], count: names.length, canChange: false, note: "Missing packages install on demand during a build." };
    },
  };
}

/** Python: pip in LabShelf's environment; a system Python is listed only. */
function pythonLibraries(options: ToolDriverOptions): ToolLibraries {
  const run = runOf(options);
  return {
    async list(source, python) {
      const libraries = await listPipPackages(run, python);
      return source === "labshelf" ? { source, libraries, canChange: true } : { source, libraries, canChange: false, note: "Managed outside LabShelf." };
    },
    async change(source, python, change, name, onProgress) {
      if (source !== "labshelf") throw new Error("The system Python's libraries are managed outside LabShelf.");
      await changePipPackage(run, python, change, name, onProgress);
    },
  };
}

const SYSTEM_R_NOTE = "Installs and removes change your own R's user library (R_LIBS_USER).";

/** R: conda-forge (else CRAN) in LabShelf's environment, the user library in a system R. */
function rLibraries(options: ToolDriverOptions): ToolLibraries {
  const run = runOf(options);
  const managed = options.providers.r;
  return {
    async list(source, rscript) {
      if (source === "labshelf") {
        if (!managed) throw new Error("LabShelf's R is not available here.");
        return { source, libraries: await managed.libraries(), canChange: true };
      }
      const outcome = await run(rscript, ["--vanilla", "-e", R_LIST_PACKAGES], { timeoutMs: 60_000 });
      if (outcome.code !== 0) throw new Error(`Listing R packages failed: ${outcome.output.trim().slice(-300)}`);
      return { source, libraries: parseRPackageLines(outcome.output), canChange: true, note: SYSTEM_R_NOTE };
    },
    async change(source, rscript, change, name, onProgress) {
      if (source === "labshelf") {
        if (!managed) throw new Error("LabShelf's R is not available here.");
        if (change === "install") await managed.installLibrary(name, onProgress); else await managed.removeLibrary(name);
        return;
      }
      await changeSystemRPackage(run, rscript, change, name, onProgress);
    },
  };
}

function texDriver(options: ToolDriverOptions): ToolDriver {
  const { tex } = options.providers;
  const texRoot = join(options.toolsDir, "tex");
  const system = createSystemTexProvider({ env: options.env });
  const binOf = (latexmk: string): string => dirname(latexmk);
  return {
    id: "tex", name: "TeX", choice: true, downloadUrl: "https://www.tug.org/texlive/", lockFolder: texRoot,
    capabilities: { libraries: true }, libraries: texLibraries(options),
    async system() {
      const found = await system.resolve("pdflatex");
      return found === "missing" ? undefined : found.executable;
    },
    versionCommand: (latexmk) => ({ executable: join(binOf(latexmk), exe(options.platform, "tex")), args: ["--version"] }),
    async labshelf() {
      const managed = await findManagedTex(texRoot);
      const base = { installable: true, folder: texRoot };
      if (!managed) return { ...base, installed: false };
      const name = managed.kind === "texlive" ? "TeX Live" : "TinyTeX";
      return { ...base, installed: true, path: join(managed.binDir, exe(options.platform, "latexmk")), version: `${name} ${managed.year ?? ""}`.trim() };
    },
    install: async (onProgress) => { await tex.install("tinytex", fraction(onProgress, "Installing TinyTeX")); },
    async reinstall(onProgress) {
      const managed = await findManagedTex(texRoot);
      await tex.install(managed?.kind ?? "tinytex", fraction(onProgress, "Reinstalling TeX"));
    },
    async extraActions() {
      const managed = await findManagedTex(texRoot);
      if (managed?.kind !== "tinytex") return [];
      const status = await tex.status();
      return status.source === "tinytex" && status.complete ? ["installTexLive"] : ["installAllPackages", "installTexLive"];
    },
    async runExtra(action, onProgress) {
      if (action === "installAllPackages") await tex.installAllPackages(fraction(onProgress, "Installing every package"));
      if (action === "installTexLive") await tex.install("texlive", fraction(onProgress, "Installing TeX Live"));
    },
    test: (latexmk) => ({ executable: join(binOf(latexmk), exe(options.platform, "kpsewhich")), args: ["article.cls"], expect: "article.cls" }),
    async detail() {
      const managed = await findManagedTex(texRoot);
      if (managed?.kind !== "tinytex") return undefined;
      const status = await tex.status();
      if (status.source !== "tinytex") return undefined;
      return status.complete ? "TinyTeX with every package" : "TinyTeX with the basic packages; missing ones install during a build";
    },
  };
}

function pythonDriver(options: ToolDriverOptions): ToolDriver {
  const { python } = options.providers;
  const folder = join(options.toolsDir, "python");
  return {
    id: "python", name: "Python", choice: true, downloadUrl: "https://www.python.org/downloads/", pathSetting: "cells.pythonPath", lockFolder: folder,
    capabilities: { libraries: true },
    system: (override) => (override ? Promise.resolve(override) : locateSystemTool("python", { env: options.env, platform: options.platform })),
    versionCommand: versionFlag("--version"),
    async labshelf() {
      const status = await python.status();
      const path = python.pythonPath?.();
      return status.state === "installed"
        ? { installed: true, installable: true, version: status.version, folder, ...(path ? { path } : {}) }
        : { installed: false, installable: true, folder };
    },
    install: async (onProgress) => { await python.install(onProgress); },
    test: (program) => ({ executable: program, args: ["-c", "print(1+1)"], expect: "2" }),
    libraries: pythonLibraries(options),
  };
}

function rDriver(options: ToolDriverOptions): ToolDriver {
  const managed = options.providers.r;
  const folder = managed?.paths.folder;
  // LabShelf's R runs through micromamba run (activation sets its compilers and DLL folders); a system R runs as itself.
  const rscript = (program: string, args: string[]) => {
    const launch = launchRscript(program, args, options.platform);
    return { executable: launch.command, args: launch.args };
  };
  return {
    id: "r", name: "R", choice: managed !== undefined, downloadUrl: "https://cloud.r-project.org/", pathSetting: "cells.rscriptPath", capabilities: { libraries: true },
    ...(folder ? { lockFolder: folder } : {}),
    system: (override) => (override ? Promise.resolve(override) : locateSystemTool("Rscript", { env: options.env, platform: options.platform })),
    versionCommand: (program) => rscript(program, ["--version"]),
    async labshelf() {
      if (!managed) return { installed: false, installable: false };
      const status = await managed.status();
      const base = { installable: managed.installable(), ...(folder ? { folder } : {}) };
      return status.installed ? { ...base, installed: true, path: managed.paths.rscript, ...(status.version ? { version: status.version } : {}) } : { ...base, installed: false };
    },
    ...(managed ? { install: (onProgress: ToolProgress) => managed.install(onProgress) } : {}),
    test: (program) => ({ ...rscript(program, ["-e", "cat(1+1)"]), expect: "2" }),
    async detail() {
      if (!managed || (await managed.status()).installed) return undefined;
      return managed.unavailable() ?? "LabShelf's R comes from conda-forge through micromamba and takes about 1 GB on disk.";
    },
    libraries: rLibraries(options),
  };
}

const WOLFRAM_TEST_TIMEOUT_MS = 30_000;

function wolframDriver(options: ToolDriverOptions): ToolDriver {
  const run = runOf(options);
  const licence = async (wolframscript: string) => {
    const kernel = await kernelBeside(wolframscript);
    if (!kernel) throw new Error(`No WolframKernel was found beside ${wolframscript}.`);
    return checkWolframLicence(run, kernel, wolframProduct(wolframscript));
  };
  return {
    id: "wolfram", name: "Wolfram (Mathematica)", choice: false, downloadUrl: "https://www.wolfram.com/engine/", pathSetting: "cells.wolframscriptPath",
    capabilities: { guide: "wolframEngine" },
    system: (override) => (override ? Promise.resolve(override) : locateSystemTool("wolframscript", { env: options.env, platform: options.platform })),
    versionCommand: versionFlag("-version"),
    systemVersion: (program) => wolframVersion(program, options.platform),
    labshelf: async () => ({ installed: false, installable: false }),
    test: (program) => ({ executable: program, args: ["-code", "1+1"], expect: "2" }),
    async customTest(program) {
      const checked = await licence(program);
      if (!checked.ok) return checked;
      const outcome = await run(program, ["-code", "1+1"], { timeoutMs: WOLFRAM_TEST_TIMEOUT_MS });
      return outcome.code === 0 && outcome.output.includes("2")
        ? { ok: true, text: `${wolframProduct(program)} works: 1+1 = 2` }
        : { ok: false, text: `${wolframProduct(program)} failed (exit code ${String(outcome.code)}): ${outcome.output.trim().slice(-400) || "no output"}` };
    },
    extraActions: async (systemPath) => (systemPath ? ["activate", "checkLicence"] : []),
    async runExtra(action, _onProgress, program) {
      if (action !== "checkLicence" || !program) return;
      const checked = await licence(program);
      if (!checked.ok) throw new Error(checked.text);
      return checked.text;
    },
    activateCommand: (program) => ({ executable: program, args: ["-activate"] }),
  };
}

function pandocDriver(options: ToolDriverOptions): ToolDriver {
  const { pandoc } = options.providers;
  const offer = pandoc.offer();
  return {
    id: "pandoc", name: "Pandoc", choice: true, downloadUrl: "https://pandoc.org/installing.html", lockFolder: options.toolsDir,
    system: () => findExecutable("pandoc", options.env),
    versionCommand: versionFlag("--version"),
    async labshelf() {
      const status = await pandoc.status();
      const folder = join(options.toolsDir, "pandoc");
      const base = { installable: offer !== undefined, folder, ...(offer ? { downloadBytes: offer.bytes } : {}) };
      return status.installed ? { ...base, installed: true, ...(status.version ? { version: status.version } : {}), ...(status.executable ? { path: status.executable } : {}) } : { ...base, installed: false };
    },
    install: async (onProgress) => { await pandoc.install((message) => onProgress(message)); },
    test: (program) => ({ executable: program, args: ["--version"], expect: "pandoc" }),
  };
}

function chromiumDriver(options: ToolDriverOptions): ToolDriver {
  const { chromium } = options.providers;
  return {
    id: "chromium", name: "Chromium (deck PDF export)", choice: true, downloadUrl: "https://www.google.com/chrome/", lockFolder: options.toolsDir,
    async system() {
      const found: ChromiumCandidate | undefined = await findChromium({
        env: options.env, platform: options.platform, homeDir: options.homeDir ?? os.homedir(), preference: "system",
        exists: (path) => fs.access(path).then(() => true, () => false), which: (name) => findExecutable(name, options.env),
      });
      return found?.path;
    },
    versionCommand: versionFlag("--version"),
    async labshelf() {
      const status = await chromium.status();
      const folder = join(options.toolsDir, "chrome");
      const installable = chromium.installable();
      return status.installed ? { installed: true, installable, folder, ...(status.version ? { version: status.version } : {}), ...(status.executable ? { path: status.executable } : {}) } : { installed: false, installable, folder };
    },
    install: async (onProgress) => { await chromium.install((message) => onProgress(message)); },
    test: (program) => ({ executable: program, args: ["--version"] }),
  };
}

function pix2texDriver(options: ToolDriverOptions): ToolDriver {
  const { pix2tex } = options.providers;
  const folder = join(options.toolsDir, "pix2tex");
  return {
    id: "pix2tex", name: "pix2tex", choice: false, lockFolder: folder,
    system: async () => undefined,
    versionCommand: versionFlag("--version"),
    async labshelf() {
      const status = await pix2tex.status();
      return status === "installed" ? { installed: true, installable: true, folder, path: pix2tex.pythonPath() } : { installed: false, installable: status !== "unsupported", folder };
    },
    install: (onProgress) => pix2tex.install(onProgress),
    test: (program) => ({ executable: program, args: ["-c", "import pix2tex.cli; print(1+1)"], expect: "2" }),
    customTest: (program) => testPix2tex(runOf(options), program, pix2tex.weightsDir()),
    async detail() {
      return (await pix2tex.status()) === "unsupported" ? "LabShelf has no pix2tex for this computer." : undefined;
    },
  };
}

const PIX2TEX_TEST_TIMEOUT_MS = 5 * 60_000;

/** Loads the model as the worker does (the managed weights when present) and reads the image named by the first argument. */
const PIX2TEX_SAMPLE = [
  "import os, sys",
  "from PIL import Image",
  "from pix2tex.cli import LatexOCR",
  "weights = sys.argv[2]",
  "checkpoint = os.path.join(weights, 'weights.pth')",
  "if os.path.isfile(checkpoint):",
  "    from munch import Munch",
  "    model = LatexOCR(Munch({'config': 'settings/config.yaml', 'checkpoint': checkpoint, 'no_cuda': True, 'no_resize': False}))",
  "else:",
  "    model = LatexOCR()",
  "print(model(Image.open(sys.argv[1])))",
].join("\n");

/** Runs pix2tex on the sample "x+1=2": OK when it reads it so (up to spacing and braces), a warning when it runs but reads something else, else its error. */
async function testPix2tex(run: LibraryRun, python: string, weightsDir: string): Promise<ToolOutcome> {
  const dir = await mkdtemp(join(os.tmpdir(), "labshelf-pix2tex-test-"));
  try {
    const image = join(dir, "sample.png");
    await writeFile(image, samplePng());
    const outcome = await run(python, ["-c", PIX2TEX_SAMPLE, image, weightsDir], { timeoutMs: PIX2TEX_TEST_TIMEOUT_MS });
    const lines = outcome.output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const read = lines[lines.length - 1];
    if (outcome.code === 0 && read !== undefined) {
      return readsAsSample(read)
        ? { ok: true, text: `pix2tex works: it read the sample "${SAMPLE_LATEX}" as ${read}` }
        : { ok: true, warning: true, text: `pix2tex works, but read the sample "${SAMPLE_LATEX}" as ${read}` };
    }
    return { ok: false, text: `pix2tex failed (exit code ${String(outcome.code)}): ${outcome.output.trim().slice(-400) || "no output"}` };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Every tool's driver, in the order the Settings rows show them. */
export function createToolDrivers(options: ToolDriverOptions): ToolDriver[] {
  return [texDriver(options), pythonDriver(options), rDriver(options), wolframDriver(options), pandocDriver(options), chromiumDriver(options), pix2texDriver(options)];
}
