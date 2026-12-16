// An R cell session in the browser: WebR self-hosted under /runtimes/webr/, each file checked against the manifest before use, loaded on the first run; a cancel closes its worker.
import type { CellRequest } from "@labshelf/core";

import { deriveRParamCode, type RuntimeAnswer } from "./cellResult.js";
import type { CellSession } from "./cells.js";
import { fetchVerified, listRuntimeFiles, runtimeUrl } from "./runtimeManifest.js";

// WebR's script, its worker and the R engine are checked before it starts; the browser then reads them from its HTTP cache, since /runtimes/ answers
// immutable. They load by URL, never from a blob: the app's CSP allows scripts only from the site.
const WEBR_CHECKED_FILES = ["webr.mjs", "webr-worker.js", "R.js", "R.wasm"];
/** The self-hosted part of the WebR package repository (website/tools/uploadRuntimes.mjs lists its packages). */
const REPOSITORY = "repo";
const PACKAGE_FILE = /\/([A-Za-z0-9.]+)_[^/]+\.tgz$/;

const hostedPackages = (): Set<string> => new Set(listRuntimeFiles("webr", `${REPOSITORY}/`).flatMap((path) => PACKAGE_FILE.exec(path)?.[1] ?? []));

/** The packages R code loads by name: library(x), require("x"), loadNamespace("x") and x::f. */
export function findRPackages(code: string): string[] {
  const source = code.replace(/#.*$/gm, "");
  const loads = source.matchAll(/\b(?:library|require|requireNamespace|loadNamespace)\(\s*["']?([A-Za-z][A-Za-z0-9.]*)["']?/g);
  const prefixes = source.matchAll(/\b([A-Za-z][A-Za-z0-9.]*):::?[A-Za-z.]/g);
  return [...new Set([...loads, ...prefixes].map((match) => match[1]!))];
}

// The part of WebR's API a session uses; the module is fetched at run time, so its types are not in the bundle.
interface RCondition { get(name: string): Promise<{ toString(): Promise<string> }> }
interface WebRShelter {
  captureR(code: string, options: Record<string, unknown>): Promise<{ output: { type: string; data: string | RCondition }[]; images: ImageBitmap[] }>;
  purge(): Promise<void>;
}
interface WebRInstance {
  init(): Promise<unknown>;
  close(): void;
  installPackages(packages: string[], options: { quiet: boolean }): Promise<void>;
  Shelter: new () => Promise<WebRShelter>;
}
interface WebRModule { WebR: new (options: { baseUrl: string; repoUrl: string; interactive?: boolean }) => WebRInstance }

const PLOT_SIZE = 504;

const conditionMessage = async (condition: RCondition): Promise<string> => (await condition.get("message")).toString();

async function pngDataUrl(image: ImageBitmap): Promise<string> {
  const canvas = new OffscreenCanvas(image.width, image.height);
  canvas.getContext("2d")?.drawImage(image, 0, 0);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) { binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000)); }
  return `data:image/png;base64,${btoa(binary)}`;
}

/** Runs one cell and releases the R values it made. */
async function runInShelter(instance: WebRInstance, request: CellRequest): Promise<RuntimeAnswer> {
  const shelter = await new instance.Shelter();
  try {
    const captured = await shelter.captureR(deriveRParamCode(request.params) + request.code, {
      withAutoprint: true,
      captureStreams: true,
      captureConditions: true,
      captureGraphics: { width: PLOT_SIZE, height: PLOT_SIZE },
    });
    const printed: string[] = [];
    const warnings: string[] = [];
    for (const { type, data } of captured.output) {
      const text = typeof data === "string" ? data : await conditionMessage(data);
      if (type === "warning") { warnings.push(`Warning: ${text}`); } else { printed.push(text.replace(/\n$/, "")); }
    }
    const image = captured.images.at(-1);
    return { printed: printed.join("\n"), ...(image ? { image: await pngDataUrl(image) } : {}), ...(warnings.length > 0 ? { warnings } : {}) };
  } catch (error) {
    // A cell's own error arrives as an exception naming WebR's eval wrapper as the call, which says nothing to the reader.
    const message = error instanceof Error ? error.message : String(error);
    return { printed: "", error: message.replace(/^Error in `eval\(ei, envir\)`: /, "Error: ") };
  } finally {
    await shelter.purge().catch(() => undefined);
  }
}

/** @returns an R session whose WebR starts on the first run; dispose closes it, mid-run included. */
export function createRSession(): CellSession {
  let webR: Promise<WebRInstance> | undefined;
  let closed = false;
  const installed = new Set<string>();

  async function load(): Promise<WebRInstance> {
    let module: WebRModule;
    try {
      await Promise.all(WEBR_CHECKED_FILES.map((file) => fetchVerified("webr", file)));
      module = await import(/* webpackIgnore: true */ runtimeUrl("webr", "webr.mjs")) as WebRModule;
    } catch (error) { throw new Error(`R could not load in your browser: ${error instanceof Error ? error.message : String(error)}`); }
    const baseUrl = `${globalThis.location?.origin ?? ""}${runtimeUrl("webr")}`;
    const instance = new module.WebR({ baseUrl, repoUrl: baseUrl + REPOSITORY, interactive: false });
    await instance.init();
    if (closed) { instance.close(); }
    return instance;
  }

  /** Installs the hosted packages the cell loads; R itself reports any other missing one. */
  async function installFor(instance: WebRInstance, code: string): Promise<void> {
    const hosted = hostedPackages();
    const wanted = findRPackages(code).filter((name) => hosted.has(name) && !installed.has(name));
    if (wanted.length === 0) { return; }
    await instance.installPackages(wanted, { quiet: true });
    for (const name of wanted) { installed.add(name); }
  }

  return {
    async run(request: CellRequest) {
      webR ??= load();
      const instance = await webR;
      await installFor(instance, request.code);
      return runInShelter(instance, request);
    },
    dispose() {
      closed = true;
      void webR?.then((instance) => instance.close(), () => undefined);
      webR = undefined;
    },
  };
}
