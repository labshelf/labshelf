// Wires the page's Details: channel splitting, endpoint merging, the page's capabilities and labels, the mount and the right pane's controls.
import {
  parseTab, type AllProjectsEndpoint, DetailsSelection, DetailsToHost, HostEndpoint, HostToDetails, LibraryUiCapabilities, LibraryUiLabels, MessageEnd, SpaceStore,
} from "@labshelf/core";
import { mountDetails, mountResearchChat, renderElement, renderIcon } from "@labshelf/core/dom";
import { getExtensionPort, runsOnSite } from "../platform/extensionPort";
import type { PageShell } from "./editorArea";
import type { PagePrefs } from "./prefs";
import { createPageProjectChat } from "./projectChat";

// ---- Page capabilities
// Find PDF and Ask author run in the extension's background, so the site without the extension hides them; the extension only captures, so
// no page adds from open tabs. The site's bridge becomes available only after its handshake, so each read asks the port again and
// the UI repaints when it does. The site imports by identifier through its fetch broker; the extension's popup keeps its own capture.
const extensionAvailable = (): boolean => getExtensionPort().available();

export const PAGE_CAPABILITIES: LibraryUiCapabilities = {
  addFromTabs: false, attachPdf: true, spaces: true, editFields: true, notebookFromNotes: true,
  // No Git and no files of the computer: the page adds no other kind and cannot open a repo, and it opens what the library stores of the rest.
  openSources: ["web", "transcript", "dataset", "talk"],
  get findPdf() { return extensionAvailable(); },
  get askAuthor() { return extensionAvailable(); },
  get importIdentifier() { return runsOnSite(); },
  onChange: (listener) => (extensionAvailable() ? () => undefined : getExtensionPort().onAvailable(listener)),
};

export const PAGE_LABELS: LibraryUiLabels = {
  addTooltip: "Add a source",
  get emptyHint() {
    return extensionAvailable()
      ? "Open the paper's page in a tab and use the LabShelf toolbar button, or import a library from the Import / Export menu."
      : "Import a library from the Import / Export menu, or install the LabShelf browser extension to add papers from your open tabs.";
  },
};

// ---- Endpoint merging
export function mergeEndpoints<Out, In>(a: MessageEnd<Out, In>, b: MessageEnd<Out, In>): MessageEnd<Out, In> {
  return {
    post: (message) => { a.post(message); b.post(message); },
    subscribe: (handler) => {
      const stopA = a.subscribe(handler);
      const stopB = b.subscribe(handler);
      return () => { stopA(); stopB(); };
    },
  };
}

// ---- Channel splitting
export interface DetailsChannelOptions {
  /** The target Details shows when it mounts. */
  current(): DetailsSelection;
  /** Details asked to open a folder in the paper list; the host never sees this message. */
  onFolderOpen(folder: string): void;
}

type Channel = DetailsToHost["channel"];

export function splitDetailsChannels(
  end: MessageEnd<HostToDetails, DetailsToHost>, { current, onFolderOpen }: DetailsChannelOptions,
): { library: HostEndpoint; projects: AllProjectsEndpoint } {
  const handlers: Record<Channel, Set<(msg: never) => void>> = { library: new Set(), projects: new Set() };
  // The host's answer to a channel's ready comes later (and may be asynchronous), so details.show waits for it.
  const awaitingAnswer = new Set<Channel>();
  end.subscribe((m) => {
    if (m.msg.type === "ready") awaitingAnswer.add(m.channel);
    if (m.channel === "library" && m.msg.type === "folder.open") { onFolderOpen(m.msg.folder); return; }
    for (const handler of [...handlers[m.channel]]) handler(m.msg as never);
  });
  const endpoint = <Out, In>(channel: Channel): MessageEnd<Out, In> => ({
    post: (msg) => {
      end.post({ channel, msg } as HostToDetails);
      if (awaitingAnswer.delete(channel)) end.post({ type: "details.show", target: current() });
    },
    subscribe: (handler) => {
      handlers[channel].add(handler as (msg: never) => void);
      return () => { handlers[channel].delete(handler as (msg: never) => void); };
    },
  });
  return { library: endpoint("library"), projects: endpoint("projects") };
}

// ---- Mount
export function mountPageDetails(aside: HTMLElement, transport: MessageEnd<DetailsToHost, HostToDetails>, prefs: PagePrefs): () => void {
  return mountDetails(aside, { transport, prefs, capabilities: PAGE_CAPABILITIES, labels: PAGE_LABELS });
}

// ---- Right pane
export function createRightPane(shell: PageShell, store: Pick<SpaceStore, "list" | "onChange">) {
  const buttons = renderElement("div", { class: "ls-workspace-pane-buttons" });
  const chat = mountResearchChat(shell.chat, { context: null });
  let activeSpace: string | undefined;
  const syncContext = (): void => {
    const result = store.list().find((entry) => entry.state === "ready" && entry.space.id === activeSpace);
    chat.setContext(result?.state === "ready" ? result.space.name : null);
  };
  const unsubscribe = store.onChange(syncContext);
  const projectChat = createPageProjectChat(shell.project);
  for (const [pane, label, glyph] of [["details", "Details", "panel-right"], ["chat", "Research chat", "message"], ["project", "Project chat", "users"]] as const) {
    const button = renderElement("button", {
      class: "ls-icon-btn", type: "button", title: `Toggle ${label}`, "aria-label": `Toggle ${label}`, html: renderIcon(glyph),
    });
    button.dataset["pane"] = pane;
    if (pane === "project") button.hidden = true;
    button.addEventListener("click", () => { shell.togglePane(pane); syncButtons(); });
    buttons.append(button);
  }
  const syncButtons = (): void => {
    for (const button of buttons.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset["pane"] === shell.root.dataset["rightPane"]
        && !shell.root.classList.contains("details-collapsed")));
    }
  };
  // INVARIANT: Sash gestures also change the pane's collapsed state.
  const observer = new MutationObserver(syncButtons);
  observer.observe(shell.root, { attributes: true, attributeFilter: ["class", "data-right-pane"] });
  syncButtons();
  // The Project chat button shows only while the project in front is shared (D2); a pane left on it goes back to Details.
  const stopAvailability = projectChat.onAvailabilityChange((available) => {
    const button = buttons.querySelector<HTMLButtonElement>('button[data-pane="project"]');
    if (button) button.hidden = !available;
    if (!available && shell.root.dataset["rightPane"] === "project" && !shell.root.classList.contains("details-collapsed")) shell.togglePane("details");
  });
  return {
    buttons,
    projectChat,
    activateTab(id: string): void {
      const parsed = parseTab(id);
      activeSpace = parsed?.kind === "space" ? parsed.params["id"] : undefined;
      syncContext();
      projectChat.show(parsed?.params["projectId"] || undefined);
    },
    dispose(): void { observer.disconnect(); unsubscribe(); stopAvailability(); chat.dispose(); projectChat.dispose(); buttons.remove(); },
  };
}


/** Lets reader tabs reveal the library's existing Details for their paper. */
export function attachDetailsReveal(shell: PageShell, select: (paperId: string) => void): void {
  window.labshelfLibraryDetails = {
    async toggle(paperId) {
      if (shell.root.dataset["rightPane"] === "details" && !shell.root.classList.contains("details-collapsed")) {
        shell.togglePane("details");
        return;
      }
      await window.labshelfLibraryDetails!.reveal(paperId);
    },
    async reveal(paperId) {
      select(paperId);
      if (shell.root.dataset["rightPane"] !== "details" || shell.root.classList.contains("details-collapsed")) shell.togglePane("details");
      window.focus();
    },
  };
  const query = new URLSearchParams(location.search);
  const paper = query.get("paper");
  if (query.get("details") === "1" && paper) void window.labshelfLibraryDetails.reveal(paper);
}
