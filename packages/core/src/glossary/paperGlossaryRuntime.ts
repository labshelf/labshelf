// The runtime-neutral paper glossary set-up both apps share: glossary.json over the library file system, the generator from the PDF page text
// and the arXiv source facts, the AI refine and the check whether the glossary AI is available. Hosts add their notices and lifecycle.
import { listKeyedConnections, type AiFetch } from "../ai/aiClient.js";
import { PdfTextExtractor } from "../ai/ingestion.js";
import type { AiSettings } from "../ai/aiSettings.js";
import type { AiCredentialStore } from "../ai/credentials.js";
import { deriveSha256Hex } from "../hash/index.js";
import type { PdfOpener } from "../import/pdf/index.js";
import { createPaperFiles } from "../library/layout.js";
import type { PaperRecord } from "../model/index.js";
import { arxivSourceIdOf, type PaperSourceFactsPort } from "../paperSource/load.js";
import type { ILogger, LibraryFileSystem } from "../ports/index.js";
import { refineGlossary } from "./ai/refine.js";
import { createGlossaryGenerator } from "./extract/generate.js";
import { createPaperGlossaryStore, type GlossaryStore } from "./paperGlossaryStore.js";

export type PaperGlossaryPages = { readonly hash: string; readonly pages: readonly { readonly page: number; readonly text: string }[] };
export type PaperGlossaryRefineOutcome = { readonly ok: boolean; readonly reason?: string };

export interface PaperGlossaryRuntimeDeps {
  fs: Pick<LibraryFileSystem, "readText" | "writeText" | "exists" | "readFile">;
  join: (folder: string, name: string) => string;
  /** The paper's record; its folder holds glossary.json and the PDF. */
  recordOf(paperId: string): Promise<PaperRecord | undefined> | PaperRecord | undefined;
  pdfOpener: PdfOpener;
  /** The app's AI settings, keys and fetch. */
  ai: { settings(): Promise<AiSettings>; credentials: AiCredentialStore; fetch: AiFetch };
  /** The arXiv source facts; absent where arXiv cannot be fetched. */
  sourceFacts?: PaperSourceFactsPort;
  logger: ILogger;
}

export interface PaperGlossaryRuntime {
  store: GlossaryStore<string>;
  /** The PDF's hash and page text, or null when the paper has no PDF. */
  pdfText(paperId: string): Promise<PaperGlossaryPages | null>;
  generator: ReturnType<typeof createGlossaryGenerator>;
  /** Refines with `connectionId`, or the glossary connection of the settings; the reason of a failure is returned, never shown. */
  refine(paperId: string, connectionId?: string): Promise<PaperGlossaryRefineOutcome>;
  /** True when a glossary connection has a key and the glossary mode is not off. */
  isAiAvailable(): Promise<boolean>;
}

/** Builds the paper glossary runtime over one library. */
export function createPaperGlossaryRuntime(deps: PaperGlossaryRuntimeDeps): PaperGlossaryRuntime {
  const { fs, join } = deps;
  const filesOf = async (paperId: string) => {
    const record = await deps.recordOf(paperId);
    return record ? createPaperFiles(record.path, join) : undefined;
  };
  const store = createPaperGlossaryStore({
    readText: async (path) => ((await fs.exists(path)) ? fs.readText(path) : undefined),
    writeText: (path, text) => fs.writeText(path, text),
    pathOf: async (paperId) => (await filesOf(paperId))?.glossary,
  });
  const extractor = new PdfTextExtractor(deps.pdfOpener, deps.logger);

  const pdfText = async (paperId: string): Promise<PaperGlossaryPages | null> => {
    const pdf = (await filesOf(paperId))?.pdf;
    if (pdf === undefined || !(await fs.exists(pdf))) { return null; }
    const bytes = await fs.readFile(pdf);
    // The hash goes first and the opener gets a copy: it may take over the bytes.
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

  const refine = async (paperId: string, connectionId?: string): Promise<PaperGlossaryRefineOutcome> => {
    const text = await pdfText(paperId);
    if (!text) { return { ok: false, reason: "The paper has no readable PDF." }; }
    const current = await store.read(paperId);
    if (current.readOnlyReason !== undefined) { return { ok: false, reason: current.readOnlyReason }; }
    const result = await refineGlossary(deps.ai, { paperId, pages: text.pages, glossary: current.glossary, ...(connectionId !== undefined ? { connectionId } : {}) });
    if (!result.ok) { return { ok: false, reason: result.reason }; }
    await store.update(paperId, () => result.glossary);
    return { ok: true };
  };

  const isAiAvailable = async (): Promise<boolean> => {
    const settings = await deps.ai.settings();
    return settings.glossary.mode !== "off" && (await listKeyedConnections(settings, deps.ai.credentials)).length > 0;
  };

  return { store, pdfText, generator, refine, isAiAvailable };
}
