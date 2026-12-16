/**
 * The sharing host over the core share workflows: project share state and operations, paper-folder link operations, the host
 * that composes them, and the notices for store failures.
 */
import type { ShareConnection, ShareConnectionState } from "../collab/session/index.js";
import type { MirrorApp } from "../collab/mirror/index.js";
import type { ProjectEntry } from "../writing/project/index.js";
import type { ProjectShareState, JoinProjectResult, ShareHost, ShareProjectResult, ShareLinkImportResult } from "./libraryShareHost.js";
import { joinSharedProject, leaveSharedProject, startProjectShare, type JoinOutcome } from "./projectShareFlows.js";
import { isSharedProject, readCurrentInvite, type SharedProject, type ShareFlowPorts } from "./sharedProjects.js";
import { OPEN_SHARE_FAILURE, describeRefusedShareLink, describeSharedImport, listShareableFolders, createShareLink, type FolderShareSources } from "./folderShare.js";
import type { ImportShareLinkOptions, ImportShareLinkResult } from "./shareImport.js";
import { deriveShareLinkOfEntry, loadShareRegistry, removeShare, type ShareRegistryStore } from "./shareFlows.js";
import { buildDeckShare, uploadDeckShare } from "./deckShare.js";
import { deckTitleOf } from "./deckQr.js";
import { formatDeckSize, parseDeck } from "../decks/index.js";
import type { ShareBackend, ShareReader } from "./shareBackend.js";
import type { ILogger } from "../ports/index.js";
import { isUnderDir } from "../library/index.js";
import type { PaperRecord } from "../model/index.js";
import type { RelayAccount } from "../relay/index.js";
import { createInvitations, type Invitations } from "./invitations.js";

const TRASHED = "This project is in the trash.";
const UNREADABLE = "LabShelf cannot read this project's settings.";

/** Undefined when the project may be shared or left here. */
function deriveIneligibleReason(entry: ProjectEntry): string | undefined {
  if (entry.kind !== "ready") { return UNREADABLE; }
  return entry.settings.trashed ? TRASHED : undefined;
}

/** `app` is the app asking: another of its own windows holding the folder writes the same files, so that is no problem. */
function mirrorProblem(mirror: ShareConnectionState["mirror"], app: MirrorApp | undefined): string | undefined {
  if (mirror.kind === "stopped") { return `Edits are not written to disk: ${mirror.reason}`; }
  if (mirror.kind === "running") { return undefined; }
  if (mirror.holder !== "tab" && mirror.holder.app === app) { return undefined; }
  const who = mirror.holder === "tab" ? "Another tab of this browser" : mirror.holder.app === "vscode" ? "VS Code" : "The browser";
  return `${who} mirrors this project's files; edits here are not written to disk.`;
}

/** The name a project goes by in messages. */
export function deriveProjectName(entry: ProjectEntry): string {
  return entry.kind === "ready" ? entry.settings.title ?? entry.settings.id : entry.folder.split(/[\\/]/).filter(Boolean).pop() ?? entry.folder;
}

/** What keeps a connected share's edits from this device's storage or disk; undefined when nothing does. `app` is the asking app, when known. */
export function deriveConnectionProblem(connection: ShareConnection, app?: MirrorApp): string | undefined {
  const state = connection.state();
  return state.persistenceFailure ?? mirrorProblem(state.mirror, app);
}

function deriveProjectShare(entry: ProjectEntry, connection: ShareConnection | undefined): ProjectShareState {
  const reason = deriveIneligibleReason(entry);
  if (reason !== undefined) { return { kind: "ineligible", reason }; }
  if (entry.kind !== "ready" || entry.settings.shared === undefined) { return { kind: "notShared" }; }
  return deriveSharedState(connection);
}

/** The state of a shared project or Space: connected or not, and what keeps its edits from storage or disk. */
export function deriveSharedState(connection: ShareConnection | undefined): { kind: "shared"; connected: boolean; problem?: string } {
  if (!connection) { return { kind: "shared", connected: false }; }
  const problem = deriveConnectionProblem(connection);
  return { kind: "shared", connected: connection.state().status === "open", ...(problem === undefined ? {} : { problem }) };
}

const LOG_MODULE = "library-ui.sharing";
const UNKNOWN = "This project is not in the open library.";
const BUSY = "This shared project is busy; try again in a moment.";
const NOT_SHARED = "This project is not shared.";
const NOT_CONNECTED = "Connect this shared project before handing out its invite.";

export interface ProjectShareDeps {
  ports: ShareFlowPorts;
  /** The project's key on every surface: its folder. */
  idOf(entry: ProjectEntry): string;
  open(entry: ProjectEntry): Promise<void>;
}

export type ProjectShareOps = Pick<
  ShareHost, "projects" | "projectStatus" | "shareProject" | "inviteLink" | "joinProject" | "leaveProject" | "openProject"
  | "invitations" | "onInvitationsChange" | "acceptInvitation" | "declineInvitation" | "inviteByEmail" | "contacts" | "invitationsEnabled"
  | "setInvitationsEnabled"
>;

/** Publishes the own card after a connect; a failure is logged and leaves the share as it is. */
function publishAfterConnect(invitations: Invitations, logger: ILogger, connection: ShareConnection | undefined): Promise<void> {
  if (!connection) { return Promise.resolve(); }
  return invitations.publishCard(connection).catch((error: unknown) => logger.error(LOG_MODULE, error, { op: "publishCard", shareId: connection.shareId }));
}

async function shareEntry(ports: ShareFlowPorts, entry: ProjectEntry, signal: AbortSignal, publish: (c: ShareConnection) => Promise<void>): Promise<ShareProjectResult> {
  const reason = deriveIneligibleReason(entry);
  if (reason !== undefined || entry.kind !== "ready") { throw new Error(reason ?? UNKNOWN); }
  const { shared } = entry.settings;
  if (shared !== undefined && ports.shares.isBusy(shared)) { throw new Error(BUSY); }
  const outcome = await startProjectShare(ports, { folder: entry.folder, shared, signal });
  if (outcome.kind === "shared") { await publish(outcome.connection); }
  return outcome.kind === "shared" ? { kind: "shared", invite: outcome.invite } : { kind: outcome.kind };
}

/** Runs a join and maps its outcome to the joined project's host key and name. */
async function joinProject(
  { ports, idOf }: ProjectShareDeps, logger: ILogger, op: string, join: () => Promise<JoinOutcome>, publish?: (c: ShareConnection | undefined) => Promise<void>,
): Promise<JoinProjectResult> {
  let folder: string | undefined;
  try {
    const outcome = await join();
    if (outcome.kind === "refused") { return outcome; }
    folder = outcome.folder;
    if (outcome.place === "space") {
      const space = ports.spaces?.list().find((candidate) => candidate.folder === outcome.folder);
      if (!space) { throw new Error("LabShelf joined the share but cannot find its Space in the open library."); }
      return { kind: outcome.kind, id: space.id, name: space.name, place: "space" };
    }
    // INVARIANT: the join workflow reloads the catalog, so the joined folder is listed once it resolves.
    const entry = ports.projects.list().find((candidate) => candidate.folder === outcome.folder);
    if (!entry) { throw new Error("LabShelf joined the share but cannot find its project in the open library."); }
    if (publish && isSharedProject(entry)) { await publish(ports.shares.active(entry.settings.shared)); }
    return { kind: outcome.kind, id: idOf(entry), name: deriveProjectName(entry) };
  } catch (error) {
    void logger.error(LOG_MODULE, error, { op, folder });
    throw error;
  }
}

/** Runs `run` on the project with this id, logging and rethrowing a failure with what it was acting on. */
async function actOnProject<T>(deps: ProjectShareDeps, logger: ILogger, op: string, id: string, run: (entry: ProjectEntry) => Promise<T>): Promise<T> {
  const entry = deps.ports.projects.list().find((candidate) => deps.idOf(candidate) === id);
  try {
    if (!entry) { throw new Error(UNKNOWN); }
    return await run(entry);
  } catch (error) {
    const shareId = entry?.kind === "ready" ? entry.settings.shared : undefined;
    void logger.error(LOG_MODULE, error, { op, folder: entry?.folder, shareId });
    throw error;
  }
}

function requireShared(ports: ShareFlowPorts, entry: ProjectEntry): SharedProject {
  if (!isSharedProject(entry)) { throw new Error(deriveIneligibleReason(entry) ?? NOT_SHARED); }
  if (ports.shares.isBusy(entry.settings.shared)) { throw new Error(BUSY); }
  return entry;
}

/** The current invite link of a shared project that is connected and not busy. */
async function currentInviteOf(ports: ShareFlowPorts, entry: ProjectEntry): Promise<string> {
  const connection = isSharedProject(entry) ? ports.shares.active(entry.settings.shared) : undefined;
  if (!connection) { throw new Error(NOT_CONNECTED); }
  requireShared(ports, entry);
  return readCurrentInvite(ports, connection);
}

type ProjectOpName = "projects" | "projectStatus" | "shareProject" | "inviteLink" | "joinProject" | "leaveProject" | "openProject";

function createInvitationOps(deps: ProjectShareDeps, logger: ILogger, invitations: Invitations): Omit<ProjectShareOps, ProjectOpName> {
  return {
    invitations: () => invitations.invitations(),
    onInvitationsChange: (listener) => invitations.onInvitationsChange(listener),
    // The invitations object publishes the card itself, since it knows the share it joined.
    acceptInvitation: (id, signal) => joinProject(deps, logger, "acceptInvitation", () => invitations.acceptInvitation(id, signal)),
    declineInvitation: (id) => invitations.declineInvitation(id),
    inviteByEmail: (id, email) => actOnProject(deps, logger, "inviteByEmail", id, async (entry) => {
      const link = await currentInviteOf(deps.ports, entry);
      return invitations.inviteByEmail({ link, title: deriveProjectName(entry), email });
    }),
    contacts: () => invitations.contacts(),
    invitationsEnabled: () => invitations.invitationsEnabled(),
    setInvitationsEnabled: (on) => invitations.setInvitationsEnabled(on),
  };
}

/** `invitations` defaults to one built over the ports; an app passes its own, which outlives the host. */
export function createProjectShareOps(deps: ProjectShareDeps, logger: ILogger, invitations: Invitations = createInvitations(deps.ports)): ProjectShareOps {
  const { ports, idOf, open } = deps;
  const publish = (connection: ShareConnection | undefined) => publishAfterConnect(invitations, logger, connection);
  const act = <T>(op: string, id: string, run: (entry: ProjectEntry) => Promise<T>) => actOnProject(deps, logger, op, id, run);

  return {
    projects: async () => ports.projects.list()
      .filter((entry) => entry.kind === "ready" && !entry.settings.trashed)
      .map((entry) => ({ id: idOf(entry), name: deriveProjectName(entry), shared: isSharedProject(entry) })),
    projectStatus: async (id) => {
      const entry = ports.projects.list().find((candidate) => idOf(candidate) === id);
      if (!entry) { return { kind: "ineligible", reason: UNKNOWN }; }
      const shareId = entry.kind === "ready" ? entry.settings.shared : undefined;
      return deriveProjectShare(entry, shareId === undefined ? undefined : ports.shares.active(shareId));
    },
    shareProject: (id, signal) => act("shareProject", id, (entry) => shareEntry(ports, entry, signal, publish)),
    inviteLink: (id) => act("inviteLink", id, (entry) => currentInviteOf(ports, entry)),
    joinProject: (invite, signal) => joinProject(deps, logger, "joinProject", () => joinSharedProject(ports, invite, signal), publish),
    leaveProject: (id) => act("leaveProject", id, async (entry) => {
      const shared = requireShared(ports, entry);
      await leaveSharedProject(ports, { folder: shared.folder, shareId: shared.settings.shared });
    }),
    openProject: (id) => act("openProject", id, open),
    ...createInvitationOps(deps, logger, invitations),
  };
}

export interface FolderShareLinkDeps {
  papers(): readonly PaperRecord[];
  papersRoot: string;
  sep: string;
  sources: FolderShareSources;
  registry: ShareRegistryStore;
  relay: { require(): Promise<RelayAccount | undefined>; connected(): Promise<RelayAccount | undefined> };
  /** Apps pass core resolveRelayBackend; tests pass a memory relay. */
  backendFor(account: RelayAccount | undefined): (relayUrl: string) => ShareBackend;
  readerFor(relayUrl: string): ShareReader;
  importLink(options: Pick<ImportShareLinkOptions, "text" | "readerFor" | "onProgress">): Promise<ImportShareLinkResult>;
  refresh(): Promise<void>;
  openFolder(path: string): Promise<void>;
  /** Reads the deck at `deckPath` (its deck.html) and exports it to one HTML file; `name` is the deck folder's name, the title when the deck has none. Absent where the app does not share decks. */
  exportDeck?(deckPath: string): Promise<{ source: string; html: string; name: string }>;
}

export type FolderShareLinkOps = Pick<ShareHost, "shareableFolder" | "shareFolder" | "shareDeck" | "sharedLinks" | "revokeLink" | "importLink" | "openFolder">;

const MODULE = "share";

async function describeImport(deps: FolderShareLinkDeps, result: ImportShareLinkResult): Promise<ShareLinkImportResult> {
  if (result.status === "refused") { return { kind: "failed", message: describeRefusedShareLink(result.error) }; }
  if (result.status === "openFailed") { return { kind: "failed", message: OPEN_SHARE_FAILURE[result.error] }; }
  const { summary, withAnnotations } = result;
  if (summary.added.length > 0) { await deps.refresh(); }
  const text = describeSharedImport(summary, summary.folder ? deps.sources.paths.basename(summary.folder) : "", withAnnotations);
  return summary.folder === undefined ? { kind: "imported", summary: text } : { kind: "imported", summary: text, folder: summary.folder };
}

function shareFolderOp(deps: FolderShareLinkDeps, logger: ILogger, eligible: (path: string) => unknown): FolderShareLinkOps["shareFolder"] {
  return async (path, withAnnotations, onProgress) => {
    if (!eligible(path)) { throw new Error("This folder holds no papers to share."); }
    const account = await deps.relay.require();
    if (!account) { return { kind: "noRelay" }; }
    const papers = deps.papers();
    try {
      const link = await createShareLink({
        // CONTRACT: documents/contracts/share-link.md#link — links live on the share Worker, never on the relay Worker.
        papers, folder: path, withAnnotations, sources: deps.sources, relayUrl: account.shareWorker.url, backendFor: deps.backendFor(account),
        registry: deps.registry, logger, onStage: (stage) => onProgress({ stage }),
      });
      return { kind: "shared", link };
    } catch (error) {
      await logger.error(MODULE, error, { action: "shareFolder", folder: path, papers: papers.length, relayUrl: account.shareWorker.url });
      throw error;
    }
  };
}

function shareDeckOp(deps: FolderShareLinkDeps, logger: ILogger): FolderShareLinkOps["shareDeck"] {
  return async (deckPath, onProgress) => {
    if (!deps.exportDeck) { throw new Error("This app does not share decks."); }
    const account = await deps.relay.require();
    if (!account) { return { kind: "noRelay" }; }
    // CONTRACT: documents/contracts/share-link.md#deck — a deck link lives on the same share Worker as a paper link.
    const shareWorkerUrl = account.shareWorker.url;
    try {
      onProgress({ stage: "reading" });
      const { source, html, name } = await deps.exportDeck(deckPath);
      const model = parseDeck(source).model;
      if (!model?.kind || !model.size) { throw new Error("The deck has no valid kind and size, so it cannot be shared."); }
      onProgress({ stage: "encrypting" });
      const share = await buildDeckShare({ title: deckTitleOf(source, name), deck: model.kind, size: formatDeckSize(model.size), html });
      onProgress({ stage: "uploading" });
      const link = await uploadDeckShare({ share, relayUrl: shareWorkerUrl, backend: deps.backendFor(account)(shareWorkerUrl), registry: deps.registry, logger });
      // The context holds no link key, so it is safe to log.
      await logger.log("INFO", MODULE, "Shared a deck as a link", { shareId: share.shareId, deck: share.manifest.deck, relayUrl: shareWorkerUrl });
      return { kind: "shared", link };
    } catch (error) {
      await logger.error(MODULE, error, { action: "shareDeck", deck: deckPath, relayUrl: shareWorkerUrl });
      throw error;
    }
  };
}

function sharedLinksOp(deps: FolderShareLinkDeps): FolderShareLinkOps["sharedLinks"] {
  return async () => {
    const { shares } = await loadShareRegistry(deps.registry);
    return [...shares]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((record) => ({
        id: record.id, folder: record.folder, link: deriveShareLinkOfEntry(record), createdAt: record.createdAt, relayHost: new URL(record.relayUrl).host,
        ...(record.kind === "deck" ? { kind: "deck" as const } : {}),
      }));
  };
}

// The RPC guard checks only argument shapes, so every path is checked here against the host's own library.
export function createFolderShareLinkOps(deps: FolderShareLinkDeps, logger: ILogger): FolderShareLinkOps {
  const eligible = (path: string) => listShareableFolders(deps.papers(), deps.papersRoot, deps.sep).find((folder) => folder.dir === path);
  return {
    shareableFolder: async (path) => {
      const folder = eligible(path);
      return folder && { path: folder.dir, label: folder.label, count: folder.count, ...(folder.leftOut && { leftOut: folder.leftOut }) };
    },
    shareFolder: shareFolderOp(deps, logger, eligible),
    shareDeck: shareDeckOp(deps, logger),
    sharedLinks: sharedLinksOp(deps),
    revokeLink: async (id) => removeShare(id, { registry: deps.registry, backendFor: deps.backendFor(await deps.relay.connected()), logger }),
    importLink: async (text, onProgress) =>
      describeImport(deps, await deps.importLink({ text, readerFor: deps.readerFor, onProgress: (done, total) => onProgress({ done, total }) })),
    openFolder: async (path) => {
      if (path !== deps.papersRoot && !isUnderDir(path, deps.papersRoot, deps.sep)) { throw new Error("This folder is outside the library."); }
      await deps.openFolder(path);
    },
  };
}

export interface ShareHostDeps {
  /** Where the app keeps its list of links, in the user's words: "this device" or "this browser". */
  place: string;
  logger: ILogger;
  /** Absent where the app does not share projects; the dialogs then offer no project control. */
  projects?: ProjectShareDeps;
  /** Absent where the app does not share folders as links. */
  links?: FolderShareLinkDeps;
  /** The app's invitations by email over the same ports as `projects`; built over them when absent. */
  invitations?: Invitations;
  clipboard: { write(text: string): Promise<void> };
  openLink(url: string): Promise<void>;
}



function refuse(what: string): () => Promise<never> {
  return () => Promise.reject(new Error(`This app does not share ${what}.`));
}

const NO_PROJECTS: ProjectShareOps = {
  projects: refuse("projects"), projectStatus: refuse("projects"), shareProject: refuse("projects"), inviteLink: refuse("projects"),
  joinProject: refuse("projects"), leaveProject: refuse("projects"), openProject: refuse("projects"),
  invitations: async () => [], onInvitationsChange: () => () => undefined, acceptInvitation: refuse("projects"),
  declineInvitation: refuse("projects"), inviteByEmail: refuse("projects"), contacts: async () => [], invitationsEnabled: async () => false,
  setInvitationsEnabled: refuse("projects"),
};

const NO_LINKS: FolderShareLinkOps = {
  shareableFolder: refuse("folders as links"), shareFolder: refuse("folders as links"), shareDeck: refuse("folders as links"), sharedLinks: refuse("folders as links"),
  revokeLink: refuse("folders as links"), importLink: refuse("folders as links"), openFolder: refuse("folders as links"),
};

export function createShareHost(deps: ShareHostDeps): ShareHost {
  const { logger } = deps;
  const offers = { projects: deps.projects !== undefined, links: deps.links !== undefined };
  return {
    place: deps.place,
    offers: () => offers,
    // The halves an app runs are fixed when it builds the host.
    onOffersChange: () => () => undefined,
    ...(deps.projects ? createProjectShareOps(deps.projects, logger, deps.invitations) : NO_PROJECTS),
    ...(deps.links ? createFolderShareLinkOps(deps.links, logger) : NO_LINKS),
    async copyText(text) {
      try {
        await deps.clipboard.write(text);
        return true;
      } catch (error) {
        await logger.log("WARN", LOG_MODULE, "The clipboard refused a copy", { error: String(error) });
        return false;
      }
    },
    async openLink(url) {
      const protocol = URL.canParse(url) ? new URL(url).protocol : "";
      if (protocol !== "https:" && protocol !== "http:") throw new Error("LabShelf opens only web links.");
      await deps.openLink(url);
    },
  };
}

/** Where the user keeps LabShelf open: a VS Code window or a browser page. */
export type NoticePlace = "window" | "page";

/**
 * Returns the check to run after every change of the shares' state. An episode starts when a share's persistence
 * failure appears and ends when it clears, so a run of failed writes gives one notice.
 */
export function createStoreFailureNotices(
  ports: Pick<ShareFlowPorts, "shares" | "projects">, place: NoticePlace, notify: (message: string) => void,
): () => void {
  const failing = new Set<string>();
  return () => {
    const listed = new Set<string>();
    for (const share of ports.shares.list()) {
      listed.add(share.shareId);
      const failure = share.state().persistenceFailure;
      if (failure === undefined) { failing.delete(share.shareId); continue; }
      if (failing.has(share.shareId)) { continue; }
      failing.add(share.shareId);
      const entry = ports.projects.list().find((candidate) => candidate.folder === share.folder);
      const title = entry ? deriveProjectName(entry) : share.folder.split(/[\\/]/).filter(Boolean).pop() ?? share.folder;
      notify(`Edits to "${title}" cannot be stored on this device: ${failure}. Keep this ${place} open until it is fixed; `
        + "the other members still receive your edits while you are connected.");
    }
    for (const shareId of failing) { if (!listed.has(shareId)) { failing.delete(shareId); } }
  };
}

const describeLines = ({ from, to }: { from: number; to: number }): string => (from === to ? `line ${from}` : `lines ${from}-${to}`);

/**
 * Returns the check to run after every change of the shares' state: one notice for each batch of offline conflicts a share reports,
 * naming the files and lines where this member's and another member's edits were merged without either seeing the other's.
 */
export function createOfflineConflictNotices(ports: Pick<ShareFlowPorts, "shares" | "projects">, notify: (message: string) => void): () => void {
  const seen = new Map<string, number>();
  return () => {
    const listed = new Set<string>();
    for (const share of ports.shares.list()) {
      listed.add(share.shareId);
      const conflicts = share.state().offlineConflicts;
      const fresh = conflicts.slice(seen.get(share.shareId) ?? 0);
      seen.set(share.shareId, conflicts.length);
      if (fresh.length === 0) { continue; }
      const byPath = new Map<string, string[]>();
      for (const { path, lines } of fresh) { byPath.set(path, [...(byPath.get(path) ?? []), ...lines.map(describeLines)]); }
      const places = [...byPath].map(([path, lines]) => `${path} (${lines.join(", ")})`).join("; ");
      const entry = ports.projects.list().find((candidate) => candidate.folder === share.folder);
      const title = entry ? deriveProjectName(entry) : share.folder.split(/[\\/]/).filter(Boolean).pop() ?? share.folder;
      notify(`In "${title}", you and another member edited the same lines while not connected to each other, and both edits were merged `
        + `into one text: ${places}. Check those lines.`);
    }
    for (const shareId of seen.keys()) { if (!listed.has(shareId)) { seen.delete(shareId); } }
  };
}
