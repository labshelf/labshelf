// Runs live Space shares on the desktop: the Space list the share workflows see, the sync beside each connected Space share,
// and the share, leave and download actions of the Space pages (whose share dialog runs in the page).
import * as vscode from "vscode";

import {
  attachSpaceShare,
  createPaperFiles,
  createSpacePresencePort,
  createSpaceShareOps,
  type DownloadSpacePapersOutcome,
  type ShareConnection,
  type ShareFlowPorts,
  type SharedSpaceCatalog,
  type SpaceShareDeps,
  type SpaceShareOps,
} from "@labshelf/core";
import type { ActiveServices } from "../../command/index.js";
import type { SpaceSharingHost, SpacesService } from "../../spaces/index.js";
import type { WritingProjects } from "../../writing/index.js";
import { reportFailure } from "./commands.js";
import type { ActiveShares } from "./session.js";

/** The Spaces of the open library as the extension's Spaces service holds them. */
export type SpaceSource = Pick<SpacesService, "current" | "onDidChangeSpaces" | "provideSharing">;

/** Readable Spaces, Trash included, each with its absolute `spaces/<id>` folder. */
export function createSharedSpaceCatalog(source: Pick<SpaceSource, "current">): SharedSpaceCatalog {
  return {
    list: () => {
      const active = source.current();
      if (!active) { return []; }
      return active.store.list().flatMap((row) => row.state === "ready"
        ? [{ id: row.space.id, name: row.space.name, folder: active.spaceDir(row.space.id), ...(row.space.shared === undefined ? {} : { shared: row.space.shared }) }]
        : []);
    },
    reload: async () => { await source.current()?.store.reload(); },
  };
}

export interface SpaceShareHostDeps {
  /** Built after the shares; read only once a share connects or a page acts. */
  ports(): ShareFlowPorts;
  spaces: SpaceSource;
  services(): ActiveServices | undefined;
  projects: Pick<WritingProjects, "onDidChange">;
  shares: Pick<ActiveShares, "onDidChange" | "active">;
  /** The member's display name, stamped as the author of what the Space pages add. */
  author: () => string;
}

/** What a Space share runs on in the library open now; undefined with no library open. */
export function createSpaceShareDeps(deps: Omit<SpaceShareHostDeps, "author">): SpaceShareDeps | undefined {
  const active = deps.spaces.current();
  const services = deps.services();
  if (!active || !services) { return undefined; }
  const { library, mutations } = services;
  return {
    ports: deps.ports(),
    spaces: active.store,
    papers: () => library.snapshot.papers,
    onPapersChange: (listener) => library.onChange(() => listener()),
    onProjectsChange: (listener) => {
      const subscription = deps.projects.onDidChange(() => listener());
      return () => subscription.dispose();
    },
    readPdf: async (paperId) => {
      const record = library.snapshot.papers.get(paperId)?.record;
      if (!record || record.hasPdf === false) { return undefined; }
      try {
        return await mutations.fs.readFile(createPaperFiles(record.path, mutations.paths.join).pdf);
      } catch {
        // A PDF missing on this device is served by another member, if any holds it.
        return undefined;
      }
    },
  };
}

/** Starts the Space sync beside a connected Space share; disposing stops it. A project share gets nothing. */
export function attachSpaceShareOf(share: ShareConnection, deps: () => SpaceShareDeps | undefined): vscode.Disposable {
  if (share.kind !== "space") { return new vscode.Disposable(() => undefined); }
  const shareDeps = deps();
  if (!shareDeps) { return new vscode.Disposable(() => undefined); }
  return new vscode.Disposable(attachSpaceShare(share, shareDeps));
}

const nameOf = (ports: ShareFlowPorts, spaceId: string): string => ports.spaces?.list().find((space) => space.id === spaceId)?.name ?? spaceId;

function describeDownload({ added, present, missingPdfs, withoutInfo }: DownloadSpacePapersOutcome): string {
  const parts = [`${added.length} paper${added.length === 1 ? "" : "s"} added`];
  if (present.length > 0) { parts.push(`${present.length} already in the library`); }
  if (missingPdfs.length > 0) { parts.push(`${missingPdfs.length} without the PDF, since no member could send it: ${missingPdfs.join(", ")}`); }
  if (withoutInfo.length > 0) { parts.push(`${withoutInfo.length} left out, since no member sent their details (only papers and books can be shared)`); }
  return `${parts.join("; ")}.`;
}

/** The library folders a download can go into: papers/ and each folder under it. */
async function pickDestination(services: ActiveServices): Promise<string | undefined> {
  const { papersRoot, paths } = services.mutations;
  const items = [...services.library.snapshot.collections.keys()].sort().map((rel) => ({
    label: rel === "" ? "Library" : rel,
    dir: rel === "" ? papersRoot : paths.join(papersRoot, ...rel.split("/")),
  }));
  const picked = await vscode.window.showQuickPick(items, { placeHolder: "Library folder to download the papers into" });
  return picked?.dir;
}

type OpenSpaceOps = () => { ops: SpaceShareOps; services: ActiveServices };

/** The presence of each shared Space, over the connection of its share. */
function spacePresenceOf(deps: SpaceShareHostDeps): ReturnType<typeof createSpacePresencePort> {
  return createSpacePresencePort({
    presenceOf: (spaceId) => {
      const row = deps.spaces.current()?.store.list().find((read) => read.state === "ready" && read.space.id === spaceId);
      const shared = row?.state === "ready" ? row.space.shared : undefined;
      return shared === undefined ? undefined : deps.shares.active(shared)?.presence;
    },
    onConnectionsChange: (listener) => {
      const subscription = deps.shares.onDidChange(listener);
      return () => subscription.dispose();
    },
  });
}

/** Stops sharing on this device; the Space page confirmed it already. */
async function leaveSpace(deps: SpaceShareHostDeps, ops: OpenSpaceOps, spaceId: string): Promise<void> {
  const name = nameOf(deps.ports(), spaceId);
  try {
    await ops().ops.leave(spaceId);
    void vscode.window.showInformationMessage(`The Space "${name}" is no longer shared on this device.`);
  } catch (error) {
    reportFailure(deps.ports().logger, `stop sharing the Space "${name}"`, error, { spaceId });
  }
}

async function downloadSpacePapers(deps: SpaceShareHostDeps, ops: OpenSpaceOps, spaceId: string, what: Parameters<SpaceSharingHost["downloadSpacePapers"]>[1]): Promise<void> {
  const name = nameOf(deps.ports(), spaceId);
  try {
    const { ops: spaceOps, services } = ops();
    const destination = await pickDestination(services);
    if (destination === undefined) { return; }
    const outcome = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Downloading papers of "${name}"…` },
      () => spaceOps.download({ spaceId, what, destination }),
    );
    await services.reindexLibrary();
    void vscode.window.showInformationMessage(`Downloaded from "${name}": ${describeDownload(outcome)}`);
  } catch (error) {
    reportFailure(deps.ports().logger, `download the papers of the Space "${name}"`, error, { spaceId, what: what.kind });
  }
}

/** The share actions of the Space pages over the shares of this window. */
export function createSpaceSharingHost(deps: SpaceShareHostDeps): SpaceSharingHost {
  const ops: OpenSpaceOps = () => {
    const services = deps.services();
    const shareDeps = createSpaceShareDeps(deps);
    if (!services || !shareDeps) { throw new Error("No library is open."); }
    return { ops: createSpaceShareOps(shareDeps, () => services.mutations), services };
  };
  const presence = spacePresenceOf(deps);
  return {
    author: deps.author,
    setSpacePresence: presence.setSpacePresence,
    spacePeers: presence.spacePeers,
    onSpacePeersChange: presence.onSpacePeersChange,
    spaceShareState: (spaceId) => {
      const shareDeps = createSpaceShareDeps(deps);
      const services = deps.services();
      return shareDeps && services ? createSpaceShareOps(shareDeps, () => services.mutations).status(spaceId) : { shared: false, connected: false };
    },
    onSpaceShareChange: (listener) => {
      const subscriptions = [deps.shares.onDidChange(listener), deps.spaces.onDidChangeSpaces(() => listener())];
      return () => subscriptions.forEach((subscription) => subscription.dispose());
    },
    // The Space page's share dialog shows the outcome and any failure.
    shareSpace: (spaceId, signal) => ops().ops.share(spaceId, signal),
    leaveSpace: (spaceId) => leaveSpace(deps, ops, spaceId),
    downloadSpacePapers: (spaceId, what) => downloadSpacePapers(deps, ops, spaceId, what),
  };
}
