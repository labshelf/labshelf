// Creates the page's project services (sharing, helper, session, comments) and starts them once the workspace has restored its tabs.
import {
  type ILogger,
  type LibraryFileSystem,
  type ProjectNotesStore,
  type ProjectShareDeps,
  type RelayAccount,
  type ShareHost,
  type TabKindName,
  createProjectNotesStore,
  offerOwnRelayToShares,
  createStoreFailureNotices,
  createOfflineConflictNotices,
  removeOwnRelayOfferFromShares,
} from "@labshelf/core";
import { createHelperProject, type ILatexHelper } from "@labshelf/core/helper";
import { createBrowserLatexHelper } from "../helper";
import { bx, readSettings } from "../platform";
import { compileInPage, createProjectHelper, PAGE_BUILD_NOTICE } from "../runtimes";
import { readRemoteAccessFlag } from "../remoteLibrary";
import { retireOwnRelayIfDue, startRelayChecks, updateOwnRelayOnStart, type PageRelay } from "../relay";
import { createBrowserProjectContent, createOpenProjectSnapshot, createProjectSession, createProjectsSource, openRestoredProject, showInOpenEditor, type SessionNotes } from "../writing";
import { createSidebarProjects, type SidebarProjects } from "./sidebar";
import type { ProjectServices } from "./editorArea";
import type { Workspace } from "./editorArea";
import { runJoinProjectDialog, showToast } from "@labshelf/core/dom";
import { readOpenEditorText } from "@labshelf/core/sourceEditor";
import { createBrowserProjects, createProjectNoteFiles, readCurrentLibraryId, readLibraryLocations } from "../storage";
import { createCommentThreads, createFileSuggestions, createPageShare, invitationsOf, createResumeReports, createRoutedCommentThreads, createRoutedSuggestions, type PageShare, type PageShareSpaces } from "../collab";

interface PageSharingWiringOptions {
  logger: ILogger;
  /** The page's sharing host, which the join dialog runs against. */
  host: ShareHost;
  relay: Pick<PageRelay, "requireBrowserRelay">;
  relayAccounts: { get(): Promise<RelayAccount | undefined> };
  spaces: PageShareSpaces | undefined;
}

interface PageSharingWiring {
  sharing: PageShare;
  /** Asks for an invite, unless a link carried one, and joins its shared project. */
  join(invite?: string): Promise<void>;
  offerRelayToShares(): Promise<void>;
  withdrawRelayFromShares(relayUrl: string): Promise<void>;
}

function wirePageSharing({ logger, host, relay, relayAccounts, spaces }: PageSharingWiringOptions): PageSharingWiring {
  const join = async (invite?: string): Promise<void> => {
    // The join finds the share's project only in a project list that was read.
    await sharing.ready();
    await runJoinProjectDialog(host, invite);
  };
  const sharing = createPageShare({
    sources: readLibraryLocations(), libraryId: readCurrentLibraryId, logger, relay: relayAccounts,
    requireRelay: async () => (await relay.requireBrowserRelay()) !== undefined,
    reports: createResumeReports(() => { void join(); }), spaces,
  });
  sharing.shares.onChange(createStoreFailureNotices(sharing.ports, "page", (message) => showToast(message, "error")));
  sharing.shares.onChange(createOfflineConflictNotices(sharing.ports, (message) => showToast(message, "error")));
  window.addEventListener("pagehide", () => { void sharing.closeAll(); });
  // Another tab may have shared, left or trashed a project while this one was hidden.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void sharing.reload(); });
  return {
    sharing, join,
    offerRelayToShares: async () => {
      const refused = await offerOwnRelayToShares(sharing.ports);
      if (refused.length === 0) return;
      const projects = refused.length === 1 ? "1 shared project" : `${refused.length} shared projects`;
      showToast(`Your relay did not take ${projects} open on this page. Their collaborators reach them through the relays they list.`, "error");
    },
    withdrawRelayFromShares: (relayUrl) => removeOwnRelayOfferFromShares(sharing.ports, relayUrl),
  };
}

export interface ProjectWiringOptions {
  workspace: Workspace;
  fs: LibraryFileSystem;
  logger: ILogger;
  openTab: (kind: TabKindName) => void;
  /** Asks the owner to connect Cloudflare when a share needs a relay. */
  relay: Pick<PageRelay, "requireBrowserRelay">;
  relayAccounts: { get(): Promise<RelayAccount | undefined> };
  /** The page's sharing host; the join dialog runs against it once it holds `projectSharing`. */
  sharing: ShareHost;
  /** The page's Spaces, which its sharing shares too. */
  spaces?: PageShareSpaces;
}

export interface ProjectWiring {
  services: ProjectServices;
  /** The page's one project notes store. */
  notes: ProjectNotesStore;
  /** The project half of the page's sharing host. */
  projectSharing: ProjectShareDeps;
  /** Builds the sidebar's Projects section. */
  sidebarProjects(): SidebarProjects;
  /** Reopens the project the restored tabs name, then joins the share link the page was opened with. */
  start(invite: string | undefined): void;
  /** Offers the owner's relay to the shares connected on this page, once Cloudflare is connected. */
  offerRelayToShares(): Promise<void>;
  /** Takes the owner's relay out of this library's shares, once Cloudflare is disconnected. */
  withdrawRelayFromShares(relayUrl: string): Promise<void>;
}

/** The notes store over the project folders of the library; a project id is found by listing the library once and again when an id is missing. */
function createNotesStore(fs: LibraryFileSystem, logger: ILogger): ProjectNotesStore {
  const content = createBrowserProjectContent({ fs, logger });
  const folders = new Map<string, string>();
  const folderOf = async (projectId: string): Promise<string> => {
    if (!folders.has(projectId)) {
      for (const entry of await content.listProjects("")) { if (entry.kind === "ready") folders.set(entry.settings.id, entry.folder); }
    }
    const folder = folders.get(projectId);
    if (folder === undefined) throw new Error(`Project ${projectId} is not in the library folder`);
    return folder;
  };
  return createProjectNotesStore(createProjectNoteFiles(fs, folderOf), logger);
}

/** The page's Helper client for builds; on the site, which alone hosts the page's compilers, it builds in the page while there is no Helper. */
function createBuildHelper(fs: LibraryFileSystem, logger: ILogger): ILatexHelper {
  const native = createBrowserLatexHelper(logger);
  if (!bx.site) { return native; }
  return createProjectHelper(native, { fs, logger, readOpenText: readOpenEditorText, compile: compileInPage, onFirstBuild: () => showToast(PAGE_BUILD_NOTICE, "info") });
}

export function mountProjectWiring({ workspace, fs, logger, openTab, relay, relayAccounts, sharing: host, spaces }: ProjectWiringOptions): ProjectWiring {
  const helperProject = createHelperProject({
    helper: createBuildHelper(fs, logger), logger,
    buildSettings: async () => { const { autoCompile, haltOnError } = await readSettings(); return { autoCompile, haltOnError }; },
  });
  const notes: SessionNotes = { store: createNotesStore(fs, logger), tasks: new Map() };
  const session = createProjectSession({
    workspace, snapshot: createOpenProjectSnapshot({ fs, logger, notes }), logger, notes, fs,
    onProjectChange: helperProject.projectChanged,
    onReveal: (path, line) => {
      const open = session.current();
      if (open?.kind !== "ready") return;
      workspace.openTab("source", { projectId: open.settings.id, path }, 0);
      showInOpenEditor(open.settings.id, path, line);
    },
  });
  const wired = wirePageSharing({ logger, host, relay, relayAccounts, spaces });
  const { sharing } = wired;
  const comments = createRoutedCommentThreads({ files: createCommentThreads({ fs, session, logger }), shares: sharing.shares, session });
  const suggestions = createRoutedSuggestions({ files: createFileSuggestions({ fs, session, logger }), shares: sharing.shares });
  // Never awaited: mounting does not wait on the network. The repair and update run first, then a rotated-out relay past its grace period goes.
  void updateOwnRelayOnStart(logger, {
    offerToShares: wired.offerRelayToShares, withdrawFromShares: wired.withdrawRelayFromShares,
    syncDirectory: async () => invitationsOf(sharing.ports).syncDirectory({ remoteAccess: await readRemoteAccessFlag() }),
  })
    .then(() => retireOwnRelayIfDue(logger));
  const stopRelayChecks = startRelayChecks({
    logger, hasOpenShare: () => sharing.shares.list().length > 0,
    offerToShares: wired.offerRelayToShares, withdrawFromShares: wired.withdrawRelayFromShares,
  });
  window.addEventListener("pagehide", stopRelayChecks);
  return {
    services: { session, helperProject, comments, suggestions, sharing, notes: notes.store },
    notes: notes.store,
    // Every surface keys a project by its folder, as the open-project snapshot does.
    projectSharing: { ports: sharing.ports, idOf: (entry) => entry.folder, open: async (entry) => { await session.openProject(entry); } },
    sidebarProjects: () => {
      const source = createProjectsSource({ projects: createBrowserProjects({ fileSystem: fs, logger }), fileSystem: fs, logger });
      return createSidebarProjects(source, openTab, session, host, sharing.onProjectsChange);
    },
    start: (invite) => {
      void openRestoredProject(workspace, session, fs, logger);
      if (invite !== undefined) void wired.join(invite);
    },
    offerRelayToShares: wired.offerRelayToShares,
    withdrawRelayFromShares: wired.withdrawRelayFromShares,
  };
}
