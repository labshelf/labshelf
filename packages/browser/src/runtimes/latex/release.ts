// The pinned wasm-latex release (pdfTeX, XeTeX, LuaTeX, BibTeX, Biber and makeindex over TeX Live 2026): its release.json, checked before use, names
// and hashes every other file. The files are self-hosted at /runtimes/latex/<id>/ (website/tools/uploadLatex.mjs) and the engines run there as workers.
import { sha256Hex } from "../runtimeManifest.js";

/** The SHA-256 of the release's MANIFEST.json, which names its folder. It changes together with RELEASE_SHA256. */
export const LATEX_RELEASE_ID = "59d873b2cbff94f968381c263e9615e939cd385687935f19fcab8fa30a4d0125";
const RELEASE_SHA256 = "e117823f83b06f69cc708ca4f008d7cef7193f49ab58e339e85e41a0cc2879d5";

/** The TeX workers LabShelf publishes with a higher font limit (website/tools/latexWorkerPatch.mjs) in place of the release's own, and their SHA-256. */
const PATCHED_WORKERS: Partial<Record<EngineKind, string>> = {
  pdftex: "bd2b415cd915c92b082f86976d3bfb360958c6cb4051be4731851f7f4d78878c",
  xetex: "6be545feebef5f48f711b633e7134b8ae73f8c354be6582b5727b4433da0253a",
  luatex: "ea2432e271a0138cf11a60b240a9f8c3098091deaed8156cbf11f8d18cf4ea40",
};

export const LATEX_BASE = `/runtimes/latex/${LATEX_RELEASE_ID}/`;

export type EngineKind = "pdftex" | "xetex" | "luatex" | "dvipdfm" | "bibtex" | "bibtex8" | "makeindex" | "biber";

/** The part of release.json (format 2) the app reads. */
interface LatexRelease {
  engines: Partial<Record<EngineKind, { worker: string; format?: string; icu?: string; files: string[] }>>;
  files: Record<string, { url: string; sha256: string; size: number }>;
  bundles: { index: string; sha256: string };
}

async function fetchChecked(path: string, sha256: string): Promise<Uint8Array> {
  const response = await fetch(LATEX_BASE + path);
  if (!response.ok) { throw new Error(`The LaTeX file ${path} could not be downloaded (HTTP ${response.status}).`); }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (await sha256Hex(bytes) !== sha256) { throw new Error(`The LaTeX file ${path} does not match its pinned checksum.`); }
  return bytes;
}

/** Runs `load` once and shares its answer; a failure is forgotten, so the next call tries again. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | undefined;
  return () => (running ??= load().catch((error: unknown) => { running = undefined; throw error; }));
}

export const loadRelease = once(async () => JSON.parse(new TextDecoder().decode(await fetchChecked("release.json", RELEASE_SHA256))) as LatexRelease);

/** One file of the release, checked against the hash release.json gives it. */
export async function fetchReleaseFile(name: string): Promise<Uint8Array> {
  const file = (await loadRelease()).files[name];
  if (!file) { throw new Error(`The LaTeX release has no file ${name}.`); }
  return fetchChecked(file.url, file.sha256);
}

/** The checked worker script of an engine: its file name under LATEX_BASE. */
export async function checkWorker(kind: EngineKind): Promise<string> {
  const patched = PATCHED_WORKERS[kind];
  if (patched) {
    const name = `${kind}.labshelf.worker.js`;
    await fetchChecked(name, patched);
    return name;
  }
  const { worker } = (await loadRelease()).engines[kind]!;
  await fetchReleaseFile(worker);
  return worker;
}

/** The package index (which bundle holds each TeX Live file); engines parse it only when they miss a file. */
export const loadBundleIndex = once(async () => {
  const { bundles } = await loadRelease();
  return fetchChecked(bundles.index, bundles.sha256);
});
