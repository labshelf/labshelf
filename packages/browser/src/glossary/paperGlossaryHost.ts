// The browser reader's glossary port: glossary.json over the library file system, the generator from the pdf.js page text and the arXiv
// source facts, and the AI refine and summary called from this extension page. A glossary built on the paper's first open is refined at once
// when the capture popup left a pending intent for the paper, or the glossary mode is Automatic.
import {
  createPaperGlossaryRuntime, decideGlossaryOffer, formatError, joinWith, listKeyedConnections, summarizeTerm,
  type AiCredentialStore, type AiFetch, type AiSettings, type ILogger, type LibraryFileSystem, type PaperGlossaryRefineOutcome, type PaperRecord,
  type PaperSourceFactsPort, type PdfOpener, type ReaderHostPorts,
} from "@labshelf/core";
import type { GlossaryIntentStore } from "./glossaryOffer";

const LOG_MODULE = "browser.glossary";

type ReaderGlossaryPort = NonNullable<ReaderHostPorts["glossary"]>;

export interface BrowserPaperGlossaryDeps {
  fs: Pick<LibraryFileSystem, "readText" | "writeText" | "exists" | "readFile">;
  /** The paper's record; its folder holds glossary.json and the PDF. */
  recordOf(paperId: string): Promise<PaperRecord | undefined>;
  /** Opens the PDF with the page's pdf.js. */
  pdfOpener: PdfOpener;
  /** The browser's AI settings, keys and fetch. INVARIANT: `fetch` calls the global fetch as a bare function. */
  ai: { settings(): Promise<AiSettings>; credentials: AiCredentialStore; fetch: AiFetch };
  /** The arXiv source facts; absent in a build preview. */
  sourceFacts?: PaperSourceFactsPort;
  /** The capture popup's pending intents. */
  intents: GlossaryIntentStore;
  /** Shows a reader notice. */
  notify(message: string): void;
  logger: ILogger;
}

/** Builds the reader's glossary port over the browser library. */
export function createBrowserPaperGlossaryPort(deps: BrowserPaperGlossaryDeps): ReaderGlossaryPort {
  const { logger } = deps;
  const { store, generator, refine: runRefine, isAiAvailable } = createPaperGlossaryRuntime({
    fs: deps.fs, join: joinWith("/"), recordOf: deps.recordOf, pdfOpener: deps.pdfOpener, ai: deps.ai, logger,
    ...(deps.sourceFacts ? { sourceFacts: deps.sourceFacts } : {}),
  });

  /** The connection a first-open refinement uses: the pending intent's, or in Automatic mode the picked or first keyed one. */
  const pendingConnection = async (paperId: string): Promise<string | undefined> => {
    const [intent, settings] = await Promise.all([deps.intents.read(paperId), deps.ai.settings()]);
    if (intent) { await deps.intents.clear(paperId); }
    if (settings.glossary.mode === "off") { return undefined; }
    if (intent) { return intent.connectionId; }
    const offer = decideGlossaryOffer(settings, await listKeyedConnections(settings, deps.ai.credentials), [paperId]);
    return offer.kind === "auto" ? offer.connection.id : undefined;
  };

  /** After the first open built the glossary: refines it when asked for; a failure is shown once and leaves the built glossary. */
  const refineOnFirstOpen = async (paperId: string): Promise<void> => {
    try {
      const connectionId = await pendingConnection(paperId);
      if (connectionId === undefined) { return; }
      const outcome = await runRefine(paperId, connectionId);
      if (!outcome.ok) { deps.notify(`The glossary could not be refined with AI: ${outcome.reason ?? "unknown error"}`); }
    } catch (err) {
      void logger.error(LOG_MODULE, err, { paperId, op: "refineOnOpen" });
      deps.notify(`The glossary could not be refined with AI: ${formatError(err)}`);
    }
  };

  let aiAvailable = false;
  const refreshAi = async (): Promise<void> => {
    try {
      aiAvailable = await isAiAvailable();
    } catch (err) {
      aiAvailable = false;
      void logger.error(LOG_MODULE, err, { op: "aiAvailable" });
    }
  };

  const refine = async (paperId: string): Promise<PaperGlossaryRefineOutcome> => {
    const outcome = await runRefine(paperId);
    return outcome.ok ? outcome : { ok: false, reason: `The glossary could not be refined: ${outcome.reason ?? "unknown error"}` };
  };

  // `refine` is offered only while the AI is available; each read checks it again, so the reader's next post sees a change.
  return {
    async read(paperId) {
      await refreshAi();
      return store.read(paperId);
    },
    update: (paperId, change) => store.update(paperId, change),
    // INVARIANT: the reader asks a non-forced generate only on its first open of a paper without a glossary file; Regenerate forces.
    async generate(paperId, force) {
      const result = await generator.generate(paperId, { force });
      if (result === "failed") { void logger.error(LOG_MODULE, new Error("Glossary generation failed"), { paperId }); }
      if (result === "written" && !force) { await refineOnFirstOpen(paperId); }
      return result;
    },
    get refine() { return aiAvailable ? refine : undefined; },
    async summarize(term) {
      // The browser keeps no AI index, so a summary searches nothing and uses the AI only.
      const { definition, by } = await summarizeTerm({ ...deps.ai, search: async () => [] }, term, { useAi: aiAvailable });
      return { definition, by };
    },
  } as ReaderGlossaryPort;
}
