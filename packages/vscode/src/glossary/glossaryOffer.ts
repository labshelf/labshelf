// The AI glossary offer after a user add: one message per import batch (Use AI / Not now / Don't ask again), a pick of the keyed connections when there are several, Automatic running without asking, and a first-use notice of what is sent.
import * as vscode from "vscode";

import {
  decideGlossaryOffer, formatError, listKeyedConnections,
  type AiConnection, type AiCredentialStore, type AiSettings, type ILogger, type PaperRecord,
} from "@labshelf/core";
import { formatTruncated } from "../command/manualMetadataEntry.js";
import { paperGlossaryHostOf } from "./paperGlossaryHost.js";

const LOG_MODULE = "glossary/offer";
/** Set once the person has seen what the glossary AI sends; the notice shows before the first request ever. */
export const GLOSSARY_AI_NOTICE_KEY = "labshelf.glossary.aiNoticeShown";

const USE_AI = "Use AI";
const NOT_NOW = "Not now";
const DONT_ASK = "Don't ask again";
const CONTINUE = "Continue";

export interface GlossaryOfferDeps {
  /** The AI settings store: read before each offer, written by Don't ask again and by a connection pick. */
  ai: { read(): Promise<AiSettings>; write(settings: AiSettings): Promise<void>; credentials: AiCredentialStore };
  /** Holds the first-use notice flag. */
  globalState: Pick<vscode.Memento, "get" | "update">;
}

export type GlossaryOfferPaper = Pick<PaperRecord, "id"> & { readonly title?: string | undefined };

/** What the offer runs over: the generation of the added papers, then the refinement of each. */
export interface GlossaryOfferTarget {
  /** Settles once the added papers' glossaries are generated; never rejects. */
  generated: Promise<void>;
  /** Refines one paper's glossary with the glossary connection of the settings. */
  refine(paperId: string): Promise<{ readonly ok: boolean; readonly reason?: string }>;
  logger: ILogger;
}

/**
 * Offers the AI glossary for papers the person just added: asks once in On demand mode, runs at once in Automatic,
 * does nothing with mode Off or without a keyed connection. Refinement waits for generation and runs in one cancellable
 * progress over the batch; failures are listed in one error message.
 */
export async function offerGlossaryAi(deps: GlossaryOfferDeps, papers: readonly GlossaryOfferPaper[], target: GlossaryOfferTarget): Promise<void> {
  const settings = await deps.ai.read();
  const keyed = await listKeyedConnections(settings, deps.ai.credentials);
  const offer = decideGlossaryOffer(settings, keyed, papers.map((paper) => paper.id));
  if (offer.kind === "none") { return; }
  let connection: AiConnection;
  if (offer.kind === "ask") {
    const picked = await askConnection(deps, settings, papers, offer.connections);
    if (!picked) { return; }
    connection = picked;
  } else {
    connection = offer.connection;
  }
  if (!(await confirmFirstUse(deps, connection))) { return; }
  await target.generated;
  await refineBatch(papers, target);
}

/** @returns the connection to use, or undefined when the person declines; Don't ask again turns the mode off. */
async function askConnection(
  deps: GlossaryOfferDeps, settings: AiSettings, papers: readonly GlossaryOfferPaper[], connections: readonly AiConnection[],
): Promise<AiConnection | undefined> {
  const subject = papers.length === 1 ? `'${formatTruncated(papers[0]!.title ?? papers[0]!.id, 60)}'` : `${papers.length} papers`;
  const choice = await vscode.window.showInformationMessage(`LabShelf: Generate the glossary of ${subject} with AI?`, USE_AI, NOT_NOW, DONT_ASK);
  if (choice === DONT_ASK) {
    await deps.ai.write({ ...settings, glossary: { ...settings.glossary, mode: "off" } });
    return undefined;
  }
  if (choice !== USE_AI) { return undefined; }
  if (connections.length === 1) { return connections[0]; }
  const item = await vscode.window.showQuickPick(
    connections.map((connection) => ({ label: connection.name, connection })),
    { placeHolder: "Which AI connection writes the glossary?" },
  );
  if (!item) { return undefined; }
  // The refinement uses the glossary connection of the settings, so the pick becomes it.
  if (settings.glossary.connectionId !== item.connection.id) {
    await deps.ai.write({ ...settings, glossary: { ...settings.glossary, connectionId: item.connection.id } });
  }
  return item.connection;
}

/** Before the first request ever, a modal tells what is sent and where; @returns false when the person closes it. */
async function confirmFirstUse(deps: GlossaryOfferDeps, connection: AiConnection): Promise<boolean> {
  if (deps.globalState.get<boolean>(GLOSSARY_AI_NOTICE_KEY)) { return true; }
  const choice = await vscode.window.showInformationMessage(
    `LabShelf: The glossary AI sends ${connection.name} the paper's candidate sentences and symbols.`,
    { modal: true, detail: `Only sentences that look like definitions or name a glossary term, and the symbols found, are sent to the connection "${connection.name}". The PDF itself is never sent.` },
    CONTINUE,
  );
  if (choice !== CONTINUE) { return false; }
  await deps.globalState.update(GLOSSARY_AI_NOTICE_KEY, true);
  return true;
}

async function refineBatch(papers: readonly GlossaryOfferPaper[], target: GlossaryOfferTarget): Promise<void> {
  const failures: string[] = [];
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "LabShelf", cancellable: true },
    async (progress, token) => {
      for (const [index, paper] of papers.entries()) {
        if (token.isCancellationRequested) { break; }
        const title = formatTruncated(paper.title ?? paper.id, 40);
        progress.report({ message: `Refining the glossary${papers.length > 1 ? ` ${index + 1} of ${papers.length}` : ""}: "${title}"` });
        try {
          const result = await target.refine(paper.id);
          if (!result.ok) { failures.push(`"${title}"${result.reason ? ` (${result.reason})` : ""}`); }
        } catch (err) {
          failures.push(`"${title}" (${formatError(err)})`);
          await target.logger.error(LOG_MODULE, err, { paperId: paper.id });
        }
      }
    },
  );
  if (failures.length > 0) {
    void vscode.window.showErrorMessage(`LabShelf: The glossary could not be refined for ${failures.join(", ")}.`);
  }
}

let registered: GlossaryOfferDeps | undefined;

/** Registers the deps the import's offer runs with; activation calls it once. */
export function registerGlossaryOffer(deps: GlossaryOfferDeps): vscode.Disposable {
  registered = deps;
  return { dispose: () => { if (registered === deps) { registered = undefined; } } };
}

/**
 * The import hook: offers the AI glossary for the added papers over the services' glossary host. Does nothing when
 * no host or no offer deps are registered; failures are logged, never thrown.
 */
export async function offerGlossaryAiAfterAdd(
  services: { logger: ILogger }, papers: readonly GlossaryOfferPaper[], generated: Promise<void>,
): Promise<void> {
  const host = paperGlossaryHostOf(services);
  const deps = registered;
  if (!host || !deps || papers.length === 0) { return; }
  const refine = async (paperId: string): Promise<{ readonly ok: boolean; readonly reason?: string }> => {
    // Reading refreshes the host's AI check, which decides whether refine is offered.
    await host.port.read(paperId);
    const run = host.port.refine;
    return run ? run(paperId) : { ok: false, reason: "the glossary AI is not available" };
  };
  try {
    await offerGlossaryAi(deps, papers, { generated, refine, logger: services.logger });
  } catch (err) {
    await services.logger.error(LOG_MODULE, err, { message: "Glossary AI offer failed" });
  }
}
