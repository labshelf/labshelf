/** Compiles a LaTeX project into its build folder and puts the PDF next to the main file only when the build succeeds. */
import { promises as fs } from "node:fs";
import * as path from "node:path";

import {
  type BuildCommand, createLatexBuildCommand, createLatexPreviewCommand, type LatexBuildResult, type PartialBuild,
} from "../build.js";
import { writeFileAtomic } from "../../library/node/index.js";
import type { ILogger } from "../../ports/index.js";
import { derivePageMarksFileName } from "../pageMarks.js";
import { deriveSectionBuildStateFileName } from "../sectionState.js";
import type { LatexToolchain } from "../toolchain.js";
import { readDeckPageMap, writePageMarksPackage } from "./pageMarks.js";
import { buildPreambleFormat, deriveShownPdfName, runSectionPreview, withIncludeOnlyFile, writeSectionBuildStatePackage } from "./preview.js";
import { buildLatexProject, type ProblemPlaces } from "./run.js";

interface PreviewPlanInput {
  toolchain: LatexToolchain;
  projectFolder: string;
  main: string;
  /** The user's explicit include-only selection. */
  includeOnly?: string;
  outDir: string;
  haltOnError?: boolean;
  signal: AbortSignal;
  logger: ILogger;
}

interface PreviewPlan {
  command: BuildCommand;
  /** The chapter to hand the format through the include-only file; the command carries it when no format is used. */
  includeOnlyFile: string | undefined;
}

async function planLatexPreview(input: PreviewPlanInput): Promise<PreviewPlan | undefined> {
  const base = path.basename(input.main, path.extname(input.main));
  const aux = path.join(input.outDir, `${base}.aux`);
  if (!await fs.stat(aux).then(() => true, () => false)) {
    await input.logger.log("INFO", MODULE, "LaTeX preview falls back to a full build: no .aux yet", { main: input.main, aux });
    return undefined;
  }
  const includeOnly = input.includeOnly;
  const mainPath = path.join(input.projectFolder, input.main);
  const found = await buildPreambleFormat({ ...input, mainPath });
  const format = found && { name: found.name, searchPath: `${found.dir}${path.delimiter}` };
  const command = createLatexPreviewCommand(input.toolchain.engine, path.basename(input.main), input.outDir, { includeOnly, format, haltOnError: input.haltOnError });
  return { command, includeOnlyFile: format ? includeOnly : undefined };
}

export interface LatexBuildRequest extends PartialBuild {
  toolchain: LatexToolchain;
  projectFolder: string;
  /** The main file, relative to the project folder. */
  main: string;
  /** A preview runs the engine once, without bibliography or reruns; a full build runs latexmk. Full when absent. */
  mode?: "preview" | "full";
  /** The file being edited, relative to the project folder. */
  editedFile?: string;
  /** 1-based line of the edit in `editedFile`. */
  editedLine?: number;
  /** Receives every file the build writes except the final PDF. */
  outDir: string;
  signal: AbortSignal;
  logger: ILogger;
  /** The command latexmk runs biber's WASM build through; the TeX's own biber when absent. */
  biber?: readonly string[];
  /** Stops the LaTeX engine at the first error. */
  haltOnError?: boolean;
  /** Variables set over the extension's environment for this build alone (e.g. TEXINPUTS); process.env is never changed. */
  env?: NodeJS.ProcessEnv;
}

const MODULE = "writing/build";

/** Puts a built PDF next to main; a full build's also becomes the base later section previews swap into. */
async function publishPdf(request: LatexBuildRequest, places: ProblemPlaces, base: string, result: LatexBuildResult, full: boolean): Promise<LatexBuildResult> {
  if (result.status !== "succeeded") { return result; }
  const bytes = await fs.readFile(result.pdf);
  const pdf = path.join(places.workDir, `${base}.pdf`);
  await writeFileAtomic(pdf, bytes);
  if (full) { await writeFileAtomic(path.join(request.outDir, deriveShownPdfName(base)), bytes); }
  return { ...result, pdf };
}

/** Why a preview must build the whole document: it has no edit to scope to, or no full PDF exists to swap pages into. */
async function wholeDocumentReason(request: LatexBuildRequest, base: string): Promise<string | undefined> {
  if (request.editedFile === undefined || request.editedLine === undefined) { return "no-edit"; }
  const hasFullPdf = await fs.stat(path.join(request.outDir, deriveShownPdfName(base))).then(() => true, () => false);
  return hasFullPdf ? undefined : "no full PDF yet";
}

/** The project folder before the inherited search path, so a root in a subfolder finds the project's `.bib` by name; bibtex runs in main's folder. */
function deriveBibInputs(request: LatexBuildRequest): string {
  // PLATFORM: an empty last entry makes kpathsea add the TeX tree's default path.
  return [request.projectFolder, request.env?.BIBINPUTS ?? process.env.BIBINPUTS ?? ""].join(path.delimiter);
}

// A section that shares page layout needs a document preview to preserve its surroundings.
async function build(request: LatexBuildRequest, places: ProblemPlaces, base: string): Promise<{ result: LatexBuildResult; mode: string }> {
  const reason = request.mode === "preview" ? await wholeDocumentReason(request, base) : undefined;
  if (reason) { await request.logger.log("INFO", MODULE, `LaTeX preview builds the whole document: ${reason}`, { main: request.main, reason }); }
  const isPreview = request.mode === "preview" && !reason;
  if (isPreview) {
    const section = await runSectionPreview(request, places, base);
    if (section) { return { result: section, mode: "section" }; }
  }
  const preview = isPreview ? await planLatexPreview(request) : undefined;
  // INVARIANT: a document preview can change pagination without refreshing the full build's section state.
  // INVARIANT: a preview writes no page map and keeps the last full run's.
  if (preview) { await fs.rm(path.join(request.outDir, deriveSectionBuildStateFileName(base)), { force: true }); }
  if (!preview) { await Promise.all([writeSectionBuildStatePackage(request.outDir), writePageMarksPackage(request.outDir)]); }
  // TRAP: latexmk skips a run when the sources are unchanged, which would leave no map after a build from before the marks package: such a run is forced.
  const unmapped = !preview && !(await fs.stat(path.join(request.outDir, derivePageMarksFileName(base))).then(() => true, () => false));
  const { biber, ...partial } = request;
  const command = preview?.command ?? createLatexBuildCommand(request.toolchain, path.basename(request.main), request.outDir, {
    ...partial, ...(unmapped && { force: true }), capturesSectionState: true, capturesPageMarks: true, ...(biber && { biber: { command: biber, root: request.projectFolder } }),
    bibInputs: deriveBibInputs(request),
  });
  const run = (): Promise<LatexBuildResult> => buildLatexProject(request, places, { job: base, command });
  const built = await (preview ? withIncludeOnlyFile(request.outDir, preview.includeOnlyFile, run) : run());
  const pageMap = !preview && built.status === "succeeded" ? await readDeckPageMap(request.outDir, base, places.workDir, request.logger) : undefined;
  const result = pageMap ? { ...built, pageMap } : built;
  return { result: await publishPdf(request, places, base, result, !preview), mode: preview ? "preview" : "full" };
}

export async function runLatexBuild(request: LatexBuildRequest): Promise<LatexBuildResult> {
  const mainFile = path.join(request.projectFolder, request.main);
  const places: ProblemPlaces = { projectFolder: request.projectFolder, workDir: path.dirname(mainFile), mainFile };
  const base = path.basename(request.main, path.extname(request.main));
  const started = Date.now();
  await fs.mkdir(request.outDir, { recursive: true });
  // INVARIANT: a preview changes the build files behind latexmk's back, so its database goes and the next full build reruns.
  const dropDatabase = (): Promise<void> => fs.rm(path.join(request.outDir, `${base}.fdb_latexmk`), { force: true });
  const { result, mode } = await build(request, places, base).catch(async (error: unknown) => {
    if (request.mode === "preview") { await dropDatabase(); }
    throw error;
  });
  // TRAP: latexmk records a failed step (e.g. biber blocked by macOS) and refuses every later run until a source changes.
  // A bibliography error that still gave a PDF counts too, so a fixed `.bib` reruns bibtex or biber.
  const failedStep = result.status === "failed" || (result.status === "succeeded" && result.problems.some((problem) => problem.kind === "bibliography"));
  if (mode !== "full" || failedStep) { await dropDatabase(); }
  const errors = result.status === "cancelled" ? 0 : result.problems.filter((problem) => problem.severity === "error").length;
  await request.logger.log(result.status === "failed" ? "WARN" : "INFO", MODULE, `LaTeX build ${result.status}`, {
    main: mainFile, engine: request.toolchain.engine, mode, outDir: request.outDir, errors, ms: Date.now() - started,
  });
  return result;
}
