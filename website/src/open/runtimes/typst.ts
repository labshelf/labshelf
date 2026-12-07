// Compiles Typst in the browser with core's WASM compiler: the pinned wasm and default fonts self-hosted under /runtimes/typst/, each checked against the manifest before use, no packages.
import { deriveTypstProblems, openTypstSession, TYPST_VERSION, type TypstSession } from "@labshelf/core/typst";

import type { BrowserCompileInput, BrowserCompileResult } from "./compileTypes.js";
import { fetchVerified, listRuntimeFiles } from "./runtimeManifest.js";
import { createInputFileAccess, deriveTypstTarget, findPackageImports, toProjectPath, type TypstInputs } from "./typstInputs.js";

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
let session: Promise<TypstSession> | undefined;
let queue: Promise<unknown> = Promise.resolve();

function openSession(): Promise<TypstSession> {
  session ??= Promise.all([loadWasm(), loadFonts()])
    .then(([wasm, fonts]) => openTypstSession({ wasm, fonts, files: createInputFileAccess(() => inputs), packages: { resolve: () => undefined } }))
    .catch((error: unknown) => { session = undefined; throw error; });
  return session;
}

async function compileNow(input: BrowserCompileInput, signal: AbortSignal | undefined): Promise<BrowserCompileResult> {
  signal?.throwIfAborted();
  const packages = findPackageImports(input.files);
  if (packages.length > 0) { return { diagnostics: packages }; }
  let typst: TypstSession;
  try { typst = await openSession(); }
  catch (error) { return { diagnostics: [{ severity: "error", message: error instanceof Error ? error.message : String(error) }] }; }
  signal?.throwIfAborted();
  inputs = { files: input.files, generation: inputs.generation + 1 };
  const result = await typst.compile({ ...deriveTypstTarget(input.main), sources: new Map() });
  signal?.throwIfAborted();
  const diagnostics = deriveTypstProblems(result.diagnostics, input.main, toProjectPath)
    .map(({ severity, message, file, line }) => ({ severity: severity === "error" ? "error" as const : "warning" as const, message, file, ...(line === undefined ? {} : { line }) }));
  return result.pdf ? { pdf: result.pdf, diagnostics } : { diagnostics };
}

/** Compiles one Typst project after any compile already running; aborting `signal` rejects with its reason and drops the PDF. */
export function compileTypst(input: BrowserCompileInput, signal?: AbortSignal): Promise<BrowserCompileResult> {
  const run = queue.then(() => compileNow(input, signal));
  queue = run.catch(() => undefined);
  return run;
}
