// The editor's dependencies inside the webview, each a request to the extension host (writing/sourceEditor/bridges.ts) or a feed of its messages.
import type { DefinitionDeps, SourceEditorDeps, SourceNoteFile, SourceNotesPort } from "@labshelf/core/sourceEditor";
import { base64ToBytes, bytesToBase64, type NoteInsertSource, type OutputProjectFiles, type OutputRunResult, type OutputSourcePort, type PaperNotesStore, type SourceEditorAction, type SourceEditorInbound, type SourceEditorOutbound, type TextRange, type ThreadRange } from "@labshelf/core";

type Request = Extract<SourceEditorOutbound, { type: "request" }>;
type Response = Extract<SourceEditorInbound, { type: "response" }>;
type ProblemsMessage = Extract<SourceEditorInbound, { type: "problems" }>;
type CommentsMessage = Extract<SourceEditorInbound, { type: "comments" }>;
/** The editor's EditorComments (core): ranges are LF offsets of the document. */
interface CommentsPort {
  subscribe(listener: (ranges: ThreadRange[]) => void): () => void;
  add(range: TextRange, text: string): Promise<void>;
  open(): void;
}
type SuggestionsMessage = Extract<SourceEditorInbound, { type: "suggestions" }>;
/** The editor's EditorSuggestions (core) for the open file. */
type SuggestionsPort = NonNullable<SourceEditorDeps["review"]>["suggestions"];
type ProblemSource = NonNullable<SourceEditorDeps["problems"]>;
type ProblemListener = Parameters<ProblemSource>[1];
type Problems = Parameters<ProblemListener>[0];
type OpenTab = DefinitionDeps["openTab"];
type DictionaryStore = NonNullable<SourceEditorDeps["proofing"]>["store"];
type DictionaryFiles = NonNullable<Awaited<ReturnType<DictionaryStore["read"]>>>;

const NOT_AVAILABLE = "not available";

export interface HostPorts {
  files: SourceEditorDeps["files"];
  papers: SourceEditorDeps["papers"];
  notes: Pick<PaperNotesStore, "read">;
  noteLinks: NoteInsertSource;
  /** The project's note files, for the Notes panel. */
  sourceNotes: SourceNotesPort;
  /** The project's code files, for Insert code and the listings' marks. */
  codeLinks: NonNullable<SourceEditorDeps["codeLinks"]>;
  /** Linked outputs: the project's files and this machine's sources, kept by the host. */
  outputs: { files: OutputProjectFiles; sources: OutputSourcePort };
  openNotes(paperId: string): void;
  highlightsOf: NonNullable<SourceEditorDeps["highlightsOf"]>;
  openPaper: NonNullable<SourceEditorDeps["openPaper"]>;
  openTab: OpenTab;
  problems: ProblemSource;
  comments: CommentsPort;
  suggestions: SuggestionsPort;
  /** The machine-local spelling dictionaries and the user's words, kept by the host. */
  dictionaries: DictionaryStore;
  /** Runs a toolbar action on the host (an insert dialog, the citation picker, project search or history). */
  runAction(action: SourceEditorAction): void;
  /** Sends any request to the host, such as the talk and poster workspace's. */
  request: Ask;
  /** Settles the request a response answers. */
  settle(response: Response): void;
  /** Gives the listeners the file's current problems. */
  deliverProblems(message: ProblemsMessage): void;
  /** Gives the listeners the file's current comment ranges. */
  deliverComments(message: CommentsMessage): void;
  /** Gives the listeners the file's current tracked changes. */
  deliverSuggestions(message: SuggestionsMessage): void;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

type Ask = (method: Request["method"], params: Record<string, unknown>) => Promise<unknown>;

/** Sends each request to the host with a fresh id; `settle` answers the one a response names. */
function createRequester(post: (message: SourceEditorOutbound) => void): { ask: Ask; settle(response: Response): void } {
  let nextRequestId = 1;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  return {
    ask: (method, params) => {
      const id = nextRequestId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        post({ type: "request", id, method, params });
      });
    },
    settle(response) {
      const waiting = pending.get(response.id);
      if (!waiting) { return; }
      pending.delete(response.id);
      if (response.ok) { waiting.resolve(response.value); } else { waiting.reject(new Error(response.error)); }
    },
  };
}

function filesPort(ask: Ask): SourceEditorDeps["files"] {
  return {
    async list() { return strings(await ask("listFiles", {})); },
    async read(path) {
      const value = await ask("readFile", { path });
      if (typeof value !== "string") { throw new Error(`readFile answered no text for ${path}`); }
      return value;
    },
    // Document mode only: the host saves the file through its TextDocument.
    write: async () => { throw new Error(NOT_AVAILABLE); },
  };
}

/** The bytes arrive as structured-clone Uint8Arrays; anything else is not a dictionary. */
function dictionaryFilesOf(value: unknown): DictionaryFiles | null {
  if (typeof value !== "object" || value === null) { return null; }
  const { aff, dic, freq } = value as { aff?: unknown; dic?: unknown; freq?: unknown };
  if (!(aff instanceof Uint8Array && dic instanceof Uint8Array)) return null;
  return freq instanceof Uint8Array ? { aff, dic, freq } : { aff, dic };
}

function dictionaryPort(ask: Ask): DictionaryStore {
  return {
    list: async () => strings(await ask("dictionaryList", {})),
    read: async (tag) => dictionaryFilesOf(await ask("dictionaryRead", { tag })),
    install: async (tag) => { await ask("dictionaryInstall", { tag }); },
    userWords: async () => strings(await ask("userWords", {})),
    addUserWord: async (word) => { await ask("addUserWord", { word }); },
  };
}

/** The Notes panel's note files, kept by the host; a project file opens in its VS Code editor. */
function sourceNotesPort(ask: Ask): SourceNotesPort {
  return {
    list: async () => {
      const value = await ask("sourceNotesList", {});
      return Array.isArray(value) ? value.filter((file): file is SourceNoteFile => typeof file?.path === "string" && typeof file?.text === "string") : [];
    },
    addItem: async (path, body) => String(await ask("sourceNotesAdd", { path, body })),
    editItem: async (path, id, body) => { await ask("sourceNotesEdit", { path, id, body }); },
    removeItem: async (path, id) => { await ask("sourceNotesRemove", { path, id }); },
    openFile: (path) => { void ask("openFile", { path }).catch(() => undefined); },
  };
}

function noteLinksPort(ask: Ask): NoteInsertSource {
  return {
    listProjectNotes: async () => {
      const value = await ask("listProjectNotes", {});
      return Array.isArray(value) ? value as Awaited<ReturnType<NoteInsertSource["listProjectNotes"]>> : [];
    },
    readProjectNote: async (path) => {
      const value = await ask("readProjectNote", { path });
      return typeof value === "string" ? value : undefined;
    },
    listCitedPaperIds: async () => strings(await ask("listCitedPaperIds", {})),
    readPaperNote: async (paperId) => {
      const value = await ask("readPaperNote", { paperId });
      return typeof value === "string" ? value : undefined;
    },
  };
}

/** The code files: a path the host answers null for does not exist; a refused read rejects, which leaves the listing unmarked; open shows the file in VS Code's text editor; browse shows the OS file dialog. */
function codeLinksPort(ask: Ask): HostPorts["codeLinks"] {
  return {
    list: async () => strings(await ask("listCodeFiles", {})),
    read: async (path) => {
      const value = await ask("readCodeFile", { path });
      return typeof value === "string" ? value : undefined;
    },
    open: async (path, line) => { await ask("openCodeFile", line === undefined ? { path } : { path, line }); },
    browse: async () => {
      const value = await ask("browseCodeFile", {});
      return typeof value === "string" ? value : undefined;
    },
  };
}

const bytesOf = (value: unknown): Uint8Array | undefined => (typeof value === "string" ? base64ToBytes(value) : undefined);
const stringOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

function runResultOf(value: unknown): OutputRunResult {
  const record = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  if (record.status === "cancelled" || record.status === "declined") { return { status: record.status }; }
  if (record.status === "finished") {
    return { status: "finished", code: typeof record.code === "number" ? record.code : null, output: typeof record.output === "string" ? record.output : "" };
  }
  throw new Error("The host answered no run result.");
}

/** The project's files, relative to its folder; null from the host is a file that does not exist. */
function createOutputFilesPort(ask: Ask): OutputProjectFiles {
  return {
    readBytes: async (path) => bytesOf(await ask("readProjectBytes", { path })),
    writeBytes: async (path, bytes) => { await ask("writeProjectBytes", { path, base64: bytesToBase64(bytes) }); },
  };
}

/** This machine's sources of the page's project; the host confirms a command before it runs it, and an abort asks the host to stop it. */
function createOutputSourcesPort(ask: Ask): OutputSourcePort {
  return {
    async status(source) {
      const value = await ask("outputSourceStatus", { source });
      if (typeof value !== "object" || value === null || typeof (value as { folder?: unknown }).folder !== "string") { return undefined; }
      const { folder, command } = value as { folder: string; command?: unknown };
      return typeof command === "string" ? { folder, command } : { folder };
    },
    pick: async (source) => stringOf(await ask("outputSourcePick", { source })),
    unlink: async (source) => { await ask("outputSourceUnlink", { source }); },
    setCommand: async (source, command) => { await ask("outputSourceSetCommand", command === undefined ? { source } : { source, command }); },
    list: async (source) => {
      const value = await ask("outputSourceList", { source });
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
    },
    read: async (source, path) => bytesOf(await ask("outputSourceRead", { source, path })),
    remote: async (source) => stringOf(await ask("outputSourceRemote", { source })),
    async run(source, command, signal) {
      const cancel = (): void => { void ask("outputSourceCancel", { source }).catch(() => undefined); };
      signal.addEventListener("abort", cancel, { once: true });
      try {
        return runResultOf(await ask("outputSourceRun", { source, command }));
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    },
  };
}

/** The problems feed: a listener gets the current problems at once and after each delivery. */
function createProblemsPort(): { port: ProblemSource; deliver(message: ProblemsMessage): void } {
  const listeners = new Set<ProblemListener>();
  let path = "";
  let current: Problems = [];
  return {
    // The webview edits one file, so the path only labels the problems.
    port: (subscribedPath, listener) => {
      path = subscribedPath;
      listeners.add(listener);
      listener(current);
      return () => { listeners.delete(listener); };
    },
    deliver(message) {
      current = message.problems.map((problem) => ({ file: path, line: problem.line, severity: problem.severity, message: problem.message }));
      for (const listener of listeners) { listener(current); }
    },
  };
}

/** The comments feed and the requests that add a thread or focus VS Code's Comments view. */
function createCommentsPort(ask: Ask): { port: CommentsPort; deliver(message: CommentsMessage): void } {
  const listeners = new Set<(ranges: ThreadRange[]) => void>();
  let currentRanges: ThreadRange[] = [];
  return {
    port: {
      subscribe: (listener) => {
        listeners.add(listener);
        listener(currentRanges);
        return () => { listeners.delete(listener); };
      },
      add: async (range, text) => { await ask("addComment", { from: range.start, to: range.end, text }); },
      open: () => { void ask("openComments", {}).catch(() => undefined); },
    },
    deliver(message) {
      currentRanges = message.ranges.map((range) => ({ id: range.id, start: range.from, end: range.to, comments: range.comments }));
      for (const listener of listeners) { listener(currentRanges); }
    },
  };
}

/** The suggestions feed: a listener gets the current list at once and after each delivery; adding and removing are messages the host stores, whose change comes back as a delivery. */
function createSuggestionsPort(post: (message: SourceEditorOutbound) => void): { port: SuggestionsPort; deliver(message: SuggestionsMessage): void } {
  type Listener = Parameters<SuggestionsPort["subscribe"]>[0];
  const listeners = new Set<Listener>();
  let current: Parameters<Listener>[0] = [];
  return {
    port: {
      subscribe: (listener) => {
        listeners.add(listener);
        listener(current);
        return () => { listeners.delete(listener); };
      },
      add: async (suggestions) => { post({ type: "addSuggestions", suggestions: [...suggestions] }); },
      remove: async (ids) => { post({ type: "removeSuggestions", ids: [...ids] }); },
    },
    deliver(message) {
      current = message.suggestions;
      for (const listener of [...listeners]) { listener(current); }
    },
  };
}

/** @param post sends a message to the extension host */
export function createHostPorts(post: (message: SourceEditorOutbound) => void): HostPorts {
  const { ask, settle } = createRequester(post);
  const problems = createProblemsPort();
  const comments = createCommentsPort(ask);
  const suggestions = createSuggestionsPort(post);

  return {
    files: filesPort(ask),
    papers: async () => {
      const value = await ask("papers", {});
      return Array.isArray(value) ? value as Awaited<ReturnType<SourceEditorDeps["papers"]>> : [];
    },
    notes: { read: async (paperId) => await ask("readNote", { paperId }) as Awaited<ReturnType<PaperNotesStore["read"]>> },
    noteLinks: noteLinksPort(ask),
    sourceNotes: sourceNotesPort(ask),
    codeLinks: codeLinksPort(ask),
    outputs: { files: createOutputFilesPort(ask), sources: createOutputSourcesPort(ask) },
    openNotes: (paperId) => { void ask("openNotes", { paperId }).catch(() => undefined); },
    highlightsOf: async (paperId) => {
      const value = await ask("highlightsOf", { paperId });
      return Array.isArray(value) ? value as Awaited<ReturnType<NonNullable<SourceEditorDeps["highlightsOf"]>>> : [];
    },
    openPaper: (paperId, page) => { void ask("openPaper", { paperId, ...(page === undefined ? {} : { page }) }).catch(() => undefined); },
    // A definition in another file of the project: the host opens it in a VS Code editor.
    openTab: (_kind, params) => { void ask("openFile", { path: params.path }).catch(() => undefined); },
    problems: problems.port,
    comments: comments.port,
    suggestions: suggestions.port,
    dictionaries: dictionaryPort(ask),
    runAction: (action) => { void ask("runAction", { action }).catch(() => undefined); },
    request: ask,
    settle,
    deliverProblems: problems.deliver,
    deliverComments: comments.deliver,
    deliverSuggestions: suggestions.deliver,
  };
}
