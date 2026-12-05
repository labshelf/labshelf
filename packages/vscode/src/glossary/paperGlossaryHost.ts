// The VS Code paper glossary host: the glossary.json store over the library, its generator from the PDF text and the arXiv source facts, and the AI refine and summary; the reader's glossary port and the import's generation run over it.
import * as vscode from "vscode";

import {
  createPaperGlossaryRuntime, formatError, summarizeTerm,
  type AiCredentialStore, type AiFetch, type AiService, type AiSettings, type LibraryFileSystem, type LibraryStore, type PaperGlossaryRefineOutcome,
  type PaperRecord, type PaperSourceFactsPort, type PdfOpener, type ReaderHostPorts, type ILogger,
} from "@labshelf/core";

const LOG_MODULE = "glossary/paper";

type ReaderGlossaryPort = NonNullable<ReaderHostPorts["glossary"]>;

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
  /**
   * Refines one paper's glossary with the glossary connection of the settings, whether or not the reader offers refine.
   * `notify` (default true) shows the failure reason in a VS Code error; a batch caller that lists failures itself passes false.
   */
  refine(paperId: string, options?: { readonly notify?: boolean }): Promise<PaperGlossaryRefineOutcome>;
}

/** Builds the host over one open library. */
export function createPaperGlossaryHost(deps: PaperGlossaryHostDeps): PaperGlossaryHost {
  const { services } = deps;
  const { store, generator, refine: runRefine, isAiAvailable } = createPaperGlossaryRuntime({
    fs: deps.fs, join: deps.join, recordOf: (paperId) => services.library.paper(paperId)?.record,
    pdfOpener: deps.pdfOpener, ai: deps.ai, logger: services.logger,
    ...(deps.sourceFacts ? { sourceFacts: deps.sourceFacts } : {}),
  });

  const generate = async (paperId: string, force: boolean): Promise<string> => {
    const result = await generator.generate(paperId, { force });
    if (result === "failed") { await services.logger.error(LOG_MODULE, new Error("Glossary generation failed"), { paperId }); }
    return result;
  };

  const refine = async (paperId: string, options?: { readonly notify?: boolean }): Promise<PaperGlossaryRefineOutcome> => {
    const outcome = await runRefine(paperId);
    if (outcome.ok) { return outcome; }
    const reason = outcome.reason ?? "unknown error";
    if (options?.notify === false) { return { ok: false, reason }; }
    void vscode.window.showErrorMessage(`LabShelf: The glossary could not be refined: ${reason}`);
    // The reason is shown here, so the reader adds no second notice.
    return { ok: false };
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
      aiAvailable = await isAiAvailable();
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
    get refine() { return aiAvailable ? (paperId: string) => refine(paperId) : undefined; },
    async summarize(term) {
      const { definition, by } = await summarizeTerm({ ...deps.ai, search }, term, { useAi: aiAvailable });
      return { definition, by };
    },
  } as ReaderGlossaryPort;

  return {
    port,
    refine,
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
