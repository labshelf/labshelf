// Mounts a LabShelf notes file in the notes editor webview (entry of dist/notesEditor/notesEditor.js): every item in the shared core note view, edits, cell runs, note files and From paper… as messages to the host.
import "@labshelf/core/styles/tokens.css";
import "@labshelf/core/styles/code-themes.css";
import "@labshelf/core/styles/vscodeHost.css";
import "@labshelf/core/styles/toast.css";
import "../../../webview/theme.js";
import "@labshelf/core/styles/base.css";
import "@labshelf/core/styles/pill.css";
import "../../webview/index.js";
import "@labshelf/core/styles/qmd-editor.css";
import "@labshelf/core/styles/qmd-note-ui.css";
import "@labshelf/core/styles/noteTools.css";
import "@labshelf/core/styles/qmd-drawing.css";
import "@labshelf/core/styles/figure-editor.css";
import "@labshelf/core/styles/cite-dialog.css";
// The Customize Note Popup dialog (.ls-typing-*).
import "@labshelf/core/styles/source-editor-toolbar.css";
import "./notesEditor.css";
import { DEFAULT_NOTE_POPUP, createNoteFilesClient, createPaperObjectsClient, type CellResult, type MathResult, type SelectionPopupPrefs, type VariablesResult } from "@labshelf/core";
import { mountNoteFile, type NoteFileHandle, type NoteLibraryPort } from "@labshelf/core/dom";
import { createWebviewNoteViewStore, createWebviewTransport } from "../../../webview/index.js";
import type { LibraryRequest, NotesEditorInbound, NotesEditorOutbound } from "../protocol.js";

const api = acquireVsCodeApi();
const transport = createWebviewTransport<NotesEditorOutbound, NotesEditorInbound>(api);
const post = (message: NotesEditorOutbound): void => transport.post(message);
const viewState = createWebviewNoteViewStore(api);

let nextId = 1;
const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();

/** Sends one request and resolves with the host's answer; aborting `signal` posts a cancel for it. */
/** The live output listeners of the cell runs in flight, by request id. */
const outputs = new Map<number, (text: string) => void>();

function request<T>(message: Omit<Extract<NotesEditorOutbound, { type: "request" }>, "id">, signal?: AbortSignal, onOutput?: (text: string) => void): Promise<T> {
  const id = nextId++;
  if (onOutput) outputs.set(id, onOutput);
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: (value) => { outputs.delete(id); resolve(value as T); }, reject: (error) => { outputs.delete(id); reject(error); } });
    signal?.addEventListener("abort", () => post({ type: "cancel", id }), { once: true });
    post({ ...message, id } as NotesEditorOutbound);
  });
}

/** Asks the host to find or import the paper a pasted identifier names; resolves with its cite key, none when `find` found nothing. */
function libraryRequest(method: LibraryRequest["method"], input: string): Promise<string | undefined> {
  const id = nextId++;
  return new Promise<string | undefined>((resolve, reject) => {
    waiting.set(id, { resolve: (value) => resolve(value as string | undefined), reject });
    post({ type: "library", id, method, input });
  });
}

/** The library as a pasted DOI or arXiv id reaches it, through the host. */
const library: NoteLibraryPort = {
  findByIdentifier: async (input) => { const citeKey = await libraryRequest("find", input); return citeKey === undefined ? undefined : { citeKey }; },
  importByIdentifier: async (input) => {
    const citeKey = await libraryRequest("import", input);
    if (citeKey === undefined) throw new Error("The import named no paper.");
    return { citeKey };
  },
};

const root = document.getElementById("root") ?? document.body;
let handle: NoteFileHandle | undefined;

// The note file and paper object clients settle their own replies; they listen only while a call is pending.
const onReply = (listener: (message: unknown) => void): (() => void) => transport.subscribe(listener);
const files = createNoteFilesClient((request) => post(request as NotesEditorOutbound), onReply);
const paperObjects = createPaperObjectsClient(post, onReply);
// The bubble's settings, from the host's editor-prefs.json; a Customize change is applied here at once and saved by the host.
let notePopup: SelectionPopupPrefs = DEFAULT_NOTE_POPUP;
const popup = { prefs: () => notePopup, setPrefs: (next: SelectionPopupPrefs) => { notePopup = next; post({ type: "setNotePopup", notePopup: next }); } };

transport.subscribe((message) => {
  if (message.type === "response" || message.type === "libraryReply") {
    const entry = waiting.get(message.id);
    waiting.delete(message.id);
    if (!message.ok) entry?.reject(new Error(message.error));
    else entry?.resolve(message.type === "response" ? message.value : message.citeKey);
  } else if (message.type === "init") {
    handle?.destroy();
    notePopup = message.notePopup ?? DEFAULT_NOTE_POPUP;
    handle = mountNoteFile(root, {
      popup, onOpenLink: (href) => post({ type: "openLink", href }),
      text: message.text, noteKey: message.noteKey, viewState,
      save: (itemId, body) => post({ type: "save", itemId, body }),
      create: (itemId, body) => post({ type: "create", itemId, body }),
      ...(message.files ? { files } : {}), ...(message.library ? { library } : {}),
      ...(message.paperObjects ? { paperObjects: { port: paperObjects, ...(message.defaultPaperId ? { defaultPaperId: message.defaultPaperId } : {}) } } : {}),
      ...(message.canRun ? {
        cells: {
          runCell: (params, signal, onOutput) => request<CellResult>({ type: "request", method: "runCell", params }, signal, onOutput),
          runMath: (params) => request<MathResult>({ type: "request", method: "runMath", params }),
          variables: (language) => request<VariablesResult>({ type: "request", method: "variables", params: { language } }),
          restart: async (language) => { await request({ type: "request", method: "restartCell", params: { language } }); },
          installPython: () => post({ type: "installPython" }),
        },
      } : {}),
      onError: (action, error) => { console.error(`[notesEditor] ${action}`, error); },
    });
  } else if (message.type === "cellOutput") {
    outputs.get(message.id)?.(message.text);
  } else if (message.type === "notePopup") {
    notePopup = message.notePopup;
  } else if (message.type === "update") {
    handle?.update(message.text);
  }
});

post({ type: "ready" });
