// Declares the source editor's webview protocol (both directions) and the parsers that reject any invalid message whole.
import { isBoolean, isNumber, isOneOf, isRecord, isString } from "../guards/index.js";
import type { WrapKind } from "./snippets.js";
import type { SourceUpdate } from "./authority.js";
import type { FileSuggestion, ReviewMode } from "../collab/index.js";
import { isConsultReply, isConsultRequest, type ConsultRef, type ConsultReply, type ConsultRequest } from "./consult/consultRequests.js";
import { parseTypingHelpers, type TypingHelpers } from "./typing/catalog.js";
import { parseSelectionPopupMessage, type SelectionPopupPrefs } from "./selectionPopup/prefs.js";
import { OUTPUT_REQUEST_PARAMS, type OutputRequestMethod } from "./outputRequests.js";
import { isNotesPanelPath } from "../qmd/sourceNotes.js";
import { formatCitationScopes, parseCitationScopes, type CitationScopeRecord } from "./citations/citationScopes.js";
import type { ProjectGlossaryAction } from "../glossary/projectGlossaryRuntime.js";
import { MAX_PASTED_IMAGE_BYTES, isSafeAssetName } from "./clipboard/pasteSource.js";

interface SourceProblem { line: number; severity: "error" | "warning" | "info"; message: string }
interface SourceComment { author: string; body: string; createdAt: string }
/** A thread's range in LF offsets of the document, with its comments for the editor's popover. */
interface SourceCommentRange { id: string; from: number; to: number; comments: SourceComment[] }
interface SourcePeer { name: string; colour: string; anchor: number; head: number }

export type SourceEditorCommand =
  | { kind: "insertText"; text: string }
  | { kind: "insertSnippet"; snippet: string }
  // A finished block (Insert Code's listing): the page places it as it places its own block inserts.
  | { kind: "insertBlock"; block: string }
  | { kind: "wrap"; style: WrapKind }
  // Cite from Sources, run by the host's command: the page opens its popup.
  | { kind: "citeFromLibrary" }
  // Link Output…, run by the host's command: the page opens its own dialog.
  | { kind: "linkOutput" }
  // Insert from Note…, run by the host's command: the page opens its note picker.
  | { kind: "insertFromNote" }
  // LabShelf: Consult…, run by the host's command: the page opens its consult chooser.
  | { kind: "consult" }
  // F6 / Shift+F6 in the LabShelf editor, which the host's workbench takes before the page: the page runs its consult windows' focus cycle.
  | { kind: "cycleConsultFocus"; backward: boolean }
  // Insert Symbol Table, run by the host's command: the page inserts the project's symbol table at the cursor (LaTeX only).
  | { kind: "insertSymbolTable" }
  // LabShelf: Project Glossary, run by the host's command: the page opens its Glossary panel.
  | { kind: "projectGlossary" };

export type SourceEditorInbound =
  | { type: "init"; path: string; projectId: string; language: "latex" | "typst"; text: string; lineBreak: "\n" | "\r\n"; version: number; readOnly: boolean; dirty: boolean; review?: { mode: ReviewMode; author: string }; mathPreview?: boolean; spelling?: boolean; typing?: TypingHelpers; selectionPopup?: SelectionPopupPrefs }
  | { type: "updates"; version: number; updates: SourceUpdate[]; hostUndo?: true }
  | { type: "resync"; text: string; version: number }
  | { type: "dirty"; dirty: boolean }
  | { type: "reveal"; line: number }
  | { type: "problems"; problems: SourceProblem[] }
  | { type: "command"; command: SourceEditorCommand }
  | { type: "response"; id: number; ok: true; value: unknown } | { type: "response"; id: number; ok: false; error: string }
  | { type: "comments"; ranges: SourceCommentRange[] }
  | { type: "peers"; peers: SourcePeer[] }
  | { type: "suggestions"; suggestions: FileSuggestion[] }
  // A code file of the project was saved or changed on disk: the editor reads the listings' files again.
  | { type: "codeChanged" }
  // A note (.qmd) was saved or changed on disk: the editor reads the notes its equations were copied from again.
  | { type: "notesChanged" }
  // A linked source folder, a copy under outputs/ or .labshelf/outputs.json changed: the editor resolves its output references again.
  | { type: "outputsChanged" }
  // The typing helpers changed in editor-prefs.json (here or in the other app): every open editor applies them.
  | { type: "typing"; typing: TypingHelpers }
  // The selection popup's settings changed in editor-prefs.json: every open editor applies them.
  | { type: "selectionPopup"; selectionPopup: SelectionPopupPrefs }
  // The project's .labshelf/glossary.json or one of its papers' glossaries changed: the editor reads its glossary panel, hover and symbol table again.
  | { type: "glossaryChanged" };

type SourceEditorRequestMethod =
  | "papers" | "readNote" | "listProjectNotes" | "readProjectNote" | "listCitedPaperIds" | "readPaperNote"
  | "listFiles" | "readFile" | "writeFile" | "openNotes" | "highlightsOf" | "openPaper" | "openFile" | "addComment" | "openComments" | "runAction"
  // Turns the LaTeX math preview off in the host's setting.
  | "disableMathPreview"
  // Insert code and the listings' marks: the project's code files and one file's text (null when it does not exist); Open source opens one at a 1-based line;
  // browseCodeFile lets the user pick any code file on the machine and answers its path relative to the project folder (null when cancelled or refused).
  | "listCodeFiles" | "readCodeFile" | "openCodeFile" | "browseCodeFile"
  // Spelling and simple-rule proofing: the machine-local dictionaries, the user's own words, turning proofing off in the host's setting,
  // and setSpelling ({ on }), the toolbar's switch, which stores either state without a message.
  | "dictionaryList" | "dictionaryRead" | "dictionaryInstall" | "userWords" | "addUserWord" | "disableSpelling" | "setSpelling"
  // setTyping ({ typing }): the typing helpers' switches, stored in the library's editor-prefs.json for both apps.
  | "setTyping"
  // The Notes panel: every note file of the project with its text, and item writes to one of them (a path under notes/ ending in .qmd).
  | "sourceNotesList" | "sourceNotesAdd" | "sourceNotesEdit" | "sourceNotesRemove"
  // setSelectionPopup ({ selectionPopup }): the selection popup's settings, stored in the library's editor-prefs.json for both apps.
  | "setSelectionPopup"
  // Cite from Sources and the cite hover: the pdf.js assets (the talk and poster workspace's too), a paper's PDF as base64,
  // saving a citation's scope ({ record }; the host then brings the paper into the bibliography) and the scope records of a project file.
  | "pdfAssets" | "paperPdf" | "saveCitationScope" | "citationScopes"
  // Pastes from other applications: an image saved under figures/ beside the file ({ name, base64 } → { path }, project-relative,
  // the first free name), and the paper a DOI or arXiv id names added to the library ({ input } → its PaperRecord).
  | "saveAsset" | "importPaper"
  // The talk and poster workspace: the built PDF, a build, an image pick, Export PDF and the problems list; deckOpenFile opens an included
  // file beside the talk, deckPresent ({ page }, 1-based) opens Present at the page selected in the workspace.
  | "deckPdf" | "deckBuild" | "deckPickImage" | "deckDropImage" | "deckExportPdf" | "deckStylePreview" | "showProblems" | "deckOpenFile" | "deckPresent"
  // The library's deck Kits: list, save (a kit with an optional logo as base64) and an image pick that gives bytes.
  | "deckKits" | "deckSaveKit" | "deckPickKitImage"
  // The project glossary: the panel's composed view ({ view, readOnlyReason? }), one panel action ({ action }), the own entries for the hover,
  // and the symbol table built now ({ text, style } or null). A host without a project glossary answers them with an error.
  | "projectGlossaryView" | "projectGlossaryAction" | "glossaryEntries" | "symbolTableSource"
  | OutputRequestMethod;

/** The project actions of the editor's toolbar, each run by the host as the command of the same name. */
export const SOURCE_EDITOR_ACTIONS = ["insertSymbol", "insertTable", "insertImage", "searchInProject", "showHistory", "shareProject", "toggleProjectChat", "showPreview", "togglePreview", "presentDeck", "posterPreview", "showInPreview"] as const;
export type SourceEditorAction = typeof SOURCE_EDITOR_ACTIONS[number];

export type SourceEditorOutbound =
  | { type: "ready" }
  | { type: "push"; version: number; updates: SourceUpdate[] }
  | { type: "save" }
  | { type: "selection"; anchor: number; head: number; line: number }
  | { type: "focus"; focused: boolean }
  // Whether any consult window is open, so the host takes F6 for the page only then.
  | { type: "consultWindows"; open: boolean }
  | { type: "addSuggestions"; suggestions: FileSuggestion[] }
  | { type: "removeSuggestions"; ids: string[] }
  | { type: "reviewMode"; mode: ReviewMode }
  | { type: "request"; id: number; method: SourceEditorRequestMethod; params: unknown };

const LANGUAGES = ["latex", "typst"] as const;
const LINE_BREAKS = ["\n", "\r\n"] as const;
const SEVERITIES = ["error", "warning", "info"] as const;
const WRAP_KINDS = ["bold", "italic"] as const satisfies readonly WrapKind[];
const REVIEW_MODES = ["editing", "reviewing"] as const satisfies readonly ReviewMode[];
const SUGGESTION_KINDS = ["insert", "delete"] as const;

type Parse<T> = (value: unknown) => T | undefined;

function parseList<T>(value: unknown, parseItem: Parse<T>): T[] | undefined {
  if (!Array.isArray(value)) { return undefined; }
  const out: T[] = [];
  for (const item of value) {
    const parsed = parseItem(item);
    if (parsed === undefined) { return undefined; }
    out.push(parsed);
  }
  return out;
}

function parseChange(value: unknown): SourceUpdate["changes"][number] | undefined {
  if (!isRecord(value) || !isNumber(value.from) || !isNumber(value.to) || !isString(value.insert)) { return undefined; }
  return { from: value.from, to: value.to, insert: value.insert };
}

function parseUpdate(value: unknown): SourceUpdate | undefined {
  if (!isRecord(value) || !isString(value.clientID)) { return undefined; }
  const changes = parseList(value.changes, parseChange);
  return changes && { clientID: value.clientID, changes };
}

function parseProblem(value: unknown): SourceProblem | undefined {
  if (!isRecord(value) || !isNumber(value.line) || !isOneOf(SEVERITIES, value.severity) || !isString(value.message)) { return undefined; }
  return { line: value.line, severity: value.severity, message: value.message };
}

function parseComment(value: unknown): SourceComment | undefined {
  if (!isRecord(value) || !isString(value.author) || !isString(value.body) || !isString(value.createdAt)) { return undefined; }
  return { author: value.author, body: value.body, createdAt: value.createdAt };
}

/** A range without `comments` (an older host) still reads, with none; invalid comments make the range invalid. */
function parseCommentRange(value: unknown): SourceCommentRange | undefined {
  if (!isRecord(value) || !isString(value.id) || !isNumber(value.from) || !isNumber(value.to)) { return undefined; }
  const comments = value.comments === undefined ? [] : parseList(value.comments, parseComment);
  return comments && { id: value.id, from: value.from, to: value.to, comments };
}

function parsePeer(value: unknown): SourcePeer | undefined {
  if (!isRecord(value) || !isString(value.name) || !isString(value.colour) || !isNumber(value.anchor) || !isNumber(value.head)) { return undefined; }
  return { name: value.name, colour: value.colour, anchor: value.anchor, head: value.head };
}

function parseSuggestion(value: unknown): FileSuggestion | undefined {
  if (!isRecord(value) || !isString(value.id) || !isOneOf(SUGGESTION_KINDS, value.kind) || !isNumber(value.start) || !isNumber(value.end)
    || !isString(value.author) || !isString(value.created)) { return undefined; }
  if ((value.text !== undefined && !isString(value.text)) || (value.group !== undefined && !isString(value.group))) { return undefined; }
  const suggestion: FileSuggestion = { id: value.id, kind: value.kind, start: value.start, end: value.end, author: value.author, created: value.created };
  if (value.text !== undefined) { suggestion.text = value.text; }
  if (value.group !== undefined) { suggestion.group = value.group; }
  return suggestion;
}

/** @returns the well-formed suggestions of the list, dropping the malformed ones; undefined when the value is not a list */
function parseSuggestions(value: unknown): FileSuggestion[] | undefined {
  if (!Array.isArray(value)) { return undefined; }
  const out: FileSuggestion[] = [];
  for (const item of value) {
    const parsed = parseSuggestion(item);
    if (parsed) { out.push(parsed); }
  }
  return out;
}

function parseReview(value: unknown): { mode: ReviewMode; author: string } | undefined {
  return isRecord(value) && isOneOf(REVIEW_MODES, value.mode) && isString(value.author) ? { mode: value.mode, author: value.author } : undefined;
}

/** The command of a `{type: "command"}` message; anything else is undefined. */
export function parseSourceEditorCommand(value: unknown): SourceEditorCommand | undefined {
  if (!isRecord(value)) { return undefined; }
  if (value.kind === "insertText" && isString(value.text)) { return { kind: "insertText", text: value.text }; }
  if (value.kind === "insertSnippet" && isString(value.snippet)) { return { kind: "insertSnippet", snippet: value.snippet }; }
  if (value.kind === "insertBlock" && isString(value.block)) { return { kind: "insertBlock", block: value.block }; }
  if (value.kind === "wrap" && isOneOf(WRAP_KINDS, value.style)) { return { kind: "wrap", style: value.style }; }
  if (value.kind === "citeFromLibrary") { return { kind: "citeFromLibrary" }; }
  if (value.kind === "linkOutput") { return { kind: "linkOutput" }; }
  if (value.kind === "insertFromNote") { return { kind: "insertFromNote" }; }
  if (value.kind === "consult") { return { kind: "consult" }; }
  if (value.kind === "cycleConsultFocus" && isBoolean(value.backward)) { return { kind: "cycleConsultFocus", backward: value.backward }; }
  if (value.kind === "insertSymbolTable") { return { kind: "insertSymbolTable" }; }
  if (value.kind === "projectGlossary") { return { kind: "projectGlossary" }; }
  return undefined;
}

function parseInit(value: Record<string, unknown>): SourceEditorInbound | undefined {
  if (!isString(value.path) || !isString(value.projectId) || !isOneOf(LANGUAGES, value.language) || !isString(value.text)
    || !isOneOf(LINE_BREAKS, value.lineBreak) || !isNumber(value.version) || !isBoolean(value.readOnly) || !isBoolean(value.dirty)) { return undefined; }
  const review = value.review === undefined ? undefined : parseReview(value.review);
  if (value.review !== undefined && !review) { return undefined; }
  if (value.mathPreview !== undefined && !isBoolean(value.mathPreview)) { return undefined; }
  if (value.spelling !== undefined && !isBoolean(value.spelling)) { return undefined; }
  const typing = value.typing === undefined ? undefined : parseTypingHelpers(value.typing);
  if (value.typing !== undefined && !typing) { return undefined; }
  const selectionPopup = value.selectionPopup === undefined ? undefined : parseSelectionPopupMessage(value.selectionPopup);
  if (value.selectionPopup !== undefined && !selectionPopup) { return undefined; }
  return {
    type: "init", path: value.path, projectId: value.projectId, language: value.language, text: value.text,
    lineBreak: value.lineBreak, version: value.version, readOnly: value.readOnly, dirty: value.dirty,
    ...(review && { review }), ...(value.mathPreview !== undefined && { mathPreview: value.mathPreview }),
    ...(value.spelling !== undefined && { spelling: value.spelling }), ...(typing && { typing }), ...(selectionPopup && { selectionPopup }),
  };
}

function parseResponse(value: Record<string, unknown>): SourceEditorInbound | undefined {
  if (!isNumber(value.id)) { return undefined; }
  if (value.ok === true) { return { type: "response", id: value.id, ok: true, value: value.value }; }
  return value.ok === false && isString(value.error) ? { type: "response", id: value.id, ok: false, error: value.error } : undefined;
}

function parseInboundBody(value: Record<string, unknown>): SourceEditorInbound | undefined {
  switch (value.type) {
    case "init":
      return parseInit(value);
    case "updates": {
      const updates = parseList(value.updates, parseUpdate);
      return isNumber(value.version) && updates ? { type: "updates", version: value.version, updates, ...(value.hostUndo === true ? { hostUndo: true as const } : {}) } : undefined;
    }
    case "resync":
      return isString(value.text) && isNumber(value.version) ? { type: "resync", text: value.text, version: value.version } : undefined;
    case "dirty":
      return isBoolean(value.dirty) ? { type: "dirty", dirty: value.dirty } : undefined;
    case "reveal":
      return isNumber(value.line) ? { type: "reveal", line: value.line } : undefined;
    case "problems": {
      const problems = parseList(value.problems, parseProblem);
      return problems && { type: "problems", problems };
    }
    case "command": {
      const command = parseSourceEditorCommand(value.command);
      return command && { type: "command", command };
    }
    case "response":
      return parseResponse(value);
    case "comments": {
      const ranges = parseList(value.ranges, parseCommentRange);
      return ranges && { type: "comments", ranges };
    }
    case "peers": {
      const peers = parseList(value.peers, parsePeer);
      return peers && { type: "peers", peers };
    }
    case "suggestions": {
      const suggestions = parseSuggestions(value.suggestions);
      return suggestions && { type: "suggestions", suggestions };
    }
    case "codeChanged": case "notesChanged": case "outputsChanged": case "glossaryChanged":
      return { type: value.type };
    case "typing": {
      const typing = parseTypingHelpers(value.typing);
      return typing && { type: "typing", typing };
    }
    case "selectionPopup": {
      const selectionPopup = parseSelectionPopupMessage(value.selectionPopup);
      return selectionPopup && { type: "selectionPopup", selectionPopup };
    }
    default:
      return undefined;
  }
}

/** An image as it crosses the wire: its file name and its bytes in base64. */
function parseWireImage(value: unknown): { name: string; base64: string } | undefined {
  return isRecord(value) && isString(value.name) && isString(value.base64) ? { name: value.name, base64: value.base64 } : undefined;
}

/** A file path with an optional line, as the requests that open a file take. */
function parsePathAtLine(p: unknown): Record<string, unknown> | undefined {
  if (!isRecord(p) || !isString(p.path)) { return undefined; }
  if (p.line === undefined) { return { path: p.path }; }
  return isNumber(p.line) ? { path: p.path, line: p.line } : undefined;
}

/** A scope record read with the store's own strict reader, so the wire takes exactly what citations.json keeps; unknown keys are dropped. */
function parseScopeRecord(value: unknown): CitationScopeRecord | undefined {
  if (!isRecord(value)) { return undefined; }
  const records = parseCitationScopes(formatCitationScopes([value as unknown as CitationScopeRecord]));
  return records.length === 1 ? records[0] : undefined;
}

/** Longest id, key, term, label or symbol a glossary action carries, and longest definition; a longer one rejects the action. */
const MAX_GLOSSARY_NAME = 2_000;
const MAX_GLOSSARY_DEFINITION = 100_000;

const isGlossaryName = (value: unknown): value is string => isString(value) && value.length <= MAX_GLOSSARY_NAME;
const isGlossaryDefinition = (value: unknown): value is string => isString(value) && value.length <= MAX_GLOSSARY_DEFINITION;

/** The patch of an edit: each field optional, any present one a capped string. */
function parseGlossaryPatch(value: unknown): Extract<ProjectGlossaryAction, { kind: "edit" }>["patch"] | undefined {
  if (!isRecord(value)) { return undefined; }
  if ((value.term !== undefined && !isGlossaryName(value.term)) || (value.symbol !== undefined && !isGlossaryName(value.symbol))
    || (value.definition !== undefined && !isGlossaryDefinition(value.definition))) { return undefined; }
  return {
    ...(value.term !== undefined && { term: value.term }), ...(value.symbol !== undefined && { symbol: value.symbol }),
    ...(value.definition !== undefined && { definition: value.definition }),
  };
}

/** A project Glossary panel action, rebuilt from its fields; an unknown kind, a missing field or an oversized string rejects it. */
function parseGlossaryAction(value: unknown): ProjectGlossaryAction | undefined {
  if (!isRecord(value)) { return undefined; }
  switch (value.kind) {
    case "adopt":
      return isGlossaryName(value.sourceId) && isGlossaryName(value.termId) ? { kind: "adopt", sourceId: value.sourceId, termId: value.termId } : undefined;
    case "hide":
      return isGlossaryName(value.key) && isGlossaryName(value.label) ? { kind: "hide", key: value.key, label: value.label } : undefined;
    case "edit": {
      if (!isGlossaryName(value.termId)) { return undefined; }
      const patch = parseGlossaryPatch(value.patch);
      return patch && { kind: "edit", termId: value.termId, patch };
    }
    case "add":
      if (!isGlossaryName(value.term) || !isGlossaryDefinition(value.definition) || (value.symbol !== undefined && !isGlossaryName(value.symbol))) { return undefined; }
      return { kind: "add", term: value.term, definition: value.definition, ...(value.symbol !== undefined && { symbol: value.symbol }) };
    case "remove":
      return isGlossaryName(value.termId) ? { kind: "remove", termId: value.termId } : undefined;
    default:
      return undefined;
  }
}

/** The base64 length of the largest pasted image, and the longest identifier a paste imports. */
const MAX_ASSET_BASE64 = Math.ceil(MAX_PASTED_IMAGE_BYTES / 3) * 4;
const MAX_IDENTIFIER_INPUT = 2_000;

/** Params of each request method, validated and rebuilt so unknown keys never pass through. */
const PARAMS: Record<SourceEditorRequestMethod, Parse<Record<string, unknown>>> = {
  papers: (p) => isRecord(p) ? {} : undefined,
  readNote: (p) => isRecord(p) && isString(p.paperId) ? { paperId: p.paperId } : undefined,
  listProjectNotes: (p) => isRecord(p) ? {} : undefined,
  readProjectNote: (p) => isRecord(p) && isString(p.path) ? { path: p.path } : undefined,
  listCitedPaperIds: (p) => isRecord(p) ? {} : undefined,
  readPaperNote: (p) => isRecord(p) && isString(p.paperId) ? { paperId: p.paperId } : undefined,
  listFiles: (p) => isRecord(p) ? {} : undefined,
  readFile: (p) => isRecord(p) && isString(p.path) ? { path: p.path } : undefined,
  writeFile: (p) => isRecord(p) && isString(p.path) && isString(p.text) ? { path: p.path, text: p.text } : undefined,
  openNotes: (p) => isRecord(p) && isString(p.paperId) ? { paperId: p.paperId } : undefined,
  highlightsOf: (p) => isRecord(p) && isString(p.paperId) ? { paperId: p.paperId } : undefined,
  openPaper: (p) => {
    if (!isRecord(p) || !isString(p.paperId)) { return undefined; }
    if (p.page === undefined) { return { paperId: p.paperId }; }
    return isNumber(p.page) ? { paperId: p.paperId, page: p.page } : undefined;
  },
  openFile: parsePathAtLine,
  addComment: (p) => isRecord(p) && isNumber(p.from) && isNumber(p.to) && isString(p.text) ? { from: p.from, to: p.to, text: p.text } : undefined,
  openComments: (p) => {
    if (!isRecord(p)) { return undefined; }
    if (p.id === undefined) { return {}; }
    return isString(p.id) ? { id: p.id } : undefined;
  },
  runAction: (p) => isRecord(p) && isOneOf(SOURCE_EDITOR_ACTIONS, p.action) ? { action: p.action } : undefined,
  disableMathPreview: (p) => isRecord(p) ? {} : undefined,
  listCodeFiles: (p) => isRecord(p) ? {} : undefined,
  readCodeFile: (p) => isRecord(p) && isString(p.path) ? { path: p.path } : undefined,
  openCodeFile: parsePathAtLine,
  browseCodeFile: (p) => isRecord(p) ? {} : undefined,
  sourceNotesList: (p) => isRecord(p) ? {} : undefined,
  sourceNotesAdd: (p) => isRecord(p) && isNotesPanelPath(p.path) && isString(p.body) ? { path: p.path, body: p.body } : undefined,
  sourceNotesEdit: (p) => isRecord(p) && isNotesPanelPath(p.path) && isString(p.id) && isString(p.body) ? { path: p.path, id: p.id, body: p.body } : undefined,
  sourceNotesRemove: (p) => isRecord(p) && isNotesPanelPath(p.path) && isString(p.id) ? { path: p.path, id: p.id } : undefined,
  dictionaryList: (p) => isRecord(p) ? {} : undefined,
  dictionaryRead: (p) => isRecord(p) && isString(p.tag) ? { tag: p.tag } : undefined,
  dictionaryInstall: (p) => isRecord(p) && isString(p.tag) ? { tag: p.tag } : undefined,
  userWords: (p) => isRecord(p) ? {} : undefined,
  addUserWord: (p) => isRecord(p) && isString(p.word) ? { word: p.word } : undefined,
  disableSpelling: (p) => isRecord(p) ? {} : undefined,
  setSpelling: (p) => isRecord(p) && isBoolean(p.on) ? { on: p.on } : undefined,
  setTyping: (p) => {
    const typing = isRecord(p) ? parseTypingHelpers(p.typing) : undefined;
    return typing && { typing };
  },
  setSelectionPopup: (p) => {
    const selectionPopup = isRecord(p) ? parseSelectionPopupMessage(p.selectionPopup) : undefined;
    return selectionPopup && { selectionPopup };
  },
  pdfAssets: (p) => isRecord(p) ? {} : undefined,
  paperPdf: (p) => isRecord(p) && isString(p.paperId) ? { paperId: p.paperId } : undefined,
  citationScopes: (p) => isRecord(p) && isString(p.file) ? { file: p.file } : undefined,
  saveCitationScope: (p) => {
    const record = isRecord(p) ? parseScopeRecord(p.record) : undefined;
    return record && { record };
  },
  saveAsset: (p) => isRecord(p) && isString(p.name) && isSafeAssetName(p.name) && isString(p.base64) && p.base64.length <= MAX_ASSET_BASE64
    ? { name: p.name, base64: p.base64 } : undefined,
  importPaper: (p) => isRecord(p) && isString(p.input) && p.input.length <= MAX_IDENTIFIER_INPUT ? { input: p.input } : undefined,
  deckPdf: (p) => isRecord(p) ? {} : undefined,
  deckBuild: (p) => isRecord(p) ? {} : undefined,
  deckPickImage: (p) => isRecord(p) ? {} : undefined,
  deckDropImage: (p) => isRecord(p) && Array.isArray(p.uris) && p.uris.every(isString) ? { uris: p.uris as string[] } : undefined,
  deckExportPdf: (p) => isRecord(p) ? {} : undefined,
  deckStylePreview: (p) => isRecord(p) && typeof p.text === "string" && typeof p.key === "string" && isNumber(p.page) ? { path: typeof p.path === "string" ? p.path : "", text: p.text, page: p.page, key: p.key } : undefined,
  showProblems: (p) => isRecord(p) ? {} : undefined,
  deckOpenFile: parsePathAtLine,
  deckPresent: (p) => isRecord(p) && isNumber(p.page) && Number.isInteger(p.page) && p.page >= 1 ? { page: p.page } : undefined,
  deckKits: (p) => isRecord(p) ? {} : undefined,
  deckSaveKit: (p) => {
    if (!isRecord(p) || !isRecord(p.kit)) { return undefined; }
    if (p.logo === undefined) { return { kit: p.kit }; }
    const logo = parseWireImage(p.logo);
    return logo && { kit: p.kit, logo };
  },
  deckPickKitImage: (p) => isRecord(p) ? {} : undefined,
  projectGlossaryView: (p) => isRecord(p) ? {} : undefined,
  projectGlossaryAction: (p) => {
    const action = isRecord(p) ? parseGlossaryAction(p.action) : undefined;
    return action && { action };
  },
  glossaryEntries: (p) => isRecord(p) ? {} : undefined,
  symbolTableSource: (p) => isRecord(p) ? {} : undefined,
  ...OUTPUT_REQUEST_PARAMS,
};

function parseOutboundBody(value: Record<string, unknown>): SourceEditorOutbound | undefined {
  switch (value.type) {
    case "ready":
      return { type: "ready" };
    case "save":
      return { type: "save" };
    case "push": {
      const updates = parseList(value.updates, parseUpdate);
      return isNumber(value.version) && updates ? { type: "push", version: value.version, updates } : undefined;
    }
    case "selection":
      return isNumber(value.anchor) && isNumber(value.head) && isNumber(value.line)
        ? { type: "selection", anchor: value.anchor, head: value.head, line: value.line } : undefined;
    case "focus":
      return isBoolean(value.focused) ? { type: "focus", focused: value.focused } : undefined;
    case "consultWindows":
      return isBoolean(value.open) ? { type: "consultWindows", open: value.open } : undefined;
    case "addSuggestions": {
      const suggestions = parseSuggestions(value.suggestions);
      return suggestions && { type: "addSuggestions", suggestions };
    }
    case "removeSuggestions": {
      const ids = parseList(value.ids, (id) => isString(id) ? id : undefined);
      return ids && { type: "removeSuggestions", ids };
    }
    case "reviewMode":
      return isOneOf(REVIEW_MODES, value.mode) ? { type: "reviewMode", mode: value.mode } : undefined;
    case "request": {
      if (!isNumber(value.id) || !isString(value.method) || !Object.hasOwn(PARAMS, value.method)) { return undefined; }
      const method = value.method as SourceEditorRequestMethod;
      const params = PARAMS[method](value.params);
      return params && { type: "request", id: value.id, method, params };
    }
    default:
      return undefined;
  }
}

function parseWith<T>(value: unknown, parseBody: (value: Record<string, unknown>) => T | undefined): T | undefined {
  if (!isRecord(value) || Array.isArray(value)) { return undefined; }
  const parsed = parseBody(value);
  // Only the message type is logged, never a payload.
  if (parsed === undefined && isString(value.type)) { console.warn(`Rejected source editor message of type "${value.type}"`); }
  return parsed;
}

/** @returns the message as built from validated fields, or undefined when any part of it is invalid */
export function parseSourceEditorInbound(value: unknown): SourceEditorInbound | undefined {
  return parseWith(value, parseInboundBody);
}

/** @returns the message as built from validated fields, or undefined when any part of it is invalid */
export function parseSourceEditorOutbound(value: unknown): SourceEditorOutbound | undefined {
  return parseWith(value, parseOutboundBody);
}

/** The consult window's messages to its host, beside the editor's own (like projectSearch): requests, a file's open, a window's document messages under its key and its release. */
export type ConsultOutbound = { type: "consult"; id: number; request: ConsultRequest } | { type: "consultFile"; id: number; key: string; ref: ConsultRef } | { type: "consultDoc"; key: string; message: ConsultDocOutbound } | { type: "consultRelease"; key: string }

/** What a consult window's editable file sends: a text file's pushes and save, a qmd note's item edits. */
export type ConsultDocOutbound = { type: "push"; version: number; updates: unknown[] } | { type: "save" } | { type: "saveItem"; itemId: string; body: string } | { type: "createItem"; itemId: string; body: string }

/** The host's answers to a consult window: request replies, a file's init (or why it did not open) and the window's document messages. */
export type ConsultInbound = { type: "consultReply"; id: number; reply: ConsultReply } | { type: "consultFileReply"; id: number; key: string; file: ConsultFileInit | { error: string } } | { type: "consultDoc"; key: string; message: ConsultDocInbound }

/** A consult window's file: a text file as one more client of its authority (LF text), or a qmd note's whole text. */
export type ConsultFileInit = { kind: "text"; path: string; text: string; lineBreak: "\n" | "\r\n"; version: number; dirty: boolean } | { kind: "qmd"; path: string; text: string }

export type ConsultDocInbound = Extract<SourceEditorInbound, { type: "updates" | "resync" | "dirty" }> | { type: "update"; text: string }

const isConsultRef = (value: unknown): value is ConsultRef => isConsultRequest({ kind: "open", ref: value });

function isConsultDocOutbound(value: unknown): value is ConsultDocOutbound {
  if (!isRecord(value)) { return false; }
  switch (value["type"]) {
    case "push": return isNumber(value["version"]) && Array.isArray(value["updates"]);
    case "save": return true;
    case "saveItem":
    case "createItem": return isString(value["itemId"]) && isString(value["body"]);
    default: return false;
  }
}

function isConsultDocInbound(value: unknown): value is ConsultDocInbound {
  if (!isRecord(value)) { return false; }
  switch (value["type"]) {
    case "updates": return isNumber(value["version"]) && Array.isArray(value["updates"]);
    case "resync": return isString(value["text"]) && isNumber(value["version"]);
    case "dirty": return isBoolean(value["dirty"]);
    case "update": return isString(value["text"]);
    default: return false;
  }
}

function isConsultFileInit(value: unknown): value is ConsultFileInit | { error: string } {
  if (!isRecord(value)) { return false; }
  if (value["kind"] === undefined) { return isString(value["error"]); }
  if (!isString(value["path"]) || !isString(value["text"])) { return false; }
  if (value["kind"] === "qmd") { return true; }
  return value["kind"] === "text" && (value["lineBreak"] === "\n" || value["lineBreak"] === "\r\n") && isNumber(value["version"]) && isBoolean(value["dirty"]);
}

export function isConsultOutbound(value: unknown): value is ConsultOutbound {
  if (!isRecord(value)) { return false; }
  switch (value["type"]) {
    case "consult": return isNumber(value["id"]) && isConsultRequest(value["request"]);
    case "consultFile": return isNumber(value["id"]) && isString(value["key"]) && isConsultRef(value["ref"]);
    case "consultDoc": return isString(value["key"]) && isConsultDocOutbound(value["message"]);
    case "consultRelease": return isString(value["key"]);
    default: return false;
  }
}

export function isConsultInbound(value: unknown): value is ConsultInbound {
  if (!isRecord(value)) { return false; }
  switch (value["type"]) {
    case "consultReply": return isNumber(value["id"]) && isConsultReply(value["reply"]);
    case "consultFileReply": return isNumber(value["id"]) && isString(value["key"]) && isConsultFileInit(value["file"]);
    case "consultDoc": return isString(value["key"]) && isConsultDocInbound(value["message"]);
    default: return false;
  }
}
