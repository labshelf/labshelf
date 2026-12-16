// Runs Biber (Perl compiled to WebAssembly) on the .bcf file of a biblatex document, in a fresh worker per run.
// Follows LibrePaper's web/src/lib/latex/biber.js (MIT, Copyright (c) 2026 Vincent Arel-Bundock).
import { fetchReleaseFile, LATEX_BASE } from "./release.js";

interface BiberRuntime { glue: string; wasm: WebAssembly.Module; data: ArrayBuffer }

const TIMEOUT_MS = 120_000;
let runtime: Promise<BiberRuntime> | undefined;

function loadRuntime(): Promise<BiberRuntime> {
  runtime ??= Promise.all([fetchReleaseFile("biber.js"), fetchReleaseFile("biber.wasm"), fetchReleaseFile("biber.data"), fetchReleaseFile("biber.worker.js")])
    .then(async ([glue, wasm, data]) => ({
      glue: new TextDecoder().decode(glue), wasm: await WebAssembly.compile(wasm as BufferSource), data: data.buffer as ArrayBuffer,
    }))
    .catch((error: unknown) => { runtime = undefined; throw error; });
  return runtime;
}

/** `files` are the project's .bib and configuration files, by path inside the main file's folder: the worker refuses a path that leaves it. */
export async function runBiber(job: { stem: string; bcf: Uint8Array; files: Record<string, Uint8Array> }): Promise<{ bbl: Uint8Array | undefined; log: string }> {
  const { glue, wasm, data } = await loadRuntime();
  const worker = new Worker(`${LATEX_BASE}biber.worker.js`, { name: "labshelf-biber" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Biber took longer than two minutes.")), TIMEOUT_MS);
      worker.onerror = (event) => { event.preventDefault(); reject(new Error(`Biber stopped: ${event.message || "its worker failed"}`)); };
      worker.onmessage = ({ data: reply }: MessageEvent<{ infrastructure?: boolean; error?: string; bbl?: Uint8Array; blg?: string }>) => {
        if (reply.infrastructure) { reject(new Error(`Biber could not run: ${reply.error ?? ""}`)); } else { resolve({ bbl: reply.bbl, log: reply.blg ?? "" }); }
      };
      worker.postMessage({ glue, wasm, data, stem: job.stem, main: `${job.stem}.tex`, bcf: job.bcf, files: job.files });
    });
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
