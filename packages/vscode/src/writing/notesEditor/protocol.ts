// The messages between the notes editor's webview page and its extension host (writing/notesEditor/provider.ts): the file text one way, item edits, cell, note file and paper object requests the other.
import type {
  CellLanguage, CellRequest, CellResult, MathRequest, MathResult, NoteFileReply, NoteFileRequest, PaperObjectsReply, PaperObjectsRequest, SelectionPopupPrefs, VariablesResult,
} from "@labshelf/core";

/**
 * Host to page. `init` and `update` carry the whole file text; `canRun` says whether this host runs cells, `files` whether it
 * serves the files beside the note, `library` whether it answers library requests, `paperObjects` whether it offers From paper…, starting on `defaultPaperId` (the paper whose
 * notes.qmd this is), `notePopup` the bubble's settings, sent again as `notePopup` when they change. Note file and paper object replies answer the requests with the same requestId, bytes as base64.
 */
export type NotesEditorInbound =
  | { type: "init"; text: string; noteKey: string; canRun: boolean; files: boolean; paperObjects: boolean; library: boolean; defaultPaperId?: string; notePopup?: SelectionPopupPrefs }
  | LibraryReply
  | { type: "notePopup"; notePopup: SelectionPopupPrefs }
  | { type: "update"; text: string }
  | { type: "cellOutput"; id: number; text: string }
  | { type: "response"; id: number; ok: true; value?: CellResult | MathResult | VariablesResult }
  | { type: "response"; id: number; ok: false; error: string }
  | NoteFileReply
  | PaperObjectsReply;

/** Page to host. `library` finds or imports the paper of a pasted identifier; `save` sets an item's body, `create` appends a new item; `setNotePopup` saves the bubble's settings (checked by the host); `openLink` follows a link of the note; `request` asks for a cell run, a math run, a restart or the variables of a language's process, and `cancel` aborts a run; `noteFile.*` and `paperObjects.request` ask for a note file or a paper object. */
export type NotesEditorOutbound =
  | { type: "ready" }
  | { type: "save"; itemId: string; body: string }
  | { type: "create"; itemId: string; body: string }
  | { type: "request"; id: number; method: "runCell"; params: CellRequest }
  | { type: "request"; id: number; method: "runMath"; params: MathRequest }
  | { type: "request"; id: number; method: "restartCell"; params: { language: CellLanguage } }
  | { type: "request"; id: number; method: "variables"; params: { language: CellLanguage } }
  | { type: "cancel"; id: number }
  | { type: "installPython" }
  | { type: "setNotePopup"; notePopup: unknown }
  | { type: "openLink"; href: string }
  | LibraryRequest
  | NoteFileRequest
  | PaperObjectsRequest;

/** Page to host, for a pasted DOI or arXiv id: `find` asks for the library paper it names, `import` adds that paper to the library. */
export interface LibraryRequest { type: "library"; id: number; method: "find" | "import"; input: string }

/** Host to page: the cite key of the paper found or added (none when `find` found nothing), or why the request failed. */
export type LibraryReply = { type: "libraryReply"; id: number; ok: true; citeKey?: string } | { type: "libraryReply"; id: number; ok: false; error: string };

/** The longest pasted text a library request carries; a DOI or arXiv id is far shorter. */
const MAX_LIBRARY_INPUT = 500;

/** The page's library request, or undefined for any other message or one whose fields are not what a request holds. */
export function parseLibraryRequest(message: unknown): LibraryRequest | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const { type, id, method, input } = message as Record<string, unknown>;
  if (type !== "library" || typeof id !== "number" || !Number.isInteger(id) || (method !== "find" && method !== "import")) return undefined;
  if (typeof input !== "string" || input.length === 0 || input.length > MAX_LIBRARY_INPUT) return undefined;
  return { type, id, method, input };
}
