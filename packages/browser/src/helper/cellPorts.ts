// The cell runner the browser pages share: one LabShelf Helper connection per page, the Run port the core hosts call and the Python install.
import { DEFAULT_CELL_TIMEOUT_MS, formatError, type CellLanguage, type ICellRunner, type ILogger, type RunCellPort } from "@labshelf/core";
import { showToast } from "@labshelf/core/dom";
import type { ILatexHelper } from "@labshelf/core/helper";
import { createBrowserLatexHelper } from "./client";

const MODULE = "browser.helper";
/** A preview re-runs a cell while a control moves, so it gets a shorter limit. */
const PREVIEW_TIMEOUT_MS = 20_000;
/** A cell with no project runs in the helper's temp folder: `paper:<id>` names that scope. */
const TEMP_SCOPE = "paper:notes";
const NO_HELPER = "LabShelf Helper is not ready. Install it from the extension's settings page, then run the cell again.";

export interface BrowserCellPorts {
  /** Runs a cell in the helper's temp folder. */
  runCell: RunCellPort;
  /** Runs a cell in the folder of the open project `projectId`. */
  runCellIn(projectId: string): RunCellPort;
  /** Drops the helper's `language` session of the note `noteKey`; it does not wait for a run in flight. */
  restartCell(noteKey: string, language: CellLanguage): Promise<void>;
  /** Evaluates or checks one piece of TeX on the note's Mathematica session through the helper; aborting `signal` drops the reply. */
  runMath: NonNullable<ICellRunner["runMath"]>;
  /** Lists the variables of the note's live `language` session; `none` without connecting or launching the helper when it is not connected. */
  variables: NonNullable<ICellRunner["variables"]>;
  /** Installs the helper's Python and says when it is done; a second call while one runs does nothing. */
  installPython(): void;
  /** The page's shared helper client, built on first use and not connected; deck exports read its status. */
  helper(): ILatexHelper;
}

/** The browser's ICellRunner: runs a code cell through LabShelf Helper; aborting the signal makes the helper client post cancelCell. */
export function createHelperCellRunner(helper: ILatexHelper): ICellRunner {
  return {
    run: (request, opts) => helper.runCell({ code: request.code, cwd: opts.cwd, timeoutMs: opts.timeoutMs, language: request.language, noteKey: request.noteKey, ...(request.params !== undefined && { params: request.params }), ...(request.preview === true && { preview: true }), ...(request.options !== undefined && { options: request.options }) }, opts.signal),
    restart: (noteKey, language) => helper.restartCell(noteKey, language),
    runMath: (request, signal) => helper.evalMath({ noteKey: request.noteKey, cwd: TEMP_SCOPE, op: request.op, tex: request.tex }, signal ?? new AbortController().signal),
    variables: (noteKey, language) => helper.listVariables(noteKey, language),
    // The helper disposes its sessions when its input closes.
    dispose: () => Promise.resolve(),
  };
}

function createCellPorts(createHelper: () => ILatexHelper, logger: ILogger): BrowserCellPorts {
  // The helper connection opens on the first Run or install, so hosts that never run a cell never build it.
  let helper: ILatexHelper | undefined;
  const use = (): ILatexHelper => (helper ??= createHelper());
  const ready = async (): Promise<void> => {
    const state = use().status() ?? await use().connect().catch((error: unknown) => {
      void logger.log("WARN", MODULE, "LabShelf Helper is unreachable for a cell", { error: formatError(error) });
      return undefined;
    });
    if (state?.state !== "ready") { throw new Error(NO_HELPER); }
  };
  const runIn = (cwd: string): RunCellPort => async (request, signal) => {
    await ready();
    return createHelperCellRunner(use()).run(request, { cwd, signal, timeoutMs: request.preview ? PREVIEW_TIMEOUT_MS : DEFAULT_CELL_TIMEOUT_MS });
  };
  let installing = false;
  return {
    helper: use,
    runCell: runIn(TEMP_SCOPE),
    runCellIn: runIn,
    async restartCell(noteKey, language) {
      await ready();
      await createHelperCellRunner(use()).restart(noteKey, language);
    },
    async runMath(request, signal) {
      await ready();
      return createHelperCellRunner(use()).runMath!(request, signal);
    },
    async variables(noteKey, language) {
      // A listing never connects or launches the helper: without a ready connection nothing lives to list.
      if (helper?.status()?.state !== "ready") { return { state: "none" }; }
      return createHelperCellRunner(helper).variables!(noteKey, language);
    },
    installPython() {
      if (installing) { return; }
      installing = true;
      void ready().then(() => use().installPython(() => undefined)).then(
        () => showToast("Python is installed. Press Run again on the cell.", "ok"),
        (error: unknown) => {
          void logger.error(MODULE, error, { action: "install python" });
          showToast(`Python could not be installed — ${formatError(error)}`, "error");
        },
      ).finally(() => { installing = false; });
    },
  };
}

let shared: BrowserCellPorts | undefined;

/** @returns the page's cell ports; the helper connects when the first cell runs. */
export function getBrowserCellPorts(logger: ILogger): BrowserCellPorts {
  shared ??= createCellPorts(() => createBrowserLatexHelper(logger), logger);
  return shared;
}
