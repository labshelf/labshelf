// Lists, installs and removes the libraries of the Tools rows: pip in a Python, the user library of a system R, the package count of a TeX;
// and reads whether a Wolfram kernel is activated. Every program runs with an argument array and every name is checked first, so nothing reaches a shell.
// CONTRACT: documents/contracts/managed-tools.md#libraries
import { isLibraryName, type ToolLibrary } from "../toolsModel.js";

/** Runs a program with a time limit; tests inject a fake. */
export type LibraryRun = (executable: string, args: string[], options: { timeoutMs: number; onOutput?: (chunk: string) => void }) => Promise<{ code: number | null; output: string }>;

const LIST_TIMEOUT_MS = 60_000;
const CHANGE_TIMEOUT_MS = 30 * 60_000;
const LICENCE_TIMEOUT_MS = 20_000;
const CRAN = "https://cloud.r-project.org";

/** Refuses a name that is not a plain package name, before it reaches any program. */
export function checkLibraryName(name: string): void {
  if (!isLibraryName(name)) throw new Error(`"${name}" is not a package name.`);
}

/** The error of a run that exited nonzero, with the end of its output. */
export const failedRun = (what: string, outcome: { code: number | null; output: string }): Error =>
  new Error(`${what} failed (exit code ${String(outcome.code)}): ${outcome.output.trim().slice(-400) || "no output"}`);

/** The packages of `pip list --format json`; pip may print a notice after the JSON, so only the first array counts. */
export function parsePipList(output: string): ToolLibrary[] {
  const match = /\[[\s\S]*?\](?=\s*(?:$|\n))/.exec(output);
  if (!match) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(match[0]); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry: unknown) => {
    const { name, version } = (entry ?? {}) as { name?: unknown; version?: unknown };
    return typeof name === "string" && typeof version === "string" ? [{ name, version }] : [];
  });
}

const PIP = ["-m", "pip", "--disable-pip-version-check"];

export async function listPipPackages(run: LibraryRun, python: string): Promise<ToolLibrary[]> {
  const outcome = await run(python, [...PIP, "list", "--format", "json"], { timeoutMs: LIST_TIMEOUT_MS });
  if (outcome.code !== 0) throw failedRun("pip list", outcome);
  return parsePipList(outcome.output);
}

export async function changePipPackage(run: LibraryRun, python: string, change: "install" | "remove", name: string, onProgress: (message: string) => void): Promise<void> {
  checkLibraryName(name);
  const args = change === "install" ? [...PIP, "install", name] : [...PIP, "uninstall", "-y", name];
  const outcome = await run(python, args, { timeoutMs: CHANGE_TIMEOUT_MS, onOutput: (chunk) => onProgress(chunk.trim().slice(0, 120)) });
  if (outcome.code !== 0) throw failedRun(`pip ${change === "install" ? "install" : "uninstall"} ${name}`, outcome);
}

/** R code that sets `lib` to the first folder of R_LIBS_USER, made when missing, and puts it first on the library path. */
const USER_LIB = 'lib <- path.expand(strsplit(Sys.getenv("R_LIBS_USER"), .Platform$path.sep)[[1]][1]); '
  + 'if (is.na(lib) || lib == "") stop("R_LIBS_USER is not set"); dir.create(lib, recursive = TRUE, showWarnings = FALSE); .libPaths(c(lib, .libPaths())); ';

/** The R code of a change in the system R's user library. The name passed isLibraryName, so it is safe inside an R string. */
export function systemRCode(change: "install" | "remove", name: string): string {
  checkLibraryName(name);
  return change === "install"
    ? `${USER_LIB}install.packages("${name}", lib = lib, repos = "${CRAN}"); if (!requireNamespace("${name}", lib.loc = lib, quietly = TRUE)) quit(status = 1)`
    : `${USER_LIB}remove.packages("${name}", lib = lib)`;
}

export async function changeSystemRPackage(run: LibraryRun, rscript: string, change: "install" | "remove", name: string, onProgress: (message: string) => void): Promise<void> {
  const outcome = await run(rscript, ["--vanilla", "-e", systemRCode(change, name)], { timeoutMs: CHANGE_TIMEOUT_MS, onOutput: (chunk) => onProgress(chunk.trim().slice(0, 120)) });
  if (outcome.code !== 0) throw failedRun(`${change === "install" ? "Installing" : "Removing"} ${name}`, outcome);
}

/**
 * Whether `-licenseinfo` names an activated kernel: a `LicenseID<TAB>max<TAB>available` line with a nonzero count. An unactivated kernel prints zeros
 * and exits nonzero.
 */
export function isLicenceActive(code: number | null, output: string): boolean {
  if (code !== 0) return false;
  return output.split(/\r?\n/).some((line) => {
    const fields = line.trim().split(/\t+/);
    return fields.length >= 3 && Number(fields[1]) > 0;
  });
}

/** Asks the kernel for its licence with a time limit; `-licenseinfo` never waits on a sign-in prompt. `product` names it in the answer (wolframProduct). */
export async function checkWolframLicence(run: LibraryRun, kernel: string, product = "Wolfram Engine"): Promise<{ ok: boolean; text: string }> {
  const outcome = await run(kernel, ["-licenseinfo"], { timeoutMs: LICENCE_TIMEOUT_MS });
  if (isLicenceActive(outcome.code, outcome.output)) return { ok: true, text: `${product} is activated.` };
  return {
    ok: false,
    text: `${product} is not activated${outcome.output.trim() ? ` (${outcome.output.trim().slice(-200)})` : ""}. Use Activate to sign in with your Wolfram ID.`,
  };
}
