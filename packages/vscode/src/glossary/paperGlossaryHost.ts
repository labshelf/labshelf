// The VS Code paper glossary host: the glossary.json store over the library, its generator from the PDF text and the arXiv source facts, and the AI refine and summary; the reader's glossary port and the import's generation run over it.
import * as vscode from "vscode";

import {
  PdfTextExtractor, arxivSourceIdOf, createGlossaryGenerator, createPaperFiles, createPaperGlossaryStore,
  deriveSha256Hex, formatError, listKeyedConnections, refineGlossary, summarizeTerm,
  type AiCredentialStore, type AiFetch, type AiService, type AiSettings, type LibraryFileSystem, type LibraryStore, type PaperRecord,
  type PaperSourceFactsPort, type PdfOpener, type ReaderHostPorts, type ILogger,
} from "@labshelf/core";

const LOG_MODULE = "glossary/paper";

type ReaderGlossaryPort = NonNullable<ReaderHostPorts["glossary"]>;
type PdfPages = { readonly hash: string; readonly pages: readonly { readonly page: number; readonly text: string }[] };

export interface PaperGlossaryHostDeps {
  /** The open library's services: its index finds each paper's folder. */
  services: { library: Pick<LibraryStore, "paper">; logger: ILogger };
  fs: Pick<LibraryFileSystem, "readText" | "writeText" | "exists" | "readFile">;
  join: (folder: string, name: string) => string;
  pdfOpener: PdfOpener;
  /** The VS Code AI store: settings read before each request, the secret keys and the fetch the providers are called through. */
  ai: { settings(): Promise<AiSettings>; credentials: AiCredentialStore; fetch: AiFetch };
  /** The arXiv source facts; absent where arXiv cannot be fetched. */
  sourceFacts?: PaperSourceFactsPort;
  /** The running AI index, or null while it is off; term summaries search it. */
  search: () => Pick<AiService, "searchByText"> | null;
}

export interface PaperGlossaryHost {
  port: ReaderGlossaryPort;
  /** Generates the glossary of each added paper, one after another; failures are logged, never thrown. */
  generateForAdded(records: readonly Pick<PaperRecord, "id">[]): Promise<void>;
}

/** True when a glossary connection has a key and the glossary mode is not off. */
async function isAiAvailable(ai: PaperGlossaryHostDeps["ai"]): Promise<boolean> {
  const settings = await ai.settings();
  return settings.glossary.mode !== "off" && (await listKeyedConnections(settings, ai.credentials)).length > 0;
}

/** Builds the host over one open library. */
export function createPaperGlossaryHost(deps: PaperGlossaryHostDeps): PaperGlossaryHost {
  const { services, fs, join } = deps;
  const recordOf = (paperId: string): PaperRecord | undefined => services.library.paper(paperId)?.record;
  const folderOf = (paperId: string): string | undefined => recordOf(paperId)?.path;
  const filesOf = (paperId: string) => { const folder = folderOf(paperId); return folder === undefined ? undefined : createPaperFiles(folder, join); };
  const store = createPaperGlossaryStore({
    readText: async (path) => ((await fs.exists(path)) ? fs.readText(path) : undefined),
    writeText: (path, text) => fs.writeText(path, text),
    pathOf: async (paperId) => filesOf(paperId)?.glossary,
  });
  const extractor = new PdfTextExtractor(deps.pdfOpener, services.logger);

  const pdfText = async (paperId: string): Promise<PdfPages | null> => {
    const pdf = filesOf(paperId)?.pdf;
    if (pdf === undefined) { return null; }
    if (!(await fs.exists(pdf))) { return null; }
    const bytes = await fs.readFile(pdf);
    // The hash goes first: the opener may take over the bytes.
    const hash = await deriveSha256Hex(bytes);
    const { pages } = await extractor.extract(paperId, bytes);
    return { hash, pages };
  };

  const sourceFacts = deps.sourceFacts;
  const generator = createGlossaryGenerator({
    store,
    pdfText,
    ...(sourceFacts ? {
      sourceFacts: async (paperId: string) => {
        const record = recordOf(paperId);
        if (!record || arxivSourceIdOf(record) === undefined) { return null; }
        return (await sourceFacts.factsOf(record))?.glossary ?? null;
      },
    } : {}),
  });

  const generate = async (paperId: string, force: boolean): Promise<string> => {
    const result = await generator.generate(paperId, { force });
    if (result === "failed") { await services.logger.error(LOG_MODULE, new Error("Glossary generation failed"), { paperId }); }
    return result;
  };

  const refine = async (paperId: string): Promise<{ readonly ok: boolean; readonly reason?: string }> => {
    const fail = (reason: string): { ok: false } => {
      void vscode.window.showErrorMessage(`LabShelf: The glossary could not be refined: ${reason}`);
      // The reason is shown here, so the reader adds no second notice.
      return { ok: false };
    };
    const text = await pdfText(paperId);
    if (!text) { return fail("the paper has no readable PDF."); }
    const current = await store.read(paperId);
    if (current.readOnlyReason !== undefined) { return fail(current.readOnlyReason); }
    const result = await refineGlossary(deps.ai, { paperId, pages: text.pages, glossary: current.glossary });
    if (!result.ok) { return fail(result.reason); }
    await store.update(paperId, () => result.glossary);
    return { ok: true };
  };

  const search = async (text: string, limit: number): Promise<readonly { paperId: string; page?: number; text: string }[]> => {
    const service = deps.search();
    if (!service) { return []; }
    const matches = await service.searchByText(text, limit);
    return matches.flatMap((match) => (match.text ? [{ paperId: match.paperId, ...(match.page !== undefined ? { page: match.page } : {}), text: match.text }] : []));
  };

  let aiAvailable = false;
  const refreshAi = async (): Promise<void> => {
    try {
      aiAvailable = await isAiAvailable(deps.ai);
    } catch (err) {
      aiAvailable = false;
      await services.logger.error(LOG_MODULE, err, { message: "AI availability check failed" });
    }
  };

  // `refine` is offered only while the AI is available; each read checks it again, so the reader's next post sees a change.
  const port: ReaderGlossaryPort = {
    async read(paperId) {
      await refreshAi();
      return store.read(paperId);
    },
    update: (paperId, change) => store.update(paperId, change),
    generate,
    get refine() { return aiAvailable ? refine : undefined; },
    async summarize(term) {
      const { definition, by } = await summarizeTerm({ ...deps.ai, search }, term, { useAi: aiAvailable });
      return { definition, by };
    },
  } as ReaderGlossaryPort;

  return {
    port,
    async generateForAdded(records) {
      for (const record of records) {
        try {
          await generate(record.id, false);
        } catch (err) {
          await services.logger.error(LOG_MODULE, err, { paperId: record.id, message: formatError(err) });
        }
      }
    },
  };
}

// One host per active services object; the import reaches it here without a new field on the services.
const hosts = new WeakMap<object, PaperGlossaryHost>();

/** Registers the host of one active services object. */
export function registerPaperGlossaryHost(services: object, host: PaperGlossaryHost): void {
  hosts.set(services, host);
}

/** @returns the host registered for the services, or undefined when none is. */
export function paperGlossaryHostOf(services: object): PaperGlossaryHost | undefined {
  return hosts.get(services);
}
