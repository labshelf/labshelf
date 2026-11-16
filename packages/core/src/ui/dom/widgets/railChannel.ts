// The channel between a build preview's reader, which measures the document map, and the rail drawn in the split's sash: typed messages,
// carried in the page (VS Code, where the reader and the sash share the page) or between a page and its reader iframe (the browser).

/** A heading of the outline, in source order; `depth` 0 is the top level the document uses, and the rail draws 0 to 2. */
export interface RailHeading {
  depth: number;
  /** The top level's running number. */
  number?: number;
  title: string;
  file: string;
  line: number;
}

export type RailMarkKind = "comment" | "edit" | "equation" | "figure" | "table" | "image";

/** A mark of the outline, in source order. */
export interface RailMark {
  /** The index of the heading the mark sits under; -1 before the first heading. */
  under: number;
  kind: RailMarkKind;
  label?: string;
  /** How many marks this one stands for, when neighbours of its kind without a label were folded into it. */
  count?: number;
}

/**
 * What the reader sends: the whole layout when the map changes. The rail is a fixed table of contents, not a scroll bar:
 * headings and the marks under them in source order, and nothing follows the PDF's scroll (user decision).
 */
export type ReaderToRail = { type: "layout"; headings: RailHeading[]; marks: RailMark[] };

/** What the rail sends: go to a heading or mark of the last layout, the two sync arrows, and hello so a late rail gets the current layout. */
export type RailToReader = { type: "go"; entry: "heading" | "mark"; index: number } | { type: "toSource" } | { type: "toPdf" } | { type: "hello" };

export interface RailChannel<Out, In> {
  post(message: Out): void;
  /** @returns the function that stops listening. */
  onMessage(listener: (message: In) => void): () => void;
}

/** The reader's end of the channel. */
export type ReaderRailChannel = RailChannel<ReaderToRail, RailToReader>;
/** The rail view's end of the channel. */
export type ViewRailChannel = RailChannel<RailToReader, ReaderToRail>;

const RAIL_TYPES = new Set(["layout", "go", "toSource", "toPdf", "hello"]);
const ENVELOPE = "docmap";

/** Two connected ends in one page: what one end posts, the other's listeners receive. */
export function createRailChannelPair(): { reader: ReaderRailChannel; rail: ViewRailChannel } {
  const toRail = new EventTarget();
  const toReader = new EventTarget();
  const end = <Out, In>(out: EventTarget, inbox: EventTarget): RailChannel<Out, In> => ({
    post: (message) => { out.dispatchEvent(new CustomEvent("message", { detail: message })); },
    onMessage(listener) {
      const handle = (event: Event): void => listener((event as CustomEvent<In>).detail);
      inbox.addEventListener("message", handle);
      return () => inbox.removeEventListener("message", handle);
    },
  });
  return { reader: end(toRail, toReader), rail: end(toReader, toRail) };
}

function readRailMessage(data: unknown): unknown {
  if (typeof data !== "object" || data === null || (data as { channel?: unknown }).channel !== ENVELOPE) { return undefined; }
  const message = (data as { message?: unknown }).message;
  if (typeof message !== "object" || message === null) { return undefined; }
  return RAIL_TYPES.has(String((message as { type?: unknown }).type)) ? message : undefined;
}

/**
 * One end of the channel across windows of this origin (a page and its reader iframe): posts to `peer()` and takes only its messages.
 * A message posted while `peer()` is missing or still loading is lost; the rail's hello and the reader's answer cover it.
 */
export function createWindowRailChannel<Out, In>(peer: () => Window | null | undefined): RailChannel<Out, In> {
  return {
    post(message) {
      peer()?.postMessage({ channel: ENVELOPE, message }, location.origin);
    },
    onMessage(listener) {
      const handle = (event: MessageEvent): void => {
        const source = peer();
        if (event.origin !== location.origin || !source || event.source !== source) { return; }
        const message = readRailMessage(event.data);
        if (message) { listener(message as In); }
      };
      window.addEventListener("message", handle);
      return () => window.removeEventListener("message", handle);
    },
  };
}
