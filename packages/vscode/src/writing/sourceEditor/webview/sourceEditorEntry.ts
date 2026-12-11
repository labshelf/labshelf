// Mounts the core source editor in document mode over the webview messaging API (entry of dist/sourceEditor/sourceEditor.js); the extension host answers in writing/sourceEditor/provider.ts.
import "@labshelf/core/styles/tokens.css";
import "@labshelf/core/styles/code-themes.css";
import "@labshelf/core/styles/vscodeHost.css";
import "../../../webview/theme.js";
import "@labshelf/core/styles/base.css";
import "@labshelf/core/styles/toast.css";
import "../../webview/index.js";
import "@labshelf/core/styles/source-editor-toolbar.css";
import "@labshelf/core/styles/source-notes.css";
import "@labshelf/core/styles/glossary-panel.css";
import "@labshelf/core/styles/pill.css";
import "@labshelf/core/styles/cite-dialog.css";
import "@labshelf/core/styles/project-search.css";
// The Add comment popover holds the note editor (its line gutter and insert gaps), so the note editor's styles load here too.
import "@labshelf/core/styles/qmd-editor.css";
import "@labshelf/core/styles/qmd-note-ui.css";
import "@labshelf/core/styles/noteTools.css";
import "@labshelf/core/styles/qmd-drawing.css";
import "@labshelf/core/styles/figure-editor.css";
import "@labshelf/core/styles/deck-shell.css";
import "@labshelf/core/styles/deck-shell-panels.css";
import "@labshelf/core/styles/deck-shell-stage.css";
import "@labshelf/core/styles/deck-shell-poster.css";
import "@labshelf/core/styles/deck-shell-style.css";
import "@labshelf/core/styles/deck-shell-grid.css";
import "./sourceEditor.css";
import { createPeerCursors, findElement, mountFloatingSearch, openRequestedShareDialogs, type FloatingSearch, type IconName, type MenuEntry, type PeerCursor, type PeerCursorSource } from "@labshelf/core/dom";
import { createConsult, createEditorConsultActions, type Consult } from "@labshelf/core/consult";
import { createDeckWorkspaceFeed } from "@labshelf/core/deckWorkspace";
import { createDeckToolbarGroups, createSelectionListener, readDeckKindOf, mountGlossaryPanel, mountSourceEditor, mountSourceNotesPanel, renderSourceMoreEntries, renderSourceToolbar, reviewModeDropdown, runTableDialog, showInOpenEditor, type ReviewMode, type SourceNotesPanel, type SourceToolbarButton } from "@labshelf/core/sourceEditor";
import { createFilledTableSnippet, isConsultInbound, isNotedSource, parseSourceEditorInbound, type HostToSearch, type ILogger, type SearchTransport, type SourceEditorAction, type SourceEditorInbound, type WrapKind, type SourceEditorOutbound, type GlossaryTerm, type GlossaryView, type ProjectGlossaryAction } from "@labshelf/core";
import { parseCommand, type EditorCommand } from "./editorCommands.js";
import { createWebviewShareClient, createWebviewTransport } from "../../../webview/index.js";
import { createCitationPorts, requestPdfAssets } from "./citationPorts.js";
import { createWebviewConsult } from "./consultPorts.js";
import { createBuildFeed, mountWorkspaceInWebview } from "./deckWorkspacePorts.js";
import { createHostDocument } from "./hostDocument.js";
import { bindUndoKeys } from "./undoKeys.js";
import { createHostPorts } from "./hostPorts.js";
import { mountInlinePreview, withoutInlinePreview, type InlinePreviewPane } from "./inlinePreview.js";
import { isArticleSource } from "../readerPane.js";

type Init = Extract<SourceEditorInbound, { type: "init" }>;
type DocumentMessage = Extract<SourceEditorInbound, { type: "updates" | "resync" | "dirty" }>;

const vscodeApi = acquireVsCodeApi();
const channel = createWebviewTransport<SourceEditorOutbound, object>(vscodeApi);
// The article preview's pane and reader messages go to the pane alone, never to the editor's handlers.
const transport = withoutInlinePreview(channel);
const post = (message: SourceEditorOutbound): void => transport.post(message);
openRequestedShareDialogs(createWebviewShareClient(vscodeApi)); // Share's dialog opens over the editor; the host serves its calls.

/** The file's language, from its extension in init; the table is written in it. */
let language: "latex" | "typst" = "latex";

async function insertTable(): Promise<void> {
  const table = await runTableDialog();
  if (table) { mountedEditor?.insertSnippet(createFilledTableSnippet(language, table)); }
}

/** Whether the toolbar shows the review dropdown: the host offers review for the file. */
let toolbarReview = false;

/** Whether the project's PDF preview is open, as the host reports it; the eye button shows it. */
let previewOpen = false;
/** Whether the host says the project has a chat; the chat icon shows only then. */
let projectChatAvailable = false;

/** The project search floating over the editor; undefined until the page starts. */
let floatingSearch: FloatingSearch | undefined;

/** The floating search's channel: its messages ride the editor's own in a "projectSearch" envelope, which the host answers with a search session. */
function searchChannel(): SearchTransport {
  return {
    post: (message) => transport.post({ type: "projectSearch", message } as unknown as SourceEditorOutbound),
    subscribe: (handler) => transport.subscribe((raw) => {
      const envelope = raw as { type?: unknown; message?: unknown };
      if (envelope.type === "projectSearch") { handler(envelope.message as HostToSearch); }
    }),
  };
}

const logger: ILogger = {
  log: async (level, module, message, context) => {
    const write = level === "ERROR" ? console.error : level === "WARN" ? console.warn : console.info;
    write(`[${module}] ${message}`, context ?? "");
  },
  error: async (module, error, context) => { console.error(`[${module}]`, error, context ?? ""); },
};

// The editor's papers, notes, files and problems are requests to the host.
const ports = createHostPorts(post);
/** Cite from Library's popup and the cite hover's scopes and page thumbnails. */
const citations = createCitationPorts(ports);

// ---- The peers

/** The peers the host last posted; the editor draws them and redraws when a new list arrives. */
function createPeerStore(): PeerCursorSource & { set(peers: readonly PeerCursor[]): void } {
  let peers: readonly PeerCursor[] = [];
  const listeners = new Set<() => void>();
  return {
    peers: () => peers,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    set(next) { peers = next; for (const listener of [...listeners]) { listener(); } },
  };
}

const peerStore = createPeerStore();

/** The consult windows beside the editor: the chooser, one floating window per consulted file or paper, and the footer; built once by start(). */
let consult: Consult | undefined;

/** The consult controller over the host's envelopes; its paper view asks the host for the pdf.js assets when a paper opens. */
function createPageConsult(): { consult: Consult; receive: ReturnType<typeof createWebviewConsult>["receive"] } {
  const webview = createWebviewConsult((message) => transport.post(message as unknown as SourceEditorOutbound));
  // A page restored before the host located pdf.js is refused, so a failed request is forgotten and the next paper asks again.
  let assets: ReturnType<typeof requestPdfAssets> | undefined;
  const pdfAssets = (): ReturnType<typeof requestPdfAssets> => {
    assets ??= requestPdfAssets(ports).catch((error: unknown) => { assets = undefined; throw error; });
    return assets;
  };
  return {
    receive: webview.receive,
    consult: createConsult({
      client: webview.client, openFile: webview.openFile,
      pdfSource: async (bytes) => ({ assets: await pdfAssets(), readBytes: async () => bytes.slice(0) }),
      onError: (error) => { console.error("[sourceEditor.webview]", error); },
      // INVARIANT: the host lists and browses code files relative to the project folder, as a listing records them.
      actions: () => mountedEditor && createEditorConsultActions(mountedEditor, (ref) => (ref.kind === "code" ? ref.path : undefined)),
    }),
  };
}

// ---- Mount

type MountedEditor = Awaited<ReturnType<typeof mountSourceEditor>>;

/** Cite from Library opens Consult on its papers, whose windows cite; the popup stands in only when there is no consult. */
function citeFromLibrary(target: MountedEditor): void {
  if (consult) { consult.choose("paper"); } else { void target.citeFromLibrary?.(); }
}

/** The mounted editor, once it is; commands that arrive while it mounts wait for it. */
function createCommandRunner(): { attach(editor: MountedEditor): void; run(command: EditorCommand): void } {
  let editor: MountedEditor | undefined;
  const waiting: EditorCommand[] = [];
  const apply = (target: MountedEditor, command: EditorCommand): void => {
    if (command.kind === "insertText") { target.insertText(command.text); }
    else if (command.kind === "insertSnippet") { target.insertSnippet(command.snippet); }
    else if (command.kind === "insertBlock") { target.insertBlock(command.block); }
    else if (command.kind === "citeFromLibrary") { citeFromLibrary(target); }
    else if (command.kind === "linkOutput") { void target.outputLinks?.insert(); }
    else if (command.kind === "insertFromNote") { void target.noteLinks?.insert(); }
    else if (command.kind === "consult") { if (consult) { consult.choose(); } else { citeFromLibrary(target); } }
    else if (command.kind === "cycleConsultFocus") { consult?.windows.cycleFocus(command.backward); }
    else if (command.kind === "wrap") { target.wrap(command.style); }
    else if (command.kind === "insertSymbolTable") { void target.symbolTable?.insert(); }
    else { glossaryPanel.open(); }
  };
  return {
    attach(next) { editor = next; for (const command of waiting.splice(0)) { apply(next, command); } },
    run(command) { if (editor) { apply(editor, command); } else { waiting.push(command); } },
  };
}

const commands = createCommandRunner();

// ---- Project glossary

/** The glossary requests of the editor: the hover's own entries and the symbol table, both read afresh from the host. */
const glossaryDeps = {
  glossary: { entries: async () => await ports.request("glossaryEntries", {}) as readonly GlossaryTerm[] },
  symbolTable: { build: async () => await ports.request("symbolTableSource", {}) as { text: string; style: "tabular" | "nomencl" | "glossaries" } | null },
};

/** The project Glossary panel at the card's right side, mounted on first open; each action is one host request, then the panel reads the view again. */
function createGlossaryPanelHost(): { attach(card: HTMLElement): void; open(): void; toggle(): void; isOpen(): boolean; refresh(): void } {
  let card: HTMLElement | undefined;
  let aside: HTMLElement | undefined;
  let panel: ReturnType<typeof mountGlossaryPanel> | undefined;
  const refresh = (): void => {
    if (!panel || aside?.hidden) { return; }
    const target = panel;
    void ports.request("projectGlossaryView", {}).then((answer) => {
      const { view, readOnlyReason } = answer as { view: GlossaryView; readOnlyReason?: string };
      target.update(view, readOnlyReason);
    }).catch((error: unknown) => logger.error("sourceEditor.webview", error, { action: "projectGlossaryView" }));
  };
  const act = (action: ProjectGlossaryAction): void => {
    void ports.request("projectGlossaryAction", { action }).then(() => { refresh(); mountedEditor?.refreshSymbolTable(); })
      .catch((error: unknown) => logger.error("sourceEditor.webview", error, { action: `projectGlossary.${action.kind}` }));
  };
  const open = (): void => {
    if (!card) { return; }
    if (!aside) {
      aside = document.createElement("aside");
      aside.setAttribute("aria-label", "Project Glossary");
      aside.style.cssText = "position:absolute;top:0;right:0;bottom:0;width:min(26rem,45%);overflow:auto;z-index:5;background:var(--ls-bg);border-left:1px solid var(--ls-border-soft)";
      aside.addEventListener("keydown", (event) => { if (event.key === "Escape" && aside) { aside.hidden = true; redrawToolbar(); } });
      card.append(aside);
      panel = mountGlossaryPanel(aside, {
        adopt: (sourceId, termId) => act({ kind: "adopt", sourceId, termId }),
        hide: (key, label) => act({ kind: "hide", key, label }),
        edit: (termId, patch) => act({ kind: "edit", termId, patch }),
        add: (input) => act({ kind: "add", ...input }),
        remove: (termId) => act({ kind: "remove", termId }),
        openPaper: (paperId) => ports.openPaper(paperId),
      });
    }
    aside.hidden = false;
    refresh();
    redrawToolbar();
  };
  return {
    open,
    toggle: () => { if (aside && !aside.hidden) { aside.hidden = true; redrawToolbar(); } else { open(); } },
    isOpen: () => aside !== undefined && !aside.hidden,
    refresh,
    attach(next) { card = next; },
  };
}

const glossaryPanel = createGlossaryPanelHost();

// ---- Review mode

/** The mounted editor, for the dropdown to switch its mode; the toolbar is drawn before the editor mounts, so it asks for the editor when picked. */
let mountedEditor: MountedEditor | undefined;
/** The mode the host stored for the project; the dropdown shows it and the editor starts in it. */
let reviewMode: ReviewMode = "editing";
let toolbar: HTMLElement | undefined;

/** Keeps the mode and tells the host, which stores it per project; false when it is the mode already kept. */
function keepReviewMode(mode: ReviewMode): boolean {
  if (mode === reviewMode) { return false; }
  reviewMode = mode;
  post({ type: "reviewMode", mode });
  return true;
}

// ---- Toolbar

const action = (label: string, glyph: IconName, name: SourceEditorAction): SourceToolbarButton => ({ label, glyph, run: () => ports.runAction(name) });
const wrap = (label: string, glyph: IconName, style: WrapKind): SourceToolbarButton => ({ label, glyph, run: () => commands.run({ kind: "wrap", style }) });

/** Re-indents the whole file; LaTeX only, as Typst has no indenter. */
const INDENT: SourceToolbarButton = { label: "Indent Document", glyph: "indent", run: () => mountedEditor?.indentDocument() };

/** The toolbar's left side, in groups: undo, formatting, the inserts that type LaTeX structure, and the ones that bring in something from outside the file. */
const TEXT_TOOLS: readonly (readonly SourceToolbarButton[])[] = [
  [{ label: "Undo", glyph: "undo-2", run: () => mountedEditor?.undo() }, { label: "Redo", glyph: "redo-2", run: () => mountedEditor?.redo() }],
  [wrap("Bold", "bold", "bold"), wrap("Italic", "italic", "italic")],
  [
    action("Insert Symbol", "symbol-operator", "insertSymbol"), // The table dialog runs here, in the editor: the size, the cells or a CSV, then the table at the cursor.
    { label: "Insert Table", glyph: "table", run: () => { void insertTable(); } },
    action("Insert Image", "file-media", "insertImage"),
    // Draws a diagram as TikZ with the notes' drawing editor, or edits the one at the cursor.
    { label: "Insert Figure", glyph: "chart", run: () => { void mountedEditor?.editDrawing(); } },
  ],
  [
    // The one way in: a paper, notes, a manuscript or a code file in a floating window that cites, lists code and links outputs into the editor.
    { label: "Consult", glyph: "book", run: () => { if (consult) { consult.choose(); } else { commands.run({ kind: "citeFromLibrary" }); } } },
  ],
];

/** The project's tools at the right side: search, Indent Document (LaTeX only) and the history. */
const projectTools = (path: string): readonly SourceToolbarButton[] => [
  { label: "Search in Project", glyph: "search", run: () => { if (floatingSearch) { floatingSearch.toggle(); } else { ports.runAction("searchInProject"); } } },
  ...(path.endsWith(".typ") ? [] : [INDENT]),
  action("Show Project History", "history", "showHistory"),
];

/** At the far right: an open eye while the project's PDF is open, which closes it; a closed eye opens it, or brings it back after it was closed. */
const PREVIEW_TOGGLE: SourceToolbarButton = { get label() { return previewOpen ? "Hide PDF Preview" : "Show PDF Preview"; }, get glyph() { return previewOpen ? "eye" : "eye-off"; }, run: () => ports.runAction("togglePreview") };

/** The ⋯ menu's own entries; the spell check switch is stored in the labshelf.writing.spelling setting and the typing helpers in the library's editor-prefs.json. */
const moreEntries = (): MenuEntry[] => [
  // Shortcuts into Consult on one kind, and Link output's own popup.
  { label: "Cite from Library", icon: "quote", onSelect: () => commands.run({ kind: "citeFromLibrary" }) },
  { label: "Insert Code", icon: "code", onSelect: () => { if (consult) { consult.choose("code"); } else { void mountedEditor?.codeLinks?.insert(); } } },
  { label: "Link Output…", icon: "link", onSelect: () => commands.run({ kind: "linkOutput" }) },
  ...(mountedEditor?.noteLinks && !editorPath.endsWith(".typ") ? [{ label: "Insert from Note…", icon: "note" as const, onSelect: () => commands.run({ kind: "insertFromNote" }) }] : []),
  ...(mountedEditor?.symbolTable ? [{ label: "Insert Symbol Table", icon: "symbol-operator" as const, onSelect: () => commands.run({ kind: "insertSymbolTable" }) }] : []),
  ...(projectId !== "" ? [{ label: glossaryPanel.isOpen() ? "Hide Project Glossary" : "Project Glossary", icon: "book" as const, onSelect: () => glossaryPanel.toggle() }] : []),
  "separator",
  ...renderSourceMoreEntries(
    mountedEditor,
    (on) => { void ports.request("setSpelling", { on }).catch(() => undefined); },
    (typing) => { void ports.request("setTyping", { typing }).catch(() => undefined); },
    (selectionPopup) => { void ports.request("setSelectionPopup", { selectionPopup }).catch(() => undefined); },
  ),
];

/** The Project chat toggle, an icon beside Share, for a shared project only. */
const CHAT: SourceToolbarButton = action("Project chat", "message", "toggleProjectChat");

/** Share, at the toolbar's right end as in Overleaf's header. */
const SHARE: readonly SourceToolbarButton[] = [{ label: "Share", glyph: "users", primary: true, run: () => ports.runAction("shareProject") }];

/** The file the editor shows, for the talk and poster tools to know what it is. */
let editorPath = "";
/** The project of the file; empty for a file in no project, which has no project glossary. */
let projectId = "";

/** A talk's or poster's tools come first: Present or Real size, slides or blocks, and its size. */
const DECK_HOOKS = { present: () => ports.runAction("presentDeck"), posterPreview: () => ports.runAction("posterPreview") };

/**
 * The toolbar: the talk or poster tools, then the text tools at the left; the project tools, then the collaboration at the right,
 * then the PDF toggle and the ⋯ menu. The review dropdown and the Project chat show only while the project is shared with someone.
 */
function renderToolbar(withReview: boolean): HTMLElement {
  const shared = projectChatAvailable;
  const review = withReview && shared ? [reviewModeDropdown(() => reviewMode, (picked) => { keepReviewMode(picked); mountedEditor?.setReviewMode(picked); })] : [];
  const collaboration = [...review, ...(shared ? [CHAT] : []), ...SHARE];
  return renderSourceToolbar([...(notesPanel ? [[NOTES_BUTTON]] : []), ...createDeckToolbarGroups(editorPath, mountedEditor?.deck, DECK_HOOKS), ...TEXT_TOOLS], [projectTools(editorPath), collaboration], { edge: [PREVIEW_TOGGLE], more: moreEntries });
}

/** The project's notes beside a LaTeX or Typst source of a project, opened from the toolbar's start as the reader opens its sidebar. */
let notesPanel: SourceNotesPanel | undefined;
const NOTES_BUTTON: SourceToolbarButton = { label: "Notes", glyph: "panel-left", run: () => notesPanel?.toggle() };

function mountNotesPanel(init: Init, card: HTMLElement): void {
  if (notesPanel || init.projectId === "" || !isNotedSource(init.path)) { return; }
  notesPanel = mountSourceNotesPanel(card, { path: init.path, port: ports.sourceNotes, logger });
}

/** Draws the toolbar again, as the dropdown shows the mode the editor reports and the eye whether the PDF is open. */
function redrawToolbar(): void {
  if (!toolbar) { return; }
  const next = renderToolbar(toolbarReview);
  toolbar.replaceWith(next);
  toolbar = next;
}

/** The build state the host posts for a talk's or poster's workspace. */
const deckBuilds = createBuildFeed();

function mount(init: Init, card: HTMLElement): (message: DocumentMessage) => void {
  editorPath = init.path;
  projectId = init.projectId;
  glossaryPanel.attach(card);
  // A talk or poster opens in the workspace, which hears the editor's text and cursor through this feed.
  const deckFeed = readDeckKindOf(init.path, init.text) ? createDeckWorkspaceFeed() : undefined;
  const host = createHostDocument(init, (message) => post(message as SourceEditorOutbound));
  const { review } = init;
  void mountSourceEditor(card, {
    projectId: init.projectId, path: init.path, helper: undefined,
    files: ports.files, papers: ports.papers, notes: ports.notes, noteLinks: ports.noteLinks, codeLinks: ports.codeLinks,
    openNotes: ports.openNotes, highlightsOf: ports.highlightsOf, openPaper: ports.openPaper, openTab: ports.openTab, problems: ports.problems,
    comments: ports.comments, ...citations,
    ...(init.projectId !== "" ? { outputLinks: { ...ports.outputs, projectId: init.projectId }, ...glossaryDeps } : {}),
    ...(init.typing ? { typing: init.typing } : {}),
    ...(init.selectionPopup ? { selectionPopup: init.selectionPopup } : {}),
    // SyncTeX reads the line from the cursor the editor reported, which the popup sets to the selection's start first.
    showInPdf: () => ports.runAction("showInPreview"),
    inserts: { table: () => { void insertTable(); }, image: () => ports.runAction("insertImage"), symbol: () => ports.runAction("insertSymbol") },
    mathPreview: { enabled: init.mathPreview !== false, disable: () => { void ports.request("disableMathPreview", {}).catch(() => undefined); } },
    proofing: { store: ports.dictionaries, enabled: init.spelling !== false, disable: () => { void ports.request("disableSpelling", {}).catch(() => undefined); } },
    ...(review ? { review: { author: () => review.author, mode: reviewMode, suggestions: ports.suggestions, onMode: (mode: ReviewMode) => { if (keepReviewMode(mode)) { redrawToolbar(); } } } } : {}),
    extensions: [
      createPeerCursors(peerStore),
      createSelectionListener(({ anchor, head, line }) => post({ type: "selection", anchor, head, line })),
      ...(deckFeed ? [deckFeed.extension] : []),
      ...(consult ? [consult.footer({ button: false })] : []),
    ],
    readOnly: init.readOnly, document: host.document, logger,
    // The tab shows the TextDocument's dirty state; the card only mirrors it.
    onDirty: (dirty) => { card.dataset.dirty = String(dirty); },
  }).then(async (editor) => {
    mountedEditor = editor; commands.attach(editor); mountNotesPanel(init, card); redrawToolbar();
    bindUndoKeys(document, editor);
    if (deckFeed && init.projectId !== "") {
      await mountWorkspaceInWebview({ root: findElement("root"), card, path: init.path, editing: editor.deck, flush: () => editor.flush(), subscribe: deckFeed.subscribe, ports, builds: deckBuilds, state: vscodeApi });
    }
  }).catch((error: unknown) => logger.error("sourceEditor.webview", error, { action: "mount" }));
  return host.deliver;
}

/** Follows the host's deck-build, project-chat and preview-open messages, redrawing the toolbar. */
function followHostState(): void {
  transport.subscribe((raw) => {
    if (deckBuilds.deliver(raw)) { return; }
    const message = raw as { type?: unknown; open?: unknown; available?: unknown };
    if (message.type === "projectChat" && (message.available === true) !== projectChatAvailable) {
      projectChatAvailable = message.available === true;
      redrawToolbar();
      return;
    }
    if (message.type !== "previewOpen" || message.open === previewOpen) { return; }
    previewOpen = message.open === true;
    redrawToolbar();
  });
}

/** An article's PDF preview beside the card; asked for once the editor's init says the file is an article. */
let inlinePreview: InlinePreviewPane | undefined;

function mountArticlePreview(card: HTMLElement): void {
  if (inlinePreview) { return; }
  inlinePreview = mountInlinePreview({
    root: findElement("root"), card, api: vscodeApi,
    start: async () => (await import("./inlineReader.js")).startInlineReader,
    onError: (error) => logger.error("sourceEditor.webview", error, { action: "startInlinePreview" }),
  });
  channel.subscribe((raw) => { inlinePreview?.receive(raw); });
}

function start(): void {
  const card = document.createElement("div");
  card.className = "ls-card source-editor-card";
  findElement("root").append(card);
  floatingSearch = mountFloatingSearch(card, searchChannel);
  followHostState();
  const page = createPageConsult();
  consult = page.consult;
  window.addEventListener("pagehide", () => { void page.consult.dispose(); });
  // VS Code takes F6 before the page; the host binds it to the consult focus cycle only while a window is open.
  const windows = page.consult.windows;
  let windowsOpen = false;
  windows.onChange(() => {
    const open = windows.list().some((win) => !win.closed);
    if (open !== windowsOpen) { windowsOpen = open; post({ type: "consultWindows", open }); }
  });
  // The host sends init first after ready; document messages before it are already part of it.
  let deliver: ((message: DocumentMessage) => void) | undefined;
  let init: Init | undefined;
  transport.subscribe((raw) => {
    if (isConsultInbound(raw)) { page.receive(raw); return; }
    const command = parseCommand(raw);
    if (command) { commands.run(command); return; }
    const message = parseSourceEditorInbound(raw);
    if (!message) { return; }
    if (message.type === "response") { ports.settle(message); }
    else if (message.type === "problems") { ports.deliverProblems(message); }
    else if (message.type === "comments") { ports.deliverComments(message); }
    else if (message.type === "suggestions") { ports.deliverSuggestions(message); }
    else if (message.type === "peers") { peerStore.set(message.peers); }
    else if (message.type === "codeChanged") { mountedEditor?.refreshCodeLinks(); }
    else if (message.type === "notesChanged") { mountedEditor?.refreshNoteLinks(); }
    else if (message.type === "outputsChanged") { mountedEditor?.refreshOutputLinks(); }
    else if (message.type === "glossaryChanged") { mountedEditor?.refreshSymbolTable(); glossaryPanel.refresh(); }
    else if (message.type === "typing") { mountedEditor?.typing.set(message.typing); }
    else if (message.type === "selectionPopup") { mountedEditor?.selectionPopup.set(message.selectionPopup); }
    else if (message.type === "reveal") { if (init) { showInOpenEditor(init.projectId, init.path, Math.max(0, message.line - 1)); } }
    else if (message.type === "init") {
      init = message;
      // The actions are the project's (labshelf.writing.inProject), so a file outside any project has no toolbar.
      if (!deliver && message.projectId !== "") {
        reviewMode = message.review?.mode ?? "editing";
        toolbarReview = message.review !== undefined;
        language = message.path.endsWith(".typ") ? "typst" : "latex";
        toolbar = renderToolbar(toolbarReview);
        card.append(toolbar);
      }
      deliver ??= mount(message, card);
      // Only an article in a project has the preview; the host asks the same (provider.ts).
      if (message.projectId !== "" && isArticleSource(message.path, message.text)) { mountArticlePreview(card); }
    }
    else if (message.type === "updates" || message.type === "resync" || message.type === "dirty") { deliver?.(message); }
  });
  post({ type: "ready" });
}

start();
