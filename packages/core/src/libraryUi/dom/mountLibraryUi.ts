/**
 * Mounts the library UI once into a host element (frame, header, list, citation map, optional detail pane) wired to a host
 * through a transport. The host fills the optional sidebar slot with its own folder view.
 */
import type { LibraryUiCapabilities, LibraryUiLabels } from "../hostConfig.js";
import type { LibraryTransport } from "../protocol/index.js";
import type { ShareHost } from "../../share/index.js";
import type { QmdViewStatePort } from "../../qmd/index.js";
import { LibraryViewStore, type PrefsPort } from "../store/index.js";
import { mountCitationMap } from "./citationMapView.js";
import { attachDropZone } from "./paperDrag.js";
import { askRemoveFolder, askCreateFolder, askRenameFolder, exportLibrary } from "./flows/index.js";
import { attachHostMessages } from "./hostMessages.js";
import { mountPaperList } from "./list/index.js";
import { buildFrame, mountKindFilter, mountListHeader, renderDetailToggle } from "./libraryChrome.js";
import { mountDetailPane } from "./detailPane/index.js";
import { renderIcon } from "../../ui/index.js";
import { LIBRARY_LABEL } from "../../library/index.js";
import { createUiCompositionRoot, type UiContext } from "./uiContext.js";

/** Posts `paper.selected` with every selected id, empty for none; returns the stop function. */
function reportSelection(ctx: UiContext): () => void {
  let first = true;
  return ctx.store.select((s) => [...s.selected], (ids) => {
    if (first) { first = false; return; }
    ctx.transport.post({ type: "paper.selected", ids });
  });
}

export interface LibraryUiOptions {
  transport: LibraryTransport;
  prefs: PrefsPort;
  /** What the host can do beyond the shared actions; see the library UI host contract. */
  capabilities: LibraryUiCapabilities;
  labels: LibraryUiLabels;
  /** Adds a resizable sidebar slot left of the list. */
  withSidebar?: boolean;
  /** Adds a resizable pane right of the list with the details of the selected papers. */
  withDetail?: boolean;
  /** Shows the library for reading only: no Add button, tag editing or note editor; search stays. */
  readOnly?: boolean;
  /** Shows the sharing controls the host offers; absent or read-only shows none. */
  sharing?: ShareHost;
  /** Where the note editors keep collapsed cells and sections and the Advanced switch; absent keeps nothing. */
  viewState?: QmdViewStatePort;
  /** Asks for access to publisher sites inside a click; given, a Find PDF that needs it offers Allow. VS Code passes none. */
  requestSiteAccess?: () => Promise<boolean>;
}

/** What a host's own glue (such as a sidebar folder tree) can use. */
export interface LibraryUi {
  /** The sidebar slot, when one was asked for. */
  sidebar: HTMLElement | null;
  store: LibraryViewStore;
  /** The folder prompts, so host glue offers the same New, Rename and Delete. */
  folders: { create(parent: string): void; rename(path: string): void; remove(path: string): void };
  /** Export folder…: the same dialog and `exportLibrary` message as Export sources…, for the library folder at `path`. */
  exportFolder(path: string): void;
  /** Makes `el` accept dropped papers and move them into `folder`. */
  dropTarget(el: HTMLElement, folder: string): void;
  dispose(): void;
}

const DETAIL_EMPTY = `<div class="ls-empty-icon">${renderIcon("book")}</div><div>Select a source to see its details.</div>`;

/** Fills the frame's detail column with the paper pane, which follows the list's selection, and the placeholder shown while nothing is selected. */
function mountPaperDetail(ctx: UiContext, column: HTMLElement): () => void {
  const pane = document.createElement("aside");
  pane.className = "detail-pane";
  pane.setAttribute("aria-label", "Source details");
  const empty = document.createElement("div");
  empty.className = "detail-placeholder";
  empty.innerHTML = DETAIL_EMPTY;
  column.append(pane, empty);
  const offEmpty = ctx.store.select((s) => s.selected.size === 0, (none) => { pane.hidden = none; empty.hidden = !none; });
  const offPane = mountDetailPane(ctx, pane);
  return () => { offEmpty(); offPane(); };
}

// Tells the host about every folder change after the first render; the host answers navigation of its own with `navigate`.
function reportFolder(ctx: UiContext): () => void {
  let first = true;
  return ctx.store.select((s) => s.folder, (folder) => {
    if (first) { first = false; return; }
    ctx.transport.post({ type: "navigate", folder });
  });
}

export function mountLibraryUi(host: HTMLElement, options: LibraryUiOptions): LibraryUi {
  const saved = options.prefs.load();
  const store = new LibraryViewStore({ sortKey: saved.sortKey, sortDir: saved.sortDir, columns: saved.columns });
  const { transport, prefs, capabilities: caps, labels } = options;
  const frame = buildFrame(host, prefs, { withSidebar: options.withSidebar ?? false, withCitationMap: true, withDetail: options.withDetail ?? false, title: LIBRARY_LABEL });
  const ctx = createUiCompositionRoot(frame.root, { store, transport, prefs, caps, labels, readOnly: options.readOnly ?? false, sharing: options.sharing, viewState: options.viewState, requestSiteAccess: options.requestSiteAccess });
  const offs = [
    attachHostMessages(ctx),
    mountListHeader(ctx, frame.header, frame.heading, frame.detail ? [renderDetailToggle(frame.root, prefs)] : []),
    ...(frame.detail ? [mountPaperDetail(ctx, frame.detail)] : []),
    mountKindFilter(ctx, frame.kinds),
    mountPaperList(ctx, frame.list),
    mountCitationMap(ctx, frame.citationMap!),
    reportFolder(ctx),
    reportSelection(ctx),
  ];
  options.transport.post({ type: "ready" });
  return {
    sidebar: frame.sidebar,
    store,
    folders: {
      create: (parent) => { void askCreateFolder(ctx, parent); },
      rename: (path) => { void askRenameFolder(ctx, path); },
      remove: (path) => { void askRemoveFolder(ctx, path); },
    },
    exportFolder: (path) => { exportLibrary(ctx, path); },
    dropTarget: (el, folder) => attachDropZone(ctx, el, folder),
    dispose: () => { offs.forEach((off) => off()); frame.root.remove(); },
  };
}
