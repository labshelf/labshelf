// Compiles LaTeX in the page with the self-hosted wasm-latex engines: TeX passes, BibTeX or Biber and makeindex until the document settles.
import type { BuildProblem, LatexEngine } from "@labshelf/core";

import type { BrowserCompileInput, BrowserCompileResult } from "../compileTypes.js";
import { sha256Hex } from "../runtimeManifest.js";
import { runBiber } from "./biber.js";
import { loadBundleIndex } from "./release.js";
import { startEngine, type TexEngine, type TexEngineKind } from "./engine.js";
import { asksForRerun, deriveBibliographyProblems, deriveBiberFiles, deriveLatexJob, deriveLatexProblems, missingFiles, nestedAuxFiles, readBibtexRequest, readPreamble, repairBiberText, type LatexJob } from "./latexInputs.js";

const ENGINE_OF: Record<LatexEngine, TexEngineKind> = { pdflatex: "pdftex", xelatex: "xetex", lualatex: "luatex" };
const MAX_PASSES = 5;
/** A document that loops never ends by itself; a long book takes well under this. */
const COMPILE_LIMIT_MS = 180_000;
/** How long a cancelled compile may finish the pass it is in before its engines are stopped; restarting them costs more than most passes. */
const CANCEL_GRACE_MS = 3000;
/** Files a pass writes and the next one reads; a change in one asks for another pass even when the log does not. */
const LISTINGS = ["toc", "lof", "lot", "out", "nav"];

/** What the last compile of a document generated (.aux, .bbl, ...), so a compile after an edit usually takes one pass. */
interface Settled { key: string; generated: Map<string, Uint8Array>; bibliography?: string; bibliographyProblems: BuildProblem[]; index?: string; listings: Map<string, string> }

const engines = new Map<TexEngineKind, Promise<TexEngine>>();
let settled: Settled | undefined;
let queue: Promise<unknown> = Promise.resolve();

function useEngine(kind: TexEngineKind): Promise<TexEngine> {
  let engine = engines.get(kind);
  if (!engine) {
    engine = startEngine(kind);
    engines.set(kind, engine);
    engine.catch(() => { if (engines.get(kind) === engine) { engines.delete(kind); } });
  }
  return engine;
}

function closeEngines(kinds?: readonly TexEngineKind[]): void {
  for (const kind of kinds ?? [...engines.keys()]) {
    const engine = engines.get(kind);
    engines.delete(kind);
    void engine?.then((ready) => ready.terminate(), () => undefined);
  }
}

const textOf = (bytes: Uint8Array | undefined): string => bytes ? new TextDecoder().decode(bytes) : "";
const digest = async (parts: readonly Uint8Array[]): Promise<string> => (await Promise.all(parts.map(sha256Hex))).join();

class Document {
  constructor(private readonly tex: TexEngine, private readonly job: LatexJob, private readonly state: Settled) {}

  private async readGenerated(path: string): Promise<Uint8Array | undefined> {
    const bytes = await this.tex.read(path);
    if (bytes) { this.state.generated.set(path, bytes); } else { this.state.generated.delete(path); }
    return bytes;
  }

  private async writeGenerated(path: string, bytes: Uint8Array): Promise<void> {
    await this.tex.write(path, bytes);
    this.state.generated.set(path, bytes);
  }

  /** Runs BibTeX or Biber when what it reads changed since its last run; @returns whether it ran. */
  async updateBibliography(): Promise<boolean> {
    const { stem, files } = this.job;
    const bcf = await this.readGenerated(`${stem}.bcf`);
    const aux = new Map<string, Uint8Array>();
    const main = await this.readGenerated(`${stem}.aux`);
    if (main) { aux.set(`${stem}.aux`, main); }
    for (const path of nestedAuxFiles(textOf(main))) {
      const bytes = await this.readGenerated(path);
      if (bytes) { aux.set(path, bytes); }
    }
    const request = bcf ? undefined : readBibtexRequest([...aux.values()].map(textOf).join("\n"));
    if (!bcf && !request) { this.state.bibliographyProblems = []; return false; }
    const sources = [...files].filter(([path]) => /\.(?:bib|bst)$/i.test(path));
    const identity = await digest([bcf ?? new TextEncoder().encode(request!.control), ...sources.map(([, bytes]) => bytes)]);
    if (this.state.bibliography === identity) { return false; }
    const { bbl, log, tool } = bcf ? { ...await this.runBiber(bcf), tool: "biber" as const }
      : { ...await this.runBibtex(aux, new Map(sources), request!.databases), tool: "bibtex" as const };
    this.state.bibliography = identity;
    this.state.bibliographyProblems = deriveBibliographyProblems(tool, log);
    if (bbl) { await this.writeGenerated(`${stem}.bbl`, bbl); }
    return bbl !== undefined;
  }

  private async runBiber(bcf: Uint8Array): Promise<{ bbl: Uint8Array | undefined; log: string }> {
    const { bbl, log } = await runBiber({ stem: this.job.stem, ...deriveBiberFiles(bcf, this.job.files) });
    return { bbl: bbl && new TextEncoder().encode(repairBiberText(textOf(bbl))), log };
  }

  private async runBibtex(aux: ReadonlyMap<string, Uint8Array>, sources: Map<string, Uint8Array>, databases: readonly string[]): Promise<{ bbl: Uint8Array | undefined; log: string }> {
    const { stem } = this.job;
    const bibtex = await useEngine("bibtex");
    // A database the document itself wrote (filecontents) is only in TeX's folder.
    for (const name of databases) {
      const written = sources.has(name) ? undefined : await this.tex.read(name);
      if (written) { sources.set(name, written); }
    }
    await bibtex.stage(new Map([...sources, ...aux]));
    await bibtex.write(`${stem}.bbl`, new Uint8Array(0));
    const { log } = await bibtex.run(stem);
    return { bbl: await bibtex.read(`${stem}.bbl`), log: textOf(await bibtex.read(`${stem}.blg`)) || log };
  }

  /** Runs makeindex when the index entries changed since its last run; @returns whether it ran. */
  async updateIndex(): Promise<boolean> {
    const { stem, files } = this.job;
    const idx = await this.readGenerated(`${stem}.idx`);
    if (!idx) { return false; }
    const identity = await digest([idx]);
    if (this.state.index === identity) { return false; }
    const makeindex = await useEngine("makeindex");
    await makeindex.stage(new Map([...[...files].filter(([path]) => path.endsWith(".ist")), [`${stem}.idx`, idx] as const]));
    await makeindex.run(stem);
    this.state.index = identity;
    const ind = await makeindex.read(`${stem}.ind`);
    if (ind) { await this.writeGenerated(`${stem}.ind`, ind); }
    return ind !== undefined;
  }

  async listingsChanged(): Promise<boolean> {
    let changed = false;
    for (const extension of LISTINGS) {
      const text = textOf(await this.readGenerated(`${this.job.stem}.${extension}`));
      if ((this.state.listings.get(extension) ?? "") !== text) { changed = true; }
      this.state.listings.set(extension, text);
    }
    return changed;
  }
}

/** XeTeX's XDV as a PDF. */
async function convertXdv(job: LatexJob, xdv: Uint8Array): Promise<{ output: Uint8Array | undefined; log: string }> {
  const dvipdfm = await useEngine("dvipdfm");
  await dvipdfm.stage(job.files);
  await dvipdfm.write(`${job.stem}.pdf`, new Uint8Array(0));
  await dvipdfm.write(`${job.stem}.xdv`, xdv);
  return dvipdfm.run(`${job.stem}.xdv`);
}

/** The files among `names` that TeX Live has, by the package index. */
async function findUnreachable(names: readonly string[]): Promise<Set<string>> {
  if (names.length === 0) { return new Set(); }
  const index = textOf(await loadBundleIndex());
  return new Set(names.filter((name) => index.includes(`/${name}"`)));
}

async function runPasses(input: BrowserCompileInput, engine: LatexEngine, signal: AbortSignal | undefined): Promise<BrowserCompileResult> {
  const kind = ENGINE_OF[engine];
  const others = Object.values(ENGINE_OF).filter((other) => other !== kind);
  closeEngines(kind === "xetex" ? others : [...others, "dvipdfm"]);
  const job = deriveLatexJob(input.main, input.files);
  const key = [input.project, input.main, engine, readPreamble(textOf(input.files.get(input.main)))].join("\n");
  const state: Settled = settled?.key === key ? settled : { key, generated: new Map(), bibliographyProblems: [], listings: new Map() };
  // A compile that fails half way leaves files that do not belong together, so the state counts again only after a finished pass.
  settled = undefined;
  const tex = await useEngine(kind);
  await tex.stage(job.files, state.generated);
  const document = new Document(tex, job, state);
  let run: Awaited<ReturnType<TexEngine["run"]>> | undefined;
  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    // The engine hands back whatever output file it finds, so an earlier pass's is emptied first.
    await tex.write(`${job.stem}.${kind === "xetex" ? "xdv" : "pdf"}`, new Uint8Array(0));
    run = await tex.run(job.main);
    if (!run.output) { break; }
    // Each is checked on every pass, so none is skipped because another one changed.
    const changes = [await document.updateBibliography(), await document.updateIndex(), await document.listingsChanged()];
    if (signal?.aborted) { settled = state; throw signal.reason; }
    if (!changes.includes(true) && !asksForRerun(run.log)) { break; }
  }
  if (run?.output && kind === "xetex") {
    const converted = await convertXdv(job, run.output);
    run = { output: converted.output, log: `${run.log}\n${converted.log}` };
  }
  if (run?.output) { settled = state; }
  const log = run?.log ?? "";
  const problems = [...deriveLatexProblems(log, engine, run?.output !== undefined, await findUnreachable(missingFiles(log, engine))), ...state.bibliographyProblems]
    .map((problem) => problem.file === undefined ? problem : { ...problem, file: job.toProjectPath(problem.file) });
  return run?.output ? { pdf: run.output, problems } : { problems };
}

/** Compiles one LaTeX project after any compile already running; aborting `signal` rejects with its reason once the running pass ends or its grace is over. */
export function compileLatex(input: BrowserCompileInput, signal?: AbortSignal): Promise<BrowserCompileResult> {
  const run = queue.then(async (): Promise<BrowserCompileResult> => {
    signal?.throwIfAborted();
    let grace: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const limit = setTimeout(() => { timedOut = true; closeEngines(); }, COMPILE_LIMIT_MS);
    const onAbort = (): void => { grace = setTimeout(() => closeEngines(), CANCEL_GRACE_MS); };
    signal?.addEventListener("abort", onAbort, { once: true });
    try { return await runPasses(input, input.engine ?? "pdflatex", signal); }
    catch (error) {
      // A crashed or stopped engine is in an unknown state; the next compile starts new ones.
      if (!settled) { closeEngines(); }
      signal?.throwIfAborted();
      if (timedOut) { return { problems: [{ severity: "error", message: `LaTeX ran for ${COMPILE_LIMIT_MS / 60_000} minutes without finishing and was stopped.`, hint: "Look for a loop, or an \\input that includes itself." }] }; }
      throw error;
    } finally {
      clearTimeout(limit);
      clearTimeout(grace);
      signal?.removeEventListener("abort", onAbort);
    }
  });
  queue = run.catch(() => undefined);
  return run;
}
