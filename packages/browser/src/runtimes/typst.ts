// Compiles Typst inside typstWorker.ts with core's WASM compiler: the pinned wasm and default fonts self-hosted under /runtimes/typst/, each checked against the manifest before use, and Typst Universe packages.
import type { BuildProblem } from "@labshelf/core";
import { deriveTypstProblems, openTypstSession, TYPST_VERSION, type TypstSession } from "@labshelf/core/typst";

import type { BrowserCompileInput, BrowserCompileResult } from "./compileTypes.js";
import { fetchVerified, listRuntimeFiles } from "./runtimeManifest.js";
import { createInputFileAccess, deriveTypstTarget, findPackageSpecs, toPackageRoot, toProjectPath, type TypstInputs } from "./typstInputs.js";
import { createTypstPackages } from "./typstPackages.js";

// INVARIANT: the wasm is the @myriaddreamin/typst-ts-web-compiler version core depends on (see TYPST_VERSION); the manifest pins its pkg/ wasm.
// The wasm (28 MB) lives in R2 because the website's static assets refuse files over 25 MiB.
const TYPST_WASM = "typst_ts_web_compiler_bg.wasm";
const FONT_FOLDER = "fonts/";

const FONT_CACHE = `labshelf-typst-fonts-${TYPST_VERSION}`;

async function fetchFont(path: string, cache: Cache | undefined): Promise<Uint8Array> {
  const cached = await cache?.match(path);
  if (cached) {
    // A font the cache holds is checked again; a stale or damaged entry is dropped and fetched anew.
    try { return await fetchVerified("typst", path, async () => cached.clone()); } catch { await cache?.delete(path); }
  }
  const bytes = await fetchVerified("typst", path);
  await cache?.put(path, new Response(bytes as BodyInit)).catch(() => undefined);
  return bytes;
}

async function loadFonts(): Promise<Uint8Array[]> {
  const cache = typeof caches === "undefined" ? undefined : await caches.open(FONT_CACHE).catch(() => undefined);
  return Promise.all(listRuntimeFiles("typst", FONT_FOLDER).map((path) => fetchFont(path, cache)));
}

const loadWasm = (): Promise<Uint8Array> => fetchVerified("typst", TYPST_WASM);

let inputs: TypstInputs = { files: new Map(), generation: 0 };
const packages = createTypstPackages();
let session: Promise<TypstSession> | undefined;
let queue: Promise<unknown> = Promise.resolve();

function openSession(): Promise<TypstSession> {
  session ??= Promise.all([loadWasm(), loadFonts()])
    .then(([wasm, fonts]) => openTypstSession({ wasm, fonts, files: createInputFileAccess(() => inputs, packages.get), packages: { resolve: (spec) => packages.get(spec) && toPackageRoot(spec) } }))
    .catch((error: unknown) => { session = undefined; throw error; });
  return session;
}

/** One error for each import of a package that could not be downloaded, at its line. */
async function loadPackages(files: ReadonlyMap<string, Uint8Array>): Promise<BuildProblem[]> {
  const failures = await packages.load(files);
  if (failures.size === 0) { return []; }
  return [...files].flatMap(([file, bytes]) => !file.endsWith(".typ") ? [] : findPackageSpecs(bytes).flatMap(({ namespace, name, version, line }): BuildProblem[] => {
    const reason = namespace === "preview" ? failures.get(`${name}:${version}`) : undefined;
    return reason === undefined ? [] : [{ severity: "error", message: `The Typst package @${namespace}/${name}:${version} could not be downloaded: ${reason}.`, file, line }];
  }));
}

async function compileNow(input: BrowserCompileInput): Promise<BrowserCompileResult> {
  const [typst, unavailable] = await Promise.all([openSession(), loadPackages(input.files)]);
  inputs = { files: input.files, generation: inputs.generation + 1 };
  const result = await typst.compile({ ...deriveTypstTarget(input.main), sources: new Map() });
  // An import inside a block comment also fails to download, so the failures count only when the compile needed them.
  const found = deriveTypstProblems(result.diagnostics, input.main, toProjectPath);
  // The download's own reason replaces the compiler's "package not found".
  const problems = result.pdf || unavailable.length === 0 ? found : [...unavailable, ...found.filter(({ message }) => !message.startsWith("package not found"))];
  return result.pdf ? { pdf: result.pdf, problems } : { problems };
}

/** Compiles one Typst project after any compile already running. */
export function compileTypst(input: BrowserCompileInput): Promise<BrowserCompileResult> {
  const run = queue.then(() => compileNow(input));
  queue = run.catch(() => undefined);
  return run;
}
