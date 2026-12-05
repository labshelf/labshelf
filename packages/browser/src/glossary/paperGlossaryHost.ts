// The browser reader's glossary port: glossary.json over the library file system, the generator from the pdf.js page text and the arXiv
// source facts, and the AI refine and summary called from this extension page. A glossary built on the paper's first open is refined at once
// when the capture popup left a pending intent for the paper, or the glossary mode is Automatic.
import {
  PdfTextExtractor, arxivSourceIdOf, createGlossaryGenerator, createPaperFiles, createPaperGlossaryStore, decideGlossaryOffer,
  deriveSha256Hex, formatError, joinWith, listKeyedConnections, refineGlossary, summarizeTerm,
  type AiCredentialStore, type AiFetch, type AiSettings, type ILogger, type LibraryFileSystem, type PaperRecord,
  type PaperSourceFactsPort, type PdfOpener, type ReaderHostPorts,
} from "@labshelf/core";
import type { GlossaryIntentStore } from "./glossaryOffer";

const LOG_MODULE = "browser.glossary";

type ReaderGlossaryPort = NonNullable<ReaderHostPorts["glossary"]>;
type PdfPages = { readonly hash: string; readonly pages: readonly { readonly page: number; readonly text: string }[] };
type RefineOutcome = { readonly ok: boolean; readonly reason?: string };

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
  const { fs, logger } = deps;
  const filesOf = async (paperId: string) => {
    const record = await deps.recordOf(paperId);
    return record ? createPaperFiles(record.path, joinWith("/")) : undefined;
  };
  const store = createPaperGlossaryStore({
    readText: async (path) => ((await fs.exists(path)) ? fs.readText(path) : undefined),
    writeText: (path, text) => fs.writeText(path, text),
    pathOf: async (paperId) => (await filesOf(paperId))?.glossary,
  });
  const extractor = new PdfTextExtractor(deps.pdfOpener, logger);

  const pdfText = async (paperId: string): Promise<PdfPages | null> => {
    const pdf = (await filesOf(paperId))?.pdf;
    if (pdf === undefined || !(await fs.exists(pdf))) { return null; }
    const bytes = await fs.readFile(pdf);
    // The hash goes first: pdf.js may take over the bytes.
    const hash = await deriveSha256Hex(bytes);
    const { pages } = await extractor.extract(paperId, bytes.slice());
    return { hash, pages };
  };

  const sourceFacts = deps.sourceFacts;
  const generator = createGlossaryGenerator({
    store,
    pdfText,
    ...(sourceFacts ? {
      sourceFacts: async (paperId: string) => {
        const record = await deps.recordOf(paperId);
        if (!record || arxivSourceIdOf(record) === undefined) { return null; }
        return (await sourceFacts.factsOf(record))?.glossary ?? null;
      },
    } : {}),
  });

  /** Refines with `connectionId`, or the glossary connection of the settings; the reason of a failure is returned, not shown. */
  const runRefine = async (paperId: string, connectionId?: string): Promise<RefineOutcome> => {
    const text = await pdfText(paperId);
    if (!text) { return { ok: false, reason: "The paper has no readable PDF." }; }
    const current = await store.read(paperId);
    if (current.readOnlyReason !== undefined) { return { ok: false, reason: current.readOnlyReason }; }
    const result = await refineGlossary(deps.ai, { paperId, pages: text.pages, glossary: current.glossary, ...(connectionId !== undefined ? { connectionId } : {}) });
    if (!result.ok) { return { ok: false, reason: result.reason }; }
    await store.update(paperId, () => result.glossary);
    return { ok: true };
  };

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
      const settings = await deps.ai.settings();
      aiAvailable = settings.glossary.mode !== "off" && (await listKeyedConnections(settings, deps.ai.credentials)).length > 0;
    } catch (err) {
      aiAvailable = false;
      void logger.error(LOG_MODULE, err, { op: "aiAvailable" });
    }
  };

  const refine = async (paperId: string): Promise<RefineOutcome> => {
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
