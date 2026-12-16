// Answers the Space page's share actions in the browser: share (the page's dialog shows the invite), leave, the share state, and downloading a shared Space's papers into a library folder.
// CONTRACT: documents/contracts/spaces.md#sharing
import {
  createListeners, createSpacePresencePort, createSpaceShareOps, formatError, PAPERS_DIR, ROOT_LABEL,
  type ILogger, type MutationContext, type PaperRecord, type ShareConnections, type SpacePapersDownload, type SpaceShareDeps, type SpacesHostPort,
} from "@labshelf/core";
import { pickQuickEntry, reportFailure, showToast } from "@labshelf/core/dom";

export type SpaceSharingPort = Required<Pick<SpacesHostPort,
  "shareSpace" | "leaveSpace" | "spaceShareState" | "onSpaceShareChange" | "downloadSpacePapers" | "setSpacePresence" | "spacePeers" | "onSpacePeersChange">>;

export interface SpaceSharingOptions {
  deps: SpaceShareDeps;
  /** The page's share connections, whose presence the Space pages show; an observer tab holds none, so it shows no peers. */
  shares: Pick<ShareConnections, "active"> & { onChange(listener: () => void): () => void };
  /** Fires when a share or its connection changes and after every re-read of the Spaces. */
  onShareChange(listener: () => void): () => void;
  mutationContext(): MutationContext;
  /** The library folders under papers/, the root excluded. */
  libraryFolders(): Array<{ label: string; path: string }>;
  /** Caches the downloaded records and re-reads the library. */
  papersAdded(records: readonly PaperRecord[]): Promise<void>;
  logger: ILogger;
}

const MODULE = "spaces.sharing";

/** Stops sharing on this device; the Space page confirmed it already. */
async function leave(options: SpaceSharingOptions, ops: ReturnType<typeof createSpaceShareOps>, id: string, changed: () => void): Promise<void> {
  const name = options.deps.ports.spaces?.list().find((space) => space.id === id)?.name ?? "this Space";
  try { await ops.leave(id); } finally { changed(); }
  showToast(`"${name}" is no longer shared on this device.`, "ok");
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

async function download(options: SpaceSharingOptions, ops: ReturnType<typeof createSpaceShareOps>, id: string, what: SpacePapersDownload): Promise<void> {
  const items = [{ label: ROOT_LABEL, path: PAPERS_DIR }, ...options.libraryFolders()]
    .map((folder) => ({ label: folder.label, icon: (folder.path === PAPERS_DIR ? "library" : "folder") as "library" | "folder", value: folder.path }));
  const destination = await pickQuickEntry(items, { title: "Download papers", placeholder: "Pick the library folder they go into" });
  if (destination === undefined) { return; }
  const outcome = await ops.download({ spaceId: id, what, destination });
  await options.papersAdded(outcome.added);
  void options.logger.log("INFO", MODULE, "Downloaded the papers of a shared Space", {
    spaceId: id, kind: what.kind, added: outcome.added.length, present: outcome.present.length, missingPdfs: outcome.missingPdfs.length,
  });
  const parts = [`Added ${count(outcome.added.length, "paper")}`];
  if (outcome.present.length > 0) { parts.push(`${count(outcome.present.length, "paper")} already in the library`); }
  if (outcome.missingPdfs.length > 0) { parts.push(`no peer sent the PDF of ${outcome.missingPdfs.join(", ")}`); }
  if (outcome.withoutInfo.length > 0) { parts.push(`${outcome.withoutInfo.length} left out, since no member sent their details (only papers and books can be shared)`); }
  showToast(`${parts.join("; ")}.`, outcome.missingPdfs.length > 0 ? "info" : "ok");
}

/** The Space share actions of the page's Spaces host port. */
export function createSpaceSharingPort(options: SpaceSharingOptions): SpaceSharingPort {
  const ops = createSpaceShareOps(options.deps, options.mutationContext);
  const listeners = createListeners();
  const changed = (): void => listeners.emit();
  const presence = createSpacePresencePort({
    presenceOf: (spaceId) => {
      const row = options.deps.spaces.list().find((read) => read.state === "ready" && read.space.id === spaceId);
      const shared = row?.state === "ready" ? row.space.shared : undefined;
      return shared === undefined ? undefined : options.shares.active(shared)?.presence;
    },
    onConnectionsChange: (listener) => options.shares.onChange(listener),
  });
  return {
    setSpacePresence: presence.setSpacePresence,
    spacePeers: presence.spacePeers,
    onSpacePeersChange: presence.onSpacePeersChange,
    // The Space page's share dialog shows the outcome and any failure.
    shareSpace: async (id, signal) => { try { return await ops.share(id, signal); } finally { changed(); } },
    leaveSpace: (id) => reportFailure("stop sharing the Space", () => leave(options, ops, id, changed)),
    spaceShareState: (id) => ops.status(id),
    onSpaceShareChange: (listener) => {
      const stops = [listeners.add(listener), options.onShareChange(listener)];
      return () => stops.forEach((stop) => stop());
    },
    downloadSpacePapers: (id, what) => download(options, ops, id, what).catch(async (error: unknown) => {
      await options.logger.error(MODULE, error, { action: "download the papers of a shared Space", spaceId: id, kind: what.kind });
      showToast(`Could not download the papers: ${formatError(error)}`, "error");
    }),
  };
}
