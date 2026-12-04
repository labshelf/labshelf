// Finds wolframscript or Rscript (an explicit override, then PATH, then the usual install locations of each OS, the Wolfram Engine's included), python (an override,
// then python3 or python on PATH), the WolframKernel beside wolframscript, and the copy the user's choice asks for, saying so when that copy is missing.
import { promises as fs } from "node:fs";
import * as path from "node:path";

import * as os from "node:os";

import { envValue, findExecutable, readToolPreference, resolveSharedToolsDir, subdirs } from "../../../latex/node/index.js";
import type { PythonProvider } from "./managedPython.js";
import { pickToolSource, unmetChoiceText, type ToolPreference } from "../../../tools/toolsModel.js";
import { managedRscript } from "./managedR.js";

export type LocatedTool = "wolframscript" | "Rscript" | "python";

interface LocateToolOptions {
  override?: string;
  /** The user's choice of copy; Automatic when unset. */
  preference?: ToolPreference;
  /** LabShelf's copy when installed (the managed Python; R once it has one). */
  managed?: () => Promise<string | undefined>;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => Promise<boolean>;
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

const newestFirst = (names: string[]): string[] => [...names].sort().reverse();

/** Every directory the tool may live in on Windows: Wolfram products (with or without a version folder) or R versions, newest first. */
async function windowsDirs(tool: "wolframscript" | "Rscript", env: NodeJS.ProcessEnv): Promise<string[]> {
  const programFiles = envValue(env, "ProgramFiles") ?? "C:\\Program Files";
  if (tool === "Rscript") {
    const root = path.join(programFiles, "R");
    return newestFirst((await subdirs(root)).filter((name) => name.startsWith("R-"))).map((name) => path.join(root, name, "bin"));
  }
  const root = path.join(programFiles, "Wolfram Research");
  const dirs: string[] = [];
  for (const product of newestFirst(await subdirs(root))) {
    const productDir = path.join(root, product);
    dirs.push(productDir);
    for (const version of newestFirst(await subdirs(productDir))) { dirs.push(path.join(productDir, version)); }
  }
  return dirs;
}

/** The Wolfram Engine app keeps wolframscript inside the Wolfram Player app it bundles. */
const MAC_ENGINE_SCRIPT_DIR = "/Applications/Wolfram Engine.app/Contents/Resources/Wolfram Player.app/Contents/MacOS";

function macDirs(tool: "wolframscript" | "Rscript"): string[] {
  const common = ["/usr/local/bin", "/opt/homebrew/bin"];
  if (tool === "Rscript") { return ["/Library/Frameworks/R.framework/Resources/bin", ...common]; }
  const apps = ["Wolfram Engine", "Mathematica", "Wolfram"].map((app) => `/Applications/${app}.app/Contents/MacOS`);
  return [...apps, MAC_ENGINE_SCRIPT_DIR, ...common];
}

/** Linux: the shell installer's `/usr/local/Wolfram/<product>/<version>/Executables` and the .deb's under `/opt/Wolfram`, newest first. */
async function linuxDirs(tool: "wolframscript" | "Rscript"): Promise<string[]> {
  const common = ["/usr/bin", "/usr/local/bin"];
  if (tool === "Rscript") { return common; }
  const dirs: string[] = [...common];
  for (const base of ["/usr/local/Wolfram", "/opt/Wolfram"]) {
    for (const product of newestFirst(await subdirs(base))) {
      for (const version of newestFirst(await subdirs(path.join(base, product)))) { dirs.push(path.join(base, product, version, "Executables")); }
    }
  }
  return dirs;
}

const MAC_STUB_PYTHONS = ["/usr/bin/python3", "/usr/bin/python"];
const MAC_REAL_PYTHONS = ["/Library/Developer/CommandLineTools/usr/bin/python3", "/Applications/Xcode.app/Contents/Developer/usr/bin/python3"];

/** Whether running `candidate` starts Python: the Microsoft Store alias on Windows and the macOS shim without the Command Line Tools only open an installer. */
async function isRealPython(candidate: string, platform: NodeJS.Platform, exists: (path: string) => Promise<boolean>): Promise<boolean> {
  if (platform === "win32") { return !candidate.toLowerCase().includes("\\windowsapps\\"); }
  if (platform === "darwin" && MAC_STUB_PYTHONS.includes(candidate)) {
    for (const real of MAC_REAL_PYTHONS) { if (await exists(real)) { return true; } }
    return false;
  }
  return true;
}

/** The first python3, else python, in a PATH folder that is not an installer stub: a stub's folder is passed over for the next one. */
async function locatePython(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists: (path: string) => Promise<boolean>): Promise<string | undefined> {
  const dirs = (envValue(env, "PATH") ?? "").split(path.delimiter).filter(Boolean);
  const rest = Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== "PATH"));
  for (const name of ["python3", "python"]) {
    for (const dir of dirs) {
      const found = await findExecutable(name, { ...rest, PATH: dir });
      if (found !== undefined && await isRealPython(found, platform, exists)) { return found; }
    }
  }
  return undefined;
}

/** The path of `tool`, or undefined when it is nowhere: the override first, then under the user's choice the system copy or LabShelf's. */
export async function locateTool(tool: LocatedTool, options: LocateToolOptions = {}): Promise<string | undefined> {
  const { override, preference = "automatic", exists = isFile } = options;
  if (override && await exists(override)) { return override; }
  const system = preference === "labshelf" ? undefined : await locateSystemTool(tool, options);
  const managed = preference === "system" || (preference === "automatic" && system) ? undefined : await options.managed?.();
  const source = pickToolSource(preference, system !== undefined, managed !== undefined);
  return source === "system" ? system : source === "labshelf" ? managed : undefined;
}

/** The copy installed on the system: PATH, then (not for python, whose fallback is the managed Python) the install locations of the platform. */
export async function locateSystemTool(tool: LocatedTool, options: Omit<LocateToolOptions, "override" | "preference" | "managed"> = {}): Promise<string | undefined> {
  const { platform = process.platform, env = process.env, exists = isFile } = options;
  if (tool === "python") { return locatePython(platform, env, exists); }
  const onPath = await findExecutable(tool, env);
  if (onPath !== undefined) { return onPath; }
  const file = platform === "win32" ? `${tool}.exe` : tool;
  const dirs = platform === "win32" ? await windowsDirs(tool, env)
    : platform === "darwin" ? macDirs(tool)
      : await linuxDirs(tool);
  for (const dir of dirs) {
    const candidate = path.join(dir, file);
    if (await exists(candidate)) { return candidate; }
  }
  return undefined;
}

/** The WolframKernel installed beside wolframscript. wolframscript reads stdin to its end before it runs a script, so a persistent driver cannot run under `wolframscript -file`. */
export async function kernelBeside(wolframscript: string): Promise<string | undefined> {
  const dir = path.dirname(await fs.realpath(wolframscript).catch(() => wolframscript));
  // The Wolfram Engine app's wolframscript sits in its bundled Wolfram Player app; the kernel is in the outer app's Contents/MacOS.
  const player = /^(.*\.app)\/Contents\/Resources\/Wolfram Player\.app\/Contents\/MacOS$/.exec(dir);
  const dirs = player ? [dir, path.join(player[1]!, "Contents", "MacOS")] : [dir];
  for (const folder of dirs) {
    for (const name of ["WolframKernel", "WolframKernel.exe"]) {
      const candidate = path.join(folder, name);
      if (await isFile(candidate)) { return candidate; }
    }
  }
  return undefined;
}

/** The folders of a path, Windows or POSIX separators alike. */
const segmentsOf = (file: string): string[] => file.split(/[\\/]+/).filter(Boolean);

/** The Wolfram product a wolframscript belongs to, read from its path: the Wolfram Engine, Mathematica or Wolfram; the Wolfram Engine when the path names none. */
export function wolframProduct(wolframscript: string): "Wolfram Engine" | "Mathematica" | "Wolfram" {
  const segments = segmentsOf(wolframscript).map((segment) => segment.replace(/\.app$/i, "").toLowerCase());
  if (segments.some((segment) => /^wolfram ?engine$/.test(segment))) { return "Wolfram Engine"; }
  if (segments.some((segment) => segment.startsWith("mathematica"))) { return "Mathematica"; }
  // `/usr/local/Wolfram` is the Linux installers' base, not a product; the product is the folder inside it.
  return segments.some((segment, index) => segment === "wolfram" && segments[index - 1] !== "local" && segments[index - 1] !== "opt") ? "Wolfram" : "Wolfram Engine";
}

/**
 * The Wolfram Language version of the kernel beside `wolframscript`: on macOS the CFBundleShortVersionString of the outermost app around it, elsewhere the
 * version folder of its path (`…/Mathematica/14.1/…`). Undefined when neither says, so the caller asks wolframscript itself.
 */
export async function wolframVersion(wolframscript: string, platform: NodeJS.Platform = process.platform): Promise<string | undefined> {
  if (platform === "darwin") {
    const real = await fs.realpath(wolframscript).catch(() => wolframscript);
    const app = /^(.*?\.app)(?:\/|$)/.exec(real)?.[1];
    if (!app) { return undefined; }
    const plist = await fs.readFile(path.join(app, "Contents", "Info.plist"), "utf8").catch(() => "");
    return /<key>CFBundleShortVersionString<\/key>\s*<string>\s*([^<\s]+)\s*<\/string>/.exec(plist)?.[1];
  }
  return segmentsOf(wolframscript).find((segment) => /^\d+(?:\.\d+)+$/.test(segment));
}

const TOOL_IDS = { python: "python", Rscript: "r", wolframscript: "wolfram" } as const;

const TOOL_NAMES = { python: "Python", Rscript: "R", wolframscript: "Wolfram" } as const;

/** The chosen copy of a tool is missing; `message` says so and where to change it, and nothing else runs in its place. */
export interface ToolChoiceUnmet { unmet: "system" | "labshelf"; message: string }

export function isToolChoiceUnmet(value: unknown): value is ToolChoiceUnmet {
  return typeof value === "object" && value !== null && "unmet" in value;
}

/**
 * `locateTool` under the choice stored in the shared tools folder, with the managed Python and LabShelf's R as LabShelf's copies.
 * Under System, or under LabShelf for R and Wolfram, a missing copy gives a ToolChoiceUnmet; under LabShelf a missing Python stays undefined, so the
 * run offers to install exactly that copy.
 */
export async function locatePreferredTool(
  tool: LocatedTool, options: { override?: string; python?: PythonProvider; toolsDir?: string; platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv } = {},
): Promise<string | ToolChoiceUnmet | undefined> {
  const toolsDir = options.toolsDir ?? resolveSharedToolsDir(process.env, process.platform, os.homedir());
  const preference = await readToolPreference(toolsDir, TOOL_IDS[tool]);
  const python = options.python;
  const managed = tool === "python" && python
    ? async () => ((await python.status()).state === "installed" ? python.pythonPath?.() : undefined)
    : tool === "Rscript" ? () => managedRscript(toolsDir, options.platform) : undefined;
  const found = await locateTool(tool, {
    ...(options.override ? { override: options.override } : {}), preference, ...(managed ? { managed } : {}),
    ...(options.platform ? { platform: options.platform } : {}), ...(options.env ? { env: options.env } : {}),
  });
  if (found !== undefined || preference === "automatic" || options.override) { return found; }
  if (preference === "labshelf" && tool === "python") { return undefined; }
  return { unmet: preference, message: unmetChoiceText(TOOL_NAMES[tool], preference) };
}
