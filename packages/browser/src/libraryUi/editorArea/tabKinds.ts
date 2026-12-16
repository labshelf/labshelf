// Declares what a browser tab body gets and exports, and registers each kind's body next to its core spec.
import { NOTEBOOK_MAIN, TAB_KIND_SPECS, createAccountSource, noteFilesPortFor, posixPathOps, type SettingsCategoryId } from "@labshelf/core";
import { createBrowserNoteFileIo } from "../../storage";
import type { AccountRemote, ProjectNotesStore, ILogger, QmdViewStatePort, LibraryFileSystem, SelectionHub, ShareHost, TabKindName, TabKindSpec, TabParams } from "@labshelf/core";
import { renderElement, type EditorTabBody } from "@labshelf/core/dom";
import { createReaderUrl } from "../reader";
import { StorageRingLogSink } from "../../platform";
import { attachSettingsFocus } from "./settingsFocus";
import type { CommentThreads, PageShare, ProjectSuggestions } from "../../collab";
import type { HelperProject } from "@labshelf/core/helper";
import type { PaperObjectsPort } from "@labshelf/core/paperObjects";
import type { PagePrefs } from "../prefs";
import type { ProjectSession } from "../../writing";
import type { PageSpaces } from "../spaces";
import type { PageRelay } from "../../relay";
import type { Workspace } from "./workspace";

/** What a tab body can tell the workspace about its own tab. */
export interface TabHooks {
  /** Shows or clears the unsaved dot on the tab. */
  setDirty(dirty: boolean): void;
  /** Replaces the handler that runs before the tab closes; it resolves false to keep the tab open (a failed save). */
  onBeforeClose(handler: () => Promise<boolean> | boolean): void;
}

/** What only project tabs use; created when the page loads its project wiring. */
export interface ProjectServices {
  session: ProjectSession;
  helperProject: HelperProject;
  /** The open project's comment threads, shared by every tab. */
  comments: CommentThreads;
  /** The open project's suggestions for the editor's review mode, shared by every tab. */
  suggestions: ProjectSuggestions;
  /** The shared projects of this page: their connections and the share workflows. */
  sharing: PageShare;
  /** The page's project notes store, which a project note's tab saves through. */
  notes: ProjectNotesStore;
}

export interface TabContext {
  spaces: PageSpaces;
  /** The library UI, mounted once at page level so the sidebar's Library section follows its store. */
  libraryView: HTMLElement;
  workspace: Workspace;
  tab: TabHooks;
  logger: ILogger;
  /** The library folder, shared by every tab so they read one cache. */
  fs: LibraryFileSystem;
  prefs: PagePrefs;
  /** Where a tab reports what the user selected, for the Details pane. */
  selection: SelectionHub;
  /** The library page's sharing operations, which the All projects tab hands to its menus. */
  sharing: ShareHost;
  /** Opens the page's right pane on the Project chat, or collapses it while that pane is showing. */
  toggleProjectChat(): void;
  /** The project services; throws when the page has not loaded them, which only a project tab on a page without Projects would hit. */
  project(): ProjectServices;
  /** The page's Cloudflare relay, which the Account tab shows, connects and disconnects. */
  relay: Pick<PageRelay, "status" | "connect" | "disconnect">;
  /** The page's Remote access, which the Account tab's switch drives; absent in tests that do not need it. */
  remote?: () => AccountRemote | undefined;
  /** Where a note tab keeps how its items are shown (collapsed cells and sections, the Advanced switch); absent in tests that do not need it. */
  noteViewState?: QmdViewStatePort;
  /** The library's papers for a note's From paper…, built once per page; absent in tests that do not need it. */
  paperObjects?: PaperObjectsPort;
}

/** What each tab body chunk (`tabs/<kind>/index.ts`) exports. */
export interface TabModule {
  mountTab(el: HTMLElement, params: TabParams, ctx: TabContext): EditorTabBody;
}

export interface TabKind extends TabKindSpec {
  load(): Promise<TabModule>;
}

/** A manuscript's notes live in its `notes` folder; in a notebook project every .qmd is one. A tab restored before its project opens knows the main notebook by its name. */
function isProjectNotePath(path: string | undefined, ctx: TabContext, projectId: string): boolean {
  if (path === undefined || !path.endsWith(".qmd")) return false;
  if (path.startsWith("notes/") || path === NOTEBOOK_MAIN) return true;
  const open = ctx.project().session.current();
  return open?.kind === "ready" && open.settings.id === projectId && open.settings.kind === "notebook";
}

/**
 * A project note opens in the note editor, a talk's or poster's HTML file in the deck tab and any other source file in the source editor; the chunks
 * load on the first source tab (the deck editor itself loads only with a deck). Which files are talks or posters comes from their content as the
 * sidebar last read it, else from the talks/<name>/deck.html and posters/<name>/deck.html folders.
 */
async function loadSource(): Promise<TabModule> {
  const [{ mountTab: mountSource, projectFolderOf }, { mountNoteFileTab, lazyFiles }, { mountTab: mountDeck, isDeckPath }, { createBrowserProjectContent, createNotebookFromProjectNote, knownDeckKind }] = await Promise.all([
    import("./sourceTab.js"), import("./noteFileTab.js"), import("./deckTab.js"), import("../../writing"),
  ]);
  /** Shows a project note: every item of the file in the shared note view, saved through the project notes store, its cells run in the project folder. */
  const mountNote: TabModule["mountTab"] = (host, params, ctx) => {
    const projectId = params["projectId"] ?? "";
    const path = params["path"] ?? "";
    const notes = () => ctx.project().notes;
    const files = lazyFiles(async () => {
      const folder = projectFolderOf(ctx, projectId);
      if (folder === undefined) throw new Error("project not open");
      // Reads may climb from notes/ to the project folder (`../figures/x.png`), as Quarto resolves them.
      return noteFilesPortFor(createBrowserNoteFileIo(ctx.fs), path.startsWith("notes/") ? `${folder}/notes` : posixPathOps.dirname(`${folder}/${path}`), folder);
    });
    return mountNoteFileTab(host, ctx, {
      label: path,
      // The D2 note key: the cells of one project note share a process per language.
      noteKey: `project:${projectId}:${path}`,
      // The notes file's library path, as the source tab's fullPathOf gives it; without the open project the note reads the file once.
      livePath: async () => { const folder = projectFolderOf(ctx, projectId); return folder === undefined ? undefined : posixPathOps.join(folder, path); },
      read: () => notes().read(projectId, path),
      editItem: (itemId, body) => notes().editItem(projectId, path, itemId, body),
      runCell: (ports) => ports.runCellIn(projectId),
      ...(ctx.paperObjects ? { paperObjects: { port: ctx.paperObjects } } : {}),
      toNotebook: (text) => createNotebookFromProjectNote({ data: createBrowserProjectContent(ctx), session: ctx.project().session }, { text, path, read: (file) => files.read(file) }),
      files,
    });
  };
  return {
    mountTab: (el, params, ctx) => {
      const path = params["path"];
      const projectId = params["projectId"] ?? "";
      // Only a .html, .tex or .typ file can be a talk or poster; a note or any other file skips the lookup.
      const folder = path !== undefined && /\.(html|tex|typ)$/i.test(path) ? projectFolderOf(ctx, projectId) : undefined;
      const kind = path === undefined || folder === undefined ? undefined : knownDeckKind(folder, path);
      const htmlDeck = path !== undefined && /\.html$/i.test(path) && (kind !== undefined || isDeckPath(path));
      if (htmlDeck) return mountDeck(el, params, ctx);
      return (isProjectNotePath(path, ctx, projectId) ? mountNote : mountSource)(el, params, ctx);
    },
  };
}

const define = (kind: TabKindName, load: () => Promise<TabModule>): TabKind => ({ ...TAB_KIND_SPECS[kind], load });

let paperTabName: (paperId: string) => string | undefined = () => undefined;

/** Names paper tabs after their paper's cite key (a full title makes the tab too wide); a tab opened before the library has loaded keeps the spec's title. */
export function setPaperTabNames(lookup: (paperId: string) => string | undefined): void {
  paperTabName = lookup;
}

/** Shows a paper's PDF as a tab of the library page: the reader page in a frame, so it keeps its own pdf.js, host and keys. */
const loadPaper = async (): Promise<TabModule> => ({
  mountTab: (host, params) => {
    const frame = renderElement("iframe", { class: "ls-workspace-fill ls-paper-frame", src: createReaderUrl(params["paperId"] ?? "", params["page"] ? Number(params["page"]) : undefined), title: "PDF reader" });
    host.append(frame);
    return { dispose: () => frame.remove() };
  },
});

type CoreDom = typeof import("@labshelf/core/dom");
type Collab = typeof import("../../collab");

/** The Account sections over the page's relay, remote access and invitations, following the name other pages edit and the page's sharing offers. */
function mountAccount(container: HTMLElement, ctx: TabContext, dom: CoreDom, collab: Collab): { dispose(): void } {
  const { relay, logger } = ctx;
  const source = createAccountSource({
    readUserName: async () => (await collab.readMemberName()) ?? "",
    writeUserName: collab.writeMemberName,
    cloudflare: () => relay,
    remoteAccess: () => ctx.remote?.(),
    invitations: () => ctx.sharing.offers().projects
      ? { enabled: () => ctx.sharing.invitationsEnabled(), set: (on) => ctx.sharing.setInvitationsEnabled(on) }
      : undefined,
    logger,
  });
  const view = dom.mountAccountSections(container, source);
  const stopName = collab.followMemberName(() => { void source.refresh(); }, logger);
  // The invitations switch shows once the page offers project sharing.
  const stopOffers = ctx.sharing.onOffersChange(() => { void source.refresh(); });
  return { dispose: () => { stopName(); stopOffers(); view.dispose(); } };
}

/**
 * Shows Settings, on `category` when given (an Account tab of an older session opens on Account): the shared view over the browser's storage,
 * with the Account category over the page's relay; the body loads on first open.
 */
function loadSettings(category?: SettingsCategoryId): () => Promise<TabModule> {
  return async () => {
    const [dom, { OPTIONS_PANEL_IDS, createBrowserSettingsPort, createOptionsPanels }, collab, { getBrowserCellPorts }] = await Promise.all([
      import("@labshelf/core/dom"), import("../../options"), import("../../collab"), import("../../helper/cellPorts"),
    ]);
    return {
      mountTab: (host, _params, ctx) => {
        const port = createBrowserSettingsPort({ logger: ctx.logger, panels: [...OPTIONS_PANEL_IDS, "account"], helper: getBrowserCellPorts(ctx.logger).helper });
        const body = host.appendChild(renderElement("div", { class: "ls-workspace-fill ls-settings-tab" }));
        const panels = {
          ...createOptionsPanels({ logger: ctx.logger, ring: new StorageRingLogSink(), saveSettings: port.saveSettings }),
          account: (container: HTMLElement) => mountAccount(container, ctx, dom, collab),
        };
        if (category) port.focus(category);
        const detach = attachSettingsFocus(port);
        const view = dom.mountSettingsTabView(body, port, { panels });
        return { dispose: () => { detach(); view.dispose(); port.dispose(); body.remove(); } };
      },
    };
  };
}

// Each body is a dynamic import, so the bundler emits it as its own chunk and the page loads it on first open.
export const TAB_KINDS: Record<TabKindName, TabKind> = {
  // Home is the Spaces tab with the Home page mounted on it.
  home: define("home", async () => {
    const [{ mountHome }, { mountSpacesTab }] = await Promise.all([import("@labshelf/core/dom"), import("./mountSpacesTab.js")]);
    return { mountTab: (host, _params, ctx) => mountSpacesTab(host, ctx, mountHome) };
  }),
  spaces: define("spaces", () => import("./spacesCatalogTab.js")),
  space: define("space", () => import("./spacesPageTab.js")),
  library: define("library", () => import("./libraryTab.js")),
  "all-projects": define("all-projects", () => import("./projectListTab.js")),
  templates: define("templates", () => import("./templatesTab.js")),
  source: define("source", loadSource),
  comments: define("comments", () => import("./commentsTab.js")),
  history: define("history", () => import("./historyTab.js")),
  search: define("search", () => import("./searchTab.js")),
  paper: { ...define("paper", loadPaper), title: (p) => paperTabName(p["paperId"] ?? "") ?? TAB_KIND_SPECS.paper.title(p) },
  "paper-notes": {
    ...define("paper-notes", async () => ({ mountTab: (await import("./noteFileTab.js")).mountPaperNoteTab })),
    title: (p) => { const title = paperTabName(p["paperId"] ?? ""); return title ? `Notes: ${title}` : TAB_KIND_SPECS["paper-notes"].title(p); },
  },
  deck: define("deck", () => import("./deckTab.js")),
  // Account is a category of Settings; an Account tab restored from an older session opens Settings on it.
  account: define("account", loadSettings("account")),
  settings: define("settings", loadSettings()),
};
