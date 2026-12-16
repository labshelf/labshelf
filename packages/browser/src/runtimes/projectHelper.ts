// Builds the open project in the page when LabShelf Helper is not connected: the page's helper client, answering for the Helper with the LaTeX and
// Typst compilers of this folder. The Helper keeps every build whenever it is ready.
import { MAX_PROJECT_BYTES, type HelperCompileRequest, type HelperCompileResult, type HelperState, type ILatexHelper } from "@labshelf/core/helper";
import { formatError, type ILogger, type LibraryFileSystem, type LocatedProblem } from "@labshelf/core";
import type { BrowserCompileInput, BrowserCompileResult } from "./compileTypes.js";

const MODULE = "browser.runtimes";

/** What the page answers while it builds in place of the Helper: ready, with no TeX of its own and no optional capability. */
const PAGE_READY: HelperState = { state: "ready", helperVersion: "page", tex: { source: "none", complete: false }, host: "helper" };

const SKIPPED_FOLDERS = new Set([".git", ".labshelf"]);
const TEXT_FILE = /\.(?:tex|typ|bib|bst|sty|cls|bbx|cbx|lbx|ist|def|cfg|csv|dat|txt|json|ya?ml|toml|xml|svg)$/i;
/** What an earlier build on a computer left beside the main file; the page makes its own. A .bbl stays: a project without its .bib needs it. */
const BUILD_OUTPUT = /^(?:pdf|aux|log|fls|fdb_latexmk|synctex(?:\.gz)?|toc|lof|lot|out|nav|snm|vrb|blg|bcf|run\.xml|idx|ind|ilg)$/;

const isBuildOutput = (path: string, main: string): boolean => {
  const stem = `${main.replace(/\.[^./]+$/, "")}.`;
  return path.startsWith(stem) && path !== main && BUILD_OUTPUT.test(path.slice(stem.length));
};

interface ProjectFiles { read(main: string): Promise<Map<string, Uint8Array>> }

/** Reads a project folder, unsaved editor text included; a file whose size and time did not change keeps the bytes read before. */
function createProjectFiles(fs: Pick<LibraryFileSystem, "listDir" | "stat" | "readFile">, folder: string, readOpenText: (path: string) => string | undefined): ProjectFiles {
  const known = new Map<string, { signature: string; bytes: Uint8Array }>();
  return {
    async read(main) {
      const files = new Map<string, Uint8Array>();
      let total = 0;
      const add = async (path: string, signature: string, size: number, read: () => Promise<Uint8Array> | Uint8Array): Promise<void> => {
        total += size;
        if (total > MAX_PROJECT_BYTES) { throw new Error(`The project is larger than ${MAX_PROJECT_BYTES / (1024 * 1024)} MiB.`); }
        const before = known.get(path);
        const bytes = before?.signature === signature ? before.bytes : await read();
        known.set(path, { signature, bytes });
        files.set(path, bytes);
      };
      const walk = async (prefix: string): Promise<void> => {
        await Promise.all((await fs.listDir(`${folder}/${prefix}`.replace(/\/$/, ""))).map(async (name) => {
          const path = prefix + name;
          const stat = await fs.stat(`${folder}/${path}`);
          if (stat?.isDirectory) { if (!SKIPPED_FOLDERS.has(name)) { await walk(`${path}/`); } return; }
          if (!stat?.isFile || isBuildOutput(path, main)) { return; }
          const open = TEXT_FILE.test(path) ? readOpenText(path) : undefined;
          if (open === undefined) { await add(path, `file:${stat.size}:${stat.mtimeMs}`, stat.size, () => fs.readFile(`${folder}/${path}`)); }
          else { await add(path, `text:${open}`, open.length, () => new TextEncoder().encode(open)); }
        }));
      };
      await walk("");
      // Reading in parallel ends in any order; a stable one lets a build see that nothing changed.
      return new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
    },
  };
}

type PageCompiler = (input: BrowserCompileInput, signal: AbortSignal) => Promise<BrowserCompileResult>;

export interface ProjectHelperDeps {
  fs: Pick<LibraryFileSystem, "listDir" | "stat" | "readFile">;
  logger: ILogger;
  /** The unsaved text of a file open in an editor. */
  readOpenText(projectId: string, path: string): string | undefined;
  compile: PageCompiler;
  /** Called when the page builds for the first time in place of the Helper. */
  onFirstBuild(): void;
}

interface PageProject { files: ProjectFiles; running?: AbortController; last?: { request: string; files: ReadonlyMap<string, Uint8Array>; result: HelperCompileResult } }

const sameFiles = (a: ReadonlyMap<string, Uint8Array>, b: ReadonlyMap<string, Uint8Array>): boolean =>
  a.size === b.size && [...a].every(([path, bytes]) => b.get(path) === bytes);

const CANCELLED: HelperCompileResult = { status: "cancelled", problems: [], changed: [] };

function toCompileResult({ pdf, problems }: BrowserCompileResult, { main, haltOnError }: HelperCompileRequest): HelperCompileResult {
  const located = problems.map((problem): LocatedProblem => ({ ...problem, file: problem.file ?? main }));
  // As on a computer, a document with errors still shows its PDF unless the build stops at the first error.
  const stopped = haltOnError === true && problems.some((problem) => problem.severity === "error");
  return pdf && !stopped ? { status: "succeeded", problems: located, changed: [], pdf } : { status: "failed", problems: located, changed: [] };
}

const createOnce = (run: () => void): (() => void) => {
  let ran = false;
  return () => { if (!ran) { ran = true; run(); } };
};

async function buildInPage(project: PageProject, request: HelperCompileRequest, { compile, logger, onFirstBuild }: ProjectHelperDeps): Promise<HelperCompileResult> {
  const { projectId, main, engine, haltOnError } = request;
  project.running?.abort();
  const running = new AbortController();
  project.running = running;
  const started = Date.now();
  try {
    const files = await project.files.read(main);
    const key = [main, engine, haltOnError].join("\n");
    // The full build that follows a preview of the same text has nothing left to do.
    if (project.last?.request === key && sameFiles(project.last.files, files)) { return project.last.result; }
    if (running.signal.aborted) { return CANCELLED; }
    onFirstBuild();
    const result = toCompileResult(await compile({ project: projectId, main, files, ...(engine ? { engine } : {}) }, running.signal), request);
    project.last = { request: key, files, result };
    await logger.log("INFO", MODULE, "Built in the page", { projectId, main, status: result.status, ms: Date.now() - started });
    return result;
  } catch (error) {
    if (running.signal.aborted) { return CANCELLED; }
    await logger.error(MODULE, error, { action: "build in the page", projectId, main });
    return { status: "failed", changed: [], problems: [{ severity: "error", message: formatError(error), file: main }] };
  } finally {
    if (project.running === running) { delete project.running; }
  }
}

/** `native` while the Helper is ready, else the page's own compilers for the project calls; every other call stays with `native`. */
export function createProjectHelper(native: ILatexHelper, deps: ProjectHelperDeps): ILatexHelper {
  // Set when a connect finds no Helper; from then on the page builds until a later connect finds one.
  let page = false;
  const onFirstBuild = createOnce(deps.onFirstBuild);
  const projects = new Map<string, PageProject>();

  const overrides: Partial<ILatexHelper> = {
    async connect() {
      const state = await native.connect();
      page = state.state !== "ready";
      return page ? PAGE_READY : state;
    },
    status: () => page ? PAGE_READY : native.status(),
    async openProject(projectId, root) {
      if (!page) { return native.openProject(projectId, root); }
      projects.set(projectId, { files: createProjectFiles(deps.fs, root, (path) => deps.readOpenText(projectId, path)) });
      return { files: [] };
    },
    async closeProject(projectId) {
      const project = projects.get(projectId);
      if (!project) { return native.closeProject(projectId); }
      project.running?.abort();
      projects.delete(projectId);
    },
    // The page reads the open editors' text itself at each build.
    edit: async (projectId, ...rest) => { if (!projects.has(projectId)) { await native.edit(projectId, ...rest); } },
    save: async (projectId, path) => { if (!projects.has(projectId)) { await native.save(projectId, path); } },
    compile: (request, onProgress) => {
      const project = projects.get(request.projectId);
      return project ? buildInPage(project, request, { ...deps, onFirstBuild }) : native.compile(request, onProgress);
    },
    cancel: async (projectId) => {
      const project = projects.get(projectId);
      if (project) { project.running?.abort(); } else { await native.cancel(projectId); }
    },
  };
  return Object.assign(Object.create(native) as ILatexHelper, overrides);
}
