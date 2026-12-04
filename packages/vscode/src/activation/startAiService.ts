// Starts the AI subsystem for an already-built set of library services.
import * as vscode from "vscode";

import { createAiService, formatError } from "@labshelf/core";
import type { AiService, IEmbeddingProvider } from "@labshelf/core";

import type { ActiveServices } from "../command/index.js";
import type { LibraryEvents } from "../library/index.js";
import type { HostAdapters } from "./hostAdapters.js";

/** A running AI service and what stops its indexer. */
export interface StartedAiService { service: AiService; dispose: () => void }

// Spins up the AI service when a library is configured and AI is enabled in settings, with the given embedding model (word matching when
// absent). Resolution failures degrade the AI subsystem instead of breaking activation; the rest of the extension keeps working.
export async function startAiService(
  events: LibraryEvents,
  services: ActiveServices,
  adapters: HostAdapters,
  embedder?: IEmbeddingProvider,
): Promise<StartedAiService | null> {
  if (vscode.workspace.getConfiguration("labshelf.ai").get<boolean>("enabled") === false) return null;
  try {
    const storage = await adapters.openAiStorage(services.aiDatabasePath, services.fileSystem, services.logger);
    const result = createAiService({
      storage,
      listPapers: () => services.paperService.listPapers(),
      fileSystem: services.fileSystem,
      logger: services.logger,
      ...(embedder ? { embedder } : {}),
      pdfOpener: adapters.pdfOpener,
      resolvePdfPath: (paperId) => services.paperService.resolvePdfPath(paperId),
      subscribe: (onUpsert, onRemove) => {
        const subscriptions = vscode.Disposable.from(
          events.paperAdded.event((paper) => onUpsert(paper.id)),
          events.paperUpdated.event((paper) => onUpsert(paper.id)),
          events.paperDeleted.event((paper) => onRemove(paper.id)),
        );
        return () => subscriptions.dispose();
      },
    });
    return result;
  } catch (error) {
    void services.logger.log("WARN", "extension", "AI service failed to start", {
      message: formatError(error),
    });
    return null;
  }
}
