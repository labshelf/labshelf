// Declares the typed runtime messages between the background, the extension pages and the content scripts, with their replies.
import type { CustomReaderTheme, MissingPdfAction, PdfMiss, PdfVersion, ResolvedMetadata } from "@labshelf/core";

export type RuntimeMessage = CaptureMessage | LibraryMessage | FetchMessage | SiteBridgeMessage;

export type RuntimeResponse =
  | { ok: true; data?: unknown }
  | { ok: false; error: string };

type CaptureMessage =
  /** Reads the paper shown in a tab (the popup's first call). */
  | { type: "capture.inspect"; tabId: number }
  /** Waits for the PDF search the inspect started; the popup shows the result. */
  | { type: "capture.findPdf"; tabId: number }
  /** Saves the inspected paper into `folder` with the user's tags and note. */
  | { type: "capture.save"; tabId: number; folder?: string; tags?: string[]; note?: string; ifNoPdf?: MissingPdfAction; retryPdf?: boolean }
  /** Saves one Google Scholar or Google search result. */
  | { type: "searchHit.save"; hit: SearchHit; folder?: string; ifNoPdf?: MissingPdfAction; retryPdf?: boolean }
  /** Popup, paper already in the library without a PDF: attach the PDF found for this tab to that copy. */
  | { type: "capture.attachPdf"; tabId: number }
  /** Library page "Find PDF": run the resolver chain for a saved paper and attach what it finds. */
  /** `replace` looks only for a better version than the paper's preprint or accepted PDF, and replaces it. */
  | { type: "paper.findPdf"; id: string; replace?: boolean }
  /** Library page "Ask the author": drafts the request email for a saved paper without a PDF. */
  | { type: "paper.askAuthor"; id: string }
  /** Popup: the offer to attach a PDF this tab showed, or the latest download, to a paper without one; null when none. */
  | { type: "pdfOffer.get"; tabId: number }
  | { type: "pdfOffer.attach"; offerId: string }
  | { type: "pdfOffer.dismiss"; offerId: string };

/** What the popup shows about the tab before saving. */
export interface DraftView {
  isPaper: boolean;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  existing?: LibraryReference;
}

export interface FindPdfReply {
  found: boolean;
  /** Who supplied it: page, scholar, publisher, arxiv, crossref, unpaywall, custom. */
  source?: string;
  /** Present when found is false: lets the popup open the dialog instantly, with no round trip. */
  miss?: PdfMiss;
  /** The search reached only the fixed API hosts for want of the all-sites grant; granting it may find the PDF. */
  needsSiteAccess?: boolean;
}

export interface WrittenPaperReply extends LibraryReference {
  status: "saved";
  title: string;
  /** Resolver that supplied the PDF, or null when the paper was saved without one. */
  pdfSource: string | null;
  /** True when nothing was written because the library already had it. */
  alreadyInLibrary?: boolean;
  /** The author choice sent nothing: finding the authors' addresses needs the all-sites grant. */
  needsSiteAccess?: boolean;
}

/** A save sent with ifNoPdf "ask" found no PDF: NOTHING was written. Re-send with ifNoPdf "save" to confirm. */
interface NoPdfData {
  status: "no-pdf";
  title: string;
  miss: PdfMiss;
}

/** Reply to capture.save and searchHit.save. */
export type WriteOutcome = WrittenPaperReply | NoPdfData;

/** Reply to capture.attachPdf and paper.findPdf. */
export interface AttachPdfReply {
  id: string;
  /** paper.pdf was written now. */
  attached: boolean;
  /** The PDF written replaced a preprint or accepted manuscript. */
  replaced?: boolean;
  source?: string;
  /** Nothing written because a PDF was already there (e.g. it was attached from another tab meanwhile). */
  alreadyHadPdf?: boolean;
  /** Present when nothing was found. */
  miss?: PdfMiss;
}

/**
 * Reply to paper.askAuthor: "mail" opened the request email, "article" opened the article page because no author
 * address was found, "none" means the paper has neither an address nor a page to open.
 */
export interface CopyRequestReply {
  id: string;
  opened: "mail" | "article" | "none";
  /** Nothing was fetched or opened: finding the authors' addresses needs the all-sites grant. */
  needsSiteAccess?: boolean;
}

/** Reply to pdfOffer.get: a PDF the user opened or downloaded that matched a paper without a PDF. */
export interface PdfOfferView {
  id: string;
  paperId: string;
  title: string;
  /** Collection holding the paper. */
  folder: string;
  /** The PDF could be fetched again; without it the paper can only be opened in the library. */
  hasBytes: boolean;
  source: "tab" | "download";
  /** The offer is badged on the tab the popup asked for. */
  onThisTab: boolean;
}

/** One Google Scholar or Google search result, as the content script reads it. */
export interface SearchHit {
  /** Identity on its page: Scholar's cluster id (data-cid), or the result link on Google. */
  key: string;
  title: string;
  /** The title link — the article's landing page. */
  url?: string;
  /** Scholar's "[PDF]" link in the right column. */
  pdfUrl?: string;
  /** As printed: abbreviated, possibly truncated. */
  authors: string[];
  venue?: string;
  year?: number;
}

type LibraryMessage =
  /** Removes a paper just saved (the popup's undo). */
  | { type: "paper.remove"; id: string }
  /** Collections a paper can be saved into, plus the last one used. */
  | { type: "library.folders" }
  /** Which of these papers the library already holds, by key. */
  | { type: "library.lookup"; items: LibraryFindItem[] }
  /** Opens the library page on a collection, optionally selecting a paper. */
  | { type: "library.open"; folder?: string; paperId?: string };

/** The site asks the background to fetch a URL its own origin cannot read for want of CORS (only core's COMPANION_FETCH_HOSTS are answered). */
export interface FetchMessage {
  type: "fetch";
  url: string;
  /** Only "GET" (the default) is answered. */
  method?: string;
}

/** Reply to fetch: the body travels as base64, because runtime messaging carries JSON only. */
export interface FetchReply {
  ok: boolean;
  status: number;
  /** The final URL after redirects. */
  url: string;
  contentType: string | null;
  body: string;
}

/** The library's copy of a paper. */
export interface LibraryReference {
  id: string;
  path: string;
  /** Collection holding it. */
  folder: string;
  /** `<path>/paper.pdf` exists in the IndexedDB files store. Required, so the compiler finds every producer. */
  hasPdf: boolean;
}

/**
 * Background (or the reader, for "annotations") -> extension pages after the library changed. Kept OUT of
 * RuntimeMessage, because background/index forces every RuntimeMessage to be
 * handled and this broadcast is not a request.
 */
export interface LibraryChangedEvent {
  type: "library.changed";
  reason: "capture" | "attach" | "remove" | "annotations" | "askAuthor" | "folder";
  paperId?: string;
  /** A sentence for open library pages to show, for a change the user did not start there (a watched tab's PDF). */
  notice?: string;
}

/** A reader tab -> the other reader tabs after it saved or deleted a custom reader theme. Kept out of RuntimeMessage like LibraryChangedEvent. */
export interface ReaderThemesChangedEvent {
  type: "reader.themesChanged";
  themes: CustomReaderTheme[];
}

export interface FolderOption {
  path: string;
  /** 0 for the root, 1 for its children, … */
  depth: number;
}

export interface FoldersReply {
  folders: FolderOption[];
  lastFolder: string;
}

export interface LibraryFindItem {
  key: string;
  doi?: string;
  arxivId?: string;
  title?: string;
  year?: number;
}

export type LibraryFindReply = Record<string, LibraryReference>;

// ----- Site bridge (content/siteBridge.ts relays these between the app on the site and the background)

/**
 * A capture waiting for the app on the site to write it into the folder library: kept in the background's inbox until the
 * site acks its id. The app adds it through the normal add path, which merges it into a paper it already holds (same DOI,
 * arXiv id or title), attaching the PDF when that paper has none.
 */
export interface InboxItem {
  id: string;
  /** When it was captured (ms since the epoch). */
  at: number;
  /** The collection it goes to (under papers/). */
  folder: string;
  metadata: ResolvedMetadata & { title: string };
  /** paper.pdf, base64: runtime messages are JSON in Chrome. */
  pdf?: string;
  pdfVersion?: PdfVersion;
  tags?: string[];
  note?: string;
}

/** One paper of the site's library index: hashed identity keys (see deriveIndexKeys) and what the badge needs to open it. */
interface SiteIndexEntry {
  id: string;
  path: string;
  pdf: boolean;
  keys: string[];
}

/** The site's library index, pushed whole; a push with a lower version than the stored one is ignored. */
export interface SiteIndex {
  v: 1;
  version: number;
  papers: SiteIndexEntry[];
}

type SiteBridgeMessage =
  /** The app tab's handshake: the background remembers the tab and replies with the inbox (SiteHelloReply). */
  | { type: "site.hello" }
  /** The site wrote these inbox items to its library. */
  | { type: "site.ack"; ids: string[] }
  /** The site's whole library index, for the badge and library.lookup. */
  | { type: "site.index"; index: SiteIndex };

export interface SiteHelloReply {
  items: InboxItem[];
}

/** Background -> the app tab's content script: a capture to hand to the page. Kept out of RuntimeMessage like a broadcast. */
export interface SiteCaptureEvent {
  type: "site.capture";
  item: InboxItem;
}
