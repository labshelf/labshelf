// Opens a paper as a tab of the library page's workspace, else in a reader window of its own (focusing one that is already open through
// a BroadcastChannel ping), and stores the reader preferences (VS Code's labshelf.reader.* settings) in bx.storage.local;
// shared by the reader, options and library pages.
import { normalizeReaderPrefs, type ReaderPrefs } from "@labshelf/core";
import { bx } from "../../platform";

/** What the library page publishes on its window so its own code opens papers in its workspace. */
interface LibraryWorkspaceHandle {
  /** Opens or focuses the paper's tab in the workspace and brings the library's browser tab to the front. */
  openPaper(paperId: string, page?: number): Promise<void>;
}

declare global {
  interface Window { labshelfWorkspace?: LibraryWorkspaceHandle; labshelfLibraryDetails?: { reveal(paperId: string): Promise<void>; toggle(paperId: string): Promise<void> } }
}

type AppPage = "library" | "reader" | "options";

// On the site the library is the app root (index.html) and the reader and options pages sit in folders beneath it.
const SITE_PAGES: Record<AppPage, string> = { library: "./", reader: "reader/", options: "options/" };
const EXTENSION_PAGES: Record<AppPage, string> = { library: "libraryPage/index.html", reader: "reader/index.html", options: "options/index.html" };

/**
 * @returns the URL of an app page, absolute against the app root on the site (the extension path in the extension build), followed by
 * `suffix` as it is (a `?query`, a `#hash` or both).
 */
export function appPageUrl(page: AppPage, suffix = ""): string {
  const onSite = /^https?:/.test(bx.runtime.getURL("./"));
  return `${bx.runtime.getURL((onSite ? SITE_PAGES : EXTENSION_PAGES)[page])}${suffix}`;
}

/**
 * @returns the URL of the reader page for a paper.
 */
export function createReaderUrl(paperId: string, page?: number): string {
  const q = new URLSearchParams({ paper: paperId });
  if (page && Number.isInteger(page) && page > 0) q.set("page", String(page));
  return appPageUrl("reader", `?${q.toString()}`);
}

/**
 * Parses the reader page's query string.
 * @returns the paper id (null when absent) and an optional page.
 */
export function parseReaderQuery(search: string): { paperId: string | null; page?: number } {
  const q = new URLSearchParams(search);
  const paperId = q.get("paper")?.trim() || null;
  const page = Number(q.get("page"));
  return Number.isInteger(page) && page > 0 ? { paperId, page } : { paperId };
}

const READ_PARAM = "read";

/**
 * Parses the library page's `?read=` query.
 * @returns the paper to open with its optional page, or null when the query names none.
 */
export function parseLibraryReadQuery(search: string): { paperId: string; page?: number } | null {
  const q = new URLSearchParams(search);
  const paperId = q.get(READ_PARAM)?.trim();
  if (!paperId) return null;
  const page = Number(q.get("page"));
  return Number.isInteger(page) && page > 0 ? { paperId, page } : { paperId };
}

/** Brings this page's window (the top page when called from a frame) to the front. */
export async function focusCurrentTab(): Promise<void> {
  window.focus();
}

// ---- The reader-focus protocol: a ping on one channel that an open reader tab of the paper answers.
const READER_CHANNEL = "labshelf-reader";
const FOCUS_ANSWER_MS = 300;

/** What the readers and the pages that open them say to each other on the reader channel. */
type ReaderChannelMessage = { type: "focus"; paperId: string } | { type: "focused" } | { type: "reader.themesChanged"; themes: unknown[] };

/** The name of the window that shows a paper's reader, so opening it again reuses that window. */
const readerWindowName = (paperId: string): string => `labshelf-reader-${paperId}`;

/**
 * Asks the open reader tabs of the paper to come forward.
 * @returns true when one answered within 300 ms, false when none is open.
 */
export function focusOpenReader(paperId: string): Promise<boolean> {
  if (typeof BroadcastChannel === "undefined") return Promise.resolve(false);
  const channel = new BroadcastChannel(READER_CHANNEL);
  return new Promise<boolean>((resolve) => {
    const done = (answered: boolean): void => { clearTimeout(timer); channel.close(); resolve(answered); };
    const timer = setTimeout(() => done(false), FOCUS_ANSWER_MS);
    channel.onmessage = (event: MessageEvent) => { if ((event.data as ReaderChannelMessage | undefined)?.type === "focused") done(true); };
    channel.postMessage({ type: "focus", paperId } satisfies ReaderChannelMessage);
  });
}

/**
 * Listens on the reader channel; `handle` gets each message and the channel to answer on.
 * @returns a function that stops listening.
 */
function listenOnReaderChannel(handle: (message: ReaderChannelMessage, channel: BroadcastChannel) => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  const channel = new BroadcastChannel(READER_CHANNEL);
  channel.onmessage = (event: MessageEvent) => {
    const message = event.data as ReaderChannelMessage | undefined;
    if (message) handle(message, channel);
  };
  return () => channel.close();
}

/**
 * For a reader tab of its own: answers the focus pings that name `paperId` by focusing this window (then calling `onFocus`).
 * @returns a function that stops answering.
 */
export function answerReaderFocus(paperId: string, onFocus?: () => void): () => void {
  return listenOnReaderChannel((message, channel) => {
    if (message.type !== "focus" || message.paperId !== paperId) return;
    window.focus();
    onFocus?.();
    channel.postMessage({ type: "focused" } satisfies ReaderChannelMessage);
  });
}

/**
 * Hears the reader tabs' other notices (custom themes changed).
 * @returns a function that stops listening.
 */
export function onReaderThemesChanged(cb: (themes: unknown[]) => void): () => void {
  return listenOnReaderChannel((message) => {
    if (message.type === "reader.themesChanged" && Array.isArray(message.themes)) cb(message.themes);
  });
}

/** Opens the paper in this page's workspace when it is the library, else in the paper's reader window, without looking for an open one. */
export async function openReaderHere(paperId: string, page?: number): Promise<void> {
  if (window.labshelfWorkspace) { await window.labshelfWorkspace.openPaper(paperId, page); return; }
  window.open(createReaderUrl(paperId, page), readerWindowName(paperId));
}

/** Opens the paper: in this page's workspace when it is the library, else the open reader tab of the paper comes forward, else a window opens. */
export async function openReader(paperId: string, page?: number): Promise<void> {
  if (!window.labshelfWorkspace && await focusOpenReader(paperId)) return;
  await openReaderHere(paperId, page);
}

/** Toggles the Details of the library framing this reader, else opens the library with this paper selected and its Details shown. */
export async function toggleLibraryDetails(paperId: string): Promise<void> {
  const self = globalThis.window as Window | undefined;
  const framing = self && self.parent !== self ? self.parent.labshelfLibraryDetails : undefined;
  if (framing) { await framing.toggle(paperId); return; }
  const query = new URLSearchParams({ paper: paperId, details: "1" });
  window.open(appPageUrl("library", `?${query}`), "labshelf-library");
}

const READER_PREFS_KEY = "labshelf.readerPrefs";

/**
 * @returns the stored preferences, every missing or invalid value replaced by its default.
 */
export async function loadReaderPrefs(): Promise<ReaderPrefs> {
  const raw = (await bx.storage.local.get(READER_PREFS_KEY)) as Record<string, unknown>;
  const stored = raw[READER_PREFS_KEY];
  return normalizeReaderPrefs(stored && typeof stored === "object" ? (stored as Record<string, unknown>) : null);
}

/**
 * Merges a patch into the stored preferences; the result is normalized before it is written.
 * @returns the preferences now stored.
 */
export async function writeReaderPrefs(patch: Partial<ReaderPrefs>): Promise<ReaderPrefs> {
  const next = normalizeReaderPrefs({ ...(await loadReaderPrefs()), ...patch });
  await bx.storage.local.set({ [READER_PREFS_KEY]: next });
  return next;
}

/**
 * Fires whenever another page (the options page) changes the stored preferences.
 * @returns a function that removes the listener.
 */
export function onReaderPrefsChange(cb: (prefs: ReaderPrefs) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string): void => {
    if (area !== "local" || !(READER_PREFS_KEY in changes)) return;
    const value = changes[READER_PREFS_KEY]?.newValue;
    cb(normalizeReaderPrefs(value && typeof value === "object" ? (value as Record<string, unknown>) : null));
  };
  bx.storage.onChanged.addListener(listener);
  return () => bx.storage.onChanged.removeListener(listener);
}
