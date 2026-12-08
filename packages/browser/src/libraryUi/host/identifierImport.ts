// Imports a paper by identifier through core's network import: the site fetches through its broker, the extension's own pages directly. The library page's Add by identifier and an identifier pasted into an editor both run it.
import {
  COMPANION_FETCH_HOSTS, CORS_METADATA_HOSTS, PAPERS_DIR, createDoiFinder, createPaperFinder, findPaperByIdentifier, importNetworkInput, isUnderDir, parsePastedIdentifier,
  type ILogger, type ImportDeps, type ImportOutcome, type MutationContext, type PaperRecord,
} from "@labshelf/core";
import type { NoteLibraryPort } from "@labshelf/core/dom";
import { getExtensionPort, runsOnSite } from "../../platform/extensionPort";
import { cachePaperRecords, createLibraryMutationContext, listCachedPaperRecords } from "../../storage";
import { CompanionNeeded, createFetchBroker } from "../../platform/fetchBroker";
import { readSiteHelper } from "../../helper/client";

export interface IdentifierImportDeps {
  /** On the site its fetch broker: CORS hosts direct, the others through the extension or the Helper, else CompanionNeeded. */
  fetch: typeof fetch;
  context(): MutationContext;
  /** Caches the records the import wrote, so the library lists them. */
  cache(records: PaperRecord[]): Promise<void>;
}

/** The site fetches through its broker; the extension's own pages hold the host permissions and fetch every source directly. */
export function createIdentifierImportDeps(log: ILogger): IdentifierImportDeps {
  return {
    fetch: runsOnSite()
      ? createFetchBroker({
        fetch: (...args) => fetch(...args), extension: getExtensionPort(), helper: readSiteHelper(), corsHosts: CORS_METADATA_HOSTS, proxiedHosts: COMPANION_FETCH_HOSTS,
      })
      : (...args) => fetch(...args),
    context: () => createLibraryMutationContext(log),
    cache: cachePaperRecords,
  };
}

/** The parts of a paper's import that need no PDF parse: only identifiers reach core's import here, never a link to a PDF. */
function refusePdfParse(): never {
  throw new Error("This page imports papers by identifier only");
}

/**
 * Runs core's identifier import of `input` into `folder` (papers/ when it lies elsewhere) over the library's `papers`, caching an added record.
 * @returns the outcome, with the notice of a source the broker could not reach for want of a companion
 */
export async function runIdentifierImport(
  input: string, folder: string, papers: PaperRecord[], deps: IdentifierImportDeps,
): Promise<{ outcome: ImportOutcome; companionNotice: string | undefined }> {
  let companionNeeded: CompanionNeeded | undefined;
  const watched: typeof fetch = async (request, init) => {
    try {
      return await deps.fetch(request, init);
    } catch (error) {
      if (error instanceof CompanionNeeded) companionNeeded ??= error;
      throw error;
    }
  };
  const importDeps: ImportDeps = { parse: refusePdfParse, findByDoi: createDoiFinder(papers), findPaper: createPaperFinder(papers), takenIds: () => papers.map((p) => p.id) };
  const target = isUnderDir(folder, PAPERS_DIR, "/") ? folder : PAPERS_DIR;
  const outcome = await importNetworkInput(
    { ctx: deps.context(), tmpDir: "", download: { fetch: watched }, importDeps: () => importDeps, records: () => papers },
    input, target,
  );
  if (outcome.status === "added") await deps.cache([outcome.record]);
  return { outcome, companionNotice: companionNeeded?.message };
}

// The editors and the library list share one page (the site and the extension's library page), where no runtime message or channel reaches the sender.
const importedListeners = new Set<(record: PaperRecord) => void>();

/** Listens for a paper an editor's pasted identifier added to the library; returns a disposer. */
export function onPaperImported(listener: (record: PaperRecord) => void): () => void {
  importedListeners.add(listener);
  return () => { importedListeners.delete(listener); };
}

/**
 * Adds the paper an identifier names to papers/ without asking anything (an identifier pasted into a source file or a note).
 * An added paper is announced to `onPaperImported`, so the library list shows it right away.
 * @returns the added record, or the library's own when it already held the paper; rejects when the import failed
 */
export async function importPaperRecordByIdentifier(input: string, log: ILogger, deps: IdentifierImportDeps = createIdentifierImportDeps(log)): Promise<PaperRecord> {
  const papers = await listCachedPaperRecords();
  // A DOI or arXiv id the library already holds needs no lookup; the import's own duplicate check covers the other identifiers.
  const identifier = parsePastedIdentifier(input);
  const held = identifier && findPaperByIdentifier(papers, identifier);
  if (held) return held;
  const { outcome, companionNotice } = await runIdentifierImport(input.trim(), PAPERS_DIR, papers, deps);
  switch (outcome.status) {
    case "added": {
      for (const listener of importedListeners) listener(outcome.record);
      return outcome.record;
    }
    case "duplicate": {
      const existing = papers.find((paper) => paper.id === outcome.existingId);
      if (existing) return existing;
      throw new Error("The library holds that paper but could not read it.");
    }
    case "failed": throw new Error(companionNotice ?? outcome.error);
    case "skipped": throw new Error("Nothing to import was found.");
  }
}

/** The library as a note's paste of a DOI or arXiv id reaches it: the cached paper the identifier names, else the one its import adds. */
export function createNoteLibraryPort(log: ILogger): NoteLibraryPort {
  return {
    findByIdentifier: async (input) => {
      const identifier = parsePastedIdentifier(input);
      return identifier && findPaperByIdentifier(await listCachedPaperRecords(), identifier);
    },
    importByIdentifier: (input) => importPaperRecordByIdentifier(input, log),
  };
}
