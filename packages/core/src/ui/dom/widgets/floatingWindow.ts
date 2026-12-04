// Non-modal floating windows: a card with a head (icon, title, the host's tools, Open, close) and a body the host fills. The user drags it by the head, sizes it
// by any edge or corner (or the corner grip's arrow keys), and clicking or focusing inside raises it above the others of its manager. A window takes focus
// when it opens; Escape inside closes it (unless something inside handled that Escape first) and gives focus back to what had it before. F6 / Shift+F6
// cycle focus through the page and the windows. When the viewport narrows, every window scales its place and size from where the user left it, so
// cascaded windows stay apart. No scrim, no focus trap.
import { renderIcon, type IconName } from "../../icons/index.js";
import { renderElement } from "../dom.js";
import { showToast } from "./toast.js";

const MIN_WIDTH = 320;
const MIN_HEIGHT = 220;
const MAX_WIDTH_SHARE = 0.95;
const MAX_HEIGHT_SHARE = 0.9;
const DEFAULT_WIDTH = 520;
const DEFAULT_HEIGHT = 420;
const RESIZE_STEP = 16;
const RESIZE_STEP_SHIFT = 64;
const CASCADE = 24;
/** The gap kept between a window placed in a corner and the viewport's edge. */
const EDGE_GAP = 8;
const DEFAULT_MAX_OPEN = 4;
/** Floating windows stack from here, below the modal dialogs (1001) and their scrim (900). */
const Z_BASE = 800;

interface Size { width: number; height: number }
interface Box extends Size { left: number; top: number }

/** The size the user gave each kind of window, so the next one of that kind opens at it (kept while the page lives, across managers). */
const sizes = new Map<string, Size>();
let windowCount = 0;

export interface FloatingWindowSpec {
  /** Keys the remembered size. */
  kind: string;
  title: string;
  /** The head title's hover text, such as the full name behind a short title. */
  tooltip?: string;
  /** An icon name of the core icon set, shown before the title. */
  icon?: string;
  /** Adds an Open button to the head that calls it. */
  onOpen?: () => void;
  /** Runs when the window closes (a host flush); the window is removed once it settles, even when it throws. */
  onClose?: () => void | Promise<void>;
}

export interface FloatingWindow {
  readonly id: string;
  readonly kind: string;
  readonly element: HTMLElement;
  /** The area the host fills. */
  readonly body: HTMLElement;
  /** A slot in the head, before Open and Close, for the host's own compact buttons. */
  readonly tools: HTMLElement;
  /** The head's title; setting it also names the dialog. */
  title: string;
  raise(): void;
  /** Puts the window back inside the viewport and raises it. */
  bringIntoView(): void;
  close(): Promise<void>;
  readonly closed: boolean;
}

export interface FloatingWindows {
  open(spec: FloatingWindowSpec): FloatingWindow;
  /** The open windows, in open order. */
  list(): readonly FloatingWindow[];
  /** Calls `listener` after a window opens, closes or changes its title; returns the unsubscribe. */
  onChange(listener: () => void): () => void;
  closeAll(): Promise<void>;
  /**
   * Moves focus to the next stop of the F6 cycle (the page, then the windows newest first), or the previous one when `backward`: what F6 / Shift+F6 do,
   * for a host that takes those keys before the page sees them (VS Code's workbench). False when no window is open, so nothing moved.
   */
  cycleFocus(backward: boolean): boolean;
}

interface Entry {
  win: FloatingWindow;
  /** Where the window is shown. */
  box: Box;
  /** Where the user (or the opening) put it, and the viewport it was put in; a narrower viewport scales it down from there. */
  wanted: Box;
  at: Size;
  /** The element focused inside the window last, which F6 goes back to. */
  lastFocus: HTMLElement | null;
  closing: boolean;
}

/** The edges a handle moves: -1 the left or top edge, 1 the right or bottom one, 0 neither. */
type Edges = readonly [x: -1 | 0 | 1, y: -1 | 0 | 1];
const HANDLES: ReadonlyArray<readonly [name: string, edges: Edges]> = [
  ["n", [0, -1]], ["s", [0, 1]], ["w", [-1, 0]], ["e", [1, 0]], ["nw", [-1, -1]], ["ne", [1, -1]], ["sw", [-1, 1]], ["se", [1, 1]],
];

function clamp(value: number, min: number, max: number): number { return Math.min(max, Math.max(min, value)); }

const viewport = (): Size => ({ width: window.innerWidth, height: window.innerHeight });

export interface FloatingWindowsOptions {
  /** Where the windows mount; the page body by default. */
  root?: HTMLElement;
  /** At most this many open at once (4); past it the oldest closes, with a notice naming it. */
  max?: number;
  /** The band at the top of the viewport no window may cover, such as the surface's toolbar, in px; read on each move. */
  topInset?: () => number;
}

const WINDOW_SELECTOR = ".ls-floating-window";
const RECENT_FOCUS_KEPT = 8;
/** The elements outside every floating window that took focus last, newest last; kept from the first manager on, so a window opened while focus sat on a chooser that is now gone can still go back to the page. */
const recentFocus: HTMLElement[] = [];
let watchingFocus = false;
function watchFocus(): void {
  if (watchingFocus) return;
  watchingFocus = true;
  document.addEventListener("focusin", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target === document.body || target.closest(WINDOW_SELECTOR)) return;
    const at = recentFocus.indexOf(target);
    if (at >= 0) recentFocus.splice(at, 1);
    recentFocus.push(target);
    if (recentFocus.length > RECENT_FOCUS_KEPT) recentFocus.shift();
  }, true);
}

/** Creates a manager of floating windows; each is mounted in `root` (the page body by default), at most `max` (4) open at once. */
export function createFloatingWindows(options?: FloatingWindowsOptions): FloatingWindows {
  const max = Math.max(1, options?.max ?? DEFAULT_MAX_OPEN);
  watchFocus();
  const inset = (): number => Math.max(0, Math.min(options?.topInset?.() ?? 0, window.innerHeight - MIN_HEIGHT));

  const limits = (): { maxWidth: number; maxHeight: number } => ({
    maxWidth: Math.max(MIN_WIDTH, Math.floor(window.innerWidth * MAX_WIDTH_SHARE)),
    maxHeight: Math.max(MIN_HEIGHT, Math.min(Math.floor(window.innerHeight * MAX_HEIGHT_SHARE), window.innerHeight - inset())),
  });
  const clampSize = (width: number, height: number): Size => {
    const { maxWidth, maxHeight } = limits();
    return { width: clamp(width, MIN_WIDTH, maxWidth), height: clamp(height, MIN_HEIGHT, maxHeight) };
  };
  /** `box` moved so it lies inside the viewport, below the top inset. */
  const clampPosition = (box: Box): Box => {
    const top = inset();
    return {
      ...box,
      left: clamp(box.left, 0, Math.max(0, window.innerWidth - box.width)),
      top: clamp(box.top, top, Math.max(top, window.innerHeight - box.height)),
    };
  };

  const entries: Entry[] = [];
  /** Back to front. */
  const stack: Entry[] = [];
  const listeners = new Set<() => void>();
  let lastOpened: Entry | null = null;
  /** The element outside every window that had focus last: where F6 goes after the last window, and where a closed window falls back to. */
  let home: HTMLElement | null = null;

  const notify = (): void => { for (const listener of [...listeners]) listener(); };

  const restack = (): void => {
    stack.forEach((entry, index) => {
      entry.win.element.style.zIndex = String(Z_BASE + index);
      entry.win.element.classList.toggle("is-front", index === stack.length - 1);
    });
  };
  const raise = (entry: Entry): void => {
    const at = stack.indexOf(entry);
    if (at === stack.length - 1) return;
    if (at >= 0) stack.splice(at, 1);
    stack.push(entry);
    restack();
  };

  const apply = (entry: Entry, box: Box): void => {
    entry.box = box;
    const style = entry.win.element.style;
    style.left = `${box.left}px`;
    style.top = `${box.top}px`;
    style.width = `${box.width}px`;
    style.height = `${box.height}px`;
  };
  /** Shows `box` as where the user put the window in the current viewport. */
  const settle = (entry: Entry, box: Box): void => {
    entry.wanted = box;
    entry.at = viewport();
    apply(entry, box);
  };
  const moveTo = (entry: Entry, left: number, top: number): void => settle(entry, clampPosition({ ...entry.box, left, top }));
  const resizeTo = (entry: Entry, width: number, height: number, kind: string): void => {
    const size = clampSize(width, height);
    sizes.set(kind, size);
    settle(entry, clampPosition({ ...entry.box, ...size }));
  };
  /** Sizes `from` by dragging its `edges` by (dx, dy): a left or top edge moves the window too, so the opposite edge stays put. */
  const resizeEdges = (entry: Entry, from: Box, edges: Edges, dx: number, dy: number, kind: string): void => {
    const { maxWidth, maxHeight } = limits();
    // A left or top edge stops at the viewport, so the window never grows past it.
    const growX = edges[0] === -1 ? Math.min(-dx, from.left) : edges[0] * dx;
    const growY = edges[1] === -1 ? Math.min(-dy, from.top) : edges[1] * dy;
    const width = clamp(from.width + growX, MIN_WIDTH, maxWidth);
    const height = clamp(from.height + growY, MIN_HEIGHT, maxHeight);
    const left = edges[0] === -1 ? from.left + from.width - width : from.left;
    const top = edges[1] === -1 ? from.top + from.height - height : from.top;
    sizes.set(kind, { width, height });
    settle(entry, clampPosition({ left, top, width, height }));
  };
  /**
   * Fits the window to the viewport: in one narrower or lower than the one it was put in, its place and size scale down by the same share (so
   * cascaded windows keep apart); in a larger one it goes back to where it was put.
   */
  const refit = (entry: Entry): void => {
    const now = viewport();
    const sx = Math.min(1, now.width / Math.max(1, entry.at.width));
    const sy = Math.min(1, now.height / Math.max(1, entry.at.height));
    const { wanted } = entry;
    const size = clampSize(Math.round(wanted.width * sx), Math.round(wanted.height * sy));
    apply(entry, clampPosition({ ...size, left: Math.round(wanted.left * sx), top: Math.round(wanted.top * sy) }));
  };

  const owning = (node: EventTarget | null): Entry | undefined => (node instanceof Node ? entries.find((entry) => entry.win.element.contains(node)) : undefined);
  const focusEntry = (entry: Entry): void => {
    const inner = entry.lastFocus?.isConnected && entry.win.element.contains(entry.lastFocus) ? entry.lastFocus : entry.win.element;
    inner.focus({ preventScroll: true });
  };
  /** From the page to the windows newest first, then back to the page; false when no window is open. */
  const cycleFocus = (backward: boolean): boolean => {
    const live = entries.filter((entry) => !entry.closing && entry.win.element.isConnected).reverse();
    if (live.length === 0) return false;
    const stops: Array<Entry | "home"> = home?.isConnected ? ["home", ...live] : live;
    const current = owning(document.activeElement);
    const at = stops.indexOf(current ?? "home");
    const next = stops[(Math.max(0, at) + (at < 0 ? 0 : backward ? -1 : 1) + stops.length) % stops.length]!;
    if (next === "home") home?.focus({ preventScroll: true });
    else focusEntry(next);
    return true;
  };
  /** F6 / Shift+F6 run the cycle. */
  const onDocumentKey = (event: KeyboardEvent): void => {
    if (event.key !== "F6" || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (cycleFocus(event.shiftKey)) event.preventDefault();
  };
  const onDocumentFocus = (event: FocusEvent): void => {
    const target = event.target;
    if (target instanceof HTMLElement && target !== document.body && !owning(target)) home = target;
  };
  let listening = false;
  const listen = (on: boolean): void => {
    if (on === listening) return;
    listening = on;
    if (on) {
      document.addEventListener("keydown", onDocumentKey);
      document.addEventListener("focusin", onDocumentFocus, true);
    } else {
      document.removeEventListener("keydown", onDocumentKey);
      document.removeEventListener("focusin", onDocumentFocus, true);
    }
  };

  function open(spec: FloatingWindowSpec): FloatingWindow {
    const id = `ls-floating-window-${++windowCount}`;
    let title = spec.title;
    const titleEl = renderElement("span", { class: "ls-floating-window-title", text: title, title: spec.tooltip ?? title });
    const head = renderElement("header", { class: "ls-floating-window-head" },
      spec.icon ? renderElement("span", { class: "ls-floating-window-icon", "aria-hidden": "true", html: renderIcon(spec.icon as IconName) }) : null,
      titleEl);
    const openButton = spec.onOpen ? headButton("Open", "external") : null;
    const closeButton = headButton("Close", "x");
    const tools = renderElement("div", { class: "ls-floating-window-tools" });
    const actions = renderElement("div", { class: "ls-floating-window-actions" }, openButton, closeButton);
    head.append(tools, actions);
    const body = renderElement("div", { class: "ls-floating-window-body" });
    const element = renderElement("section", { class: "ls-floating-window", id, role: "dialog", "aria-label": title, tabindex: "-1" }, head, body);

    let closePromise: Promise<void> | null = null;
    let closed = false;
    const win: FloatingWindow = {
      id, kind: spec.kind, element, body, tools,
      get title() { return title; },
      set title(value: string) {
        title = value;
        titleEl.textContent = value;
        element.setAttribute("aria-label", value);
        notify();
      },
      raise: () => raise(entry),
      bringIntoView: () => { refit(entry); raise(entry); },
      close: () => {
        closePromise ??= (async () => {
          entry.closing = true;
          try { await spec.onClose?.(); } catch { /* the host's flush failed: the window still closes */ }
          closed = true;
          window.removeEventListener("resize", onViewportResize);
          const hadFocus = element.contains(document.activeElement);
          element.remove();
          for (const list of [entries, stack]) { const at = list.indexOf(entry); if (at >= 0) list.splice(at, 1); }
          if (lastOpened === entry) lastOpened = entries.at(-1) ?? null;
          if (entries.length === 0) listen(false);
          // Focus goes back to what had it before the window opened, else to the page, else to the front window, so typing is not lost.
          if (hadFocus) {
            const back = [returnTo, home, ...[...recentFocus].reverse()].find((candidate) => candidate?.isConnected && !owning(candidate));
            const front = stack.at(-1);
            if (back) back.focus({ preventScroll: true });
            else if (front) focusEntry(front);
          }
          notify();
        })();
        return closePromise;
      },
      get closed() { return closed; },
    };
    const placed = place(spec.kind);
    const entry: Entry = { win, box: placed, wanted: placed, at: viewport(), lastFocus: null, closing: false };
    const onViewportResize = (): void => refit(entry);
    const active = document.activeElement;
    const returnTo = active instanceof HTMLElement && active !== document.body ? active : null;
    if (returnTo && !owning(returnTo)) home = returnTo;

    openButton?.addEventListener("click", () => spec.onOpen?.());
    closeButton.addEventListener("click", () => { void win.close(); });
    element.addEventListener("pointerdown", () => raise(entry));
    element.addEventListener("focusin", (event) => {
      if (event.target instanceof HTMLElement && event.target !== element) entry.lastFocus = event.target;
      raise(entry);
    });
    element.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      void win.close();
    });
    attachMove(head, entry);
    for (const [name, edges] of HANDLES) element.append(renderEdge(entry, spec.kind, name, edges));
    element.append(renderGrip(entry, spec.kind));
    window.addEventListener("resize", onViewportResize);

    apply(entry, entry.box);
    (options?.root ?? document.body).append(element);
    entries.push(entry);
    stack.push(entry);
    restack();
    lastOpened = entry;
    listen(true);
    // Focus moves in, so the keyboard reaches the window (it is mounted after the page's own controls) and Escape closes it.
    element.focus({ preventScroll: true });
    notify();
    // Past the cap the oldest by open order goes, with a notice naming it; the one just opened is never the one.
    const live = entries.filter((candidate) => !candidate.closing);
    for (let i = 0; live.length - i > max; i += 1) {
      const oldest = live[i]!.win;
      showToast(`Closed ${oldest.title}: at most ${max} windows stay open at once.`);
      void oldest.close();
    }
    return win;
  }

  /**
   * The first window opens centred. Each next one goes where it covers the open windows least, of: 24px right and down from the last opened,
   * the centre and the four corners; on a tie the earlier spot of that list wins.
   */
  function place(kind: string): Box {
    const size = clampSize(sizes.get(kind)?.width ?? DEFAULT_WIDTH, sizes.get(kind)?.height ?? DEFAULT_HEIGHT);
    const centred = clampPosition({ ...size, left: (window.innerWidth - size.width) / 2, top: (window.innerHeight - size.height) / 2 });
    const open = entries.filter((entry) => !entry.closing).map((entry) => entry.box);
    const from = lastOpened?.box ?? null;
    if (!from || open.length === 0) return centred;
    const right = window.innerWidth - size.width - EDGE_GAP;
    const bottom = window.innerHeight - size.height - EDGE_GAP;
    const top = inset() + EDGE_GAP;
    const spots = [
      { left: from.left + CASCADE, top: from.top + CASCADE }, centred,
      { left: EDGE_GAP, top }, { left: right, top }, { left: EDGE_GAP, top: bottom }, { left: right, top: bottom },
    ].map((spot) => clampPosition({ ...size, left: spot.left, top: spot.top }));
    const covered = (box: Box): number => open.reduce((sum, other) =>
      sum + Math.max(0, Math.min(box.left + box.width, other.left + other.width) - Math.max(box.left, other.left))
        * Math.max(0, Math.min(box.top + box.height, other.top + other.height) - Math.max(box.top, other.top)), 0);
    let best = spots[0]!;
    let least = covered(best);
    for (const spot of spots.slice(1)) {
      const area = covered(spot);
      if (area < least) { best = spot; least = area; }
    }
    return best;
  }

  /** Dragging the head (not its buttons) moves the window; it stays inside the viewport. */
  function attachMove(head: HTMLElement, entry: Entry): void {
    head.addEventListener("pointerdown", (event) => {
      if ((event.target as Element | null)?.closest("button, input, select, textarea, a")) return;
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      const start = { x: event.clientX, y: event.clientY, left: entry.box.left, top: entry.box.top };
      head.setPointerCapture?.(event.pointerId);
      const move = (next: PointerEvent): void => moveTo(entry, start.left + next.clientX - start.x, start.top + next.clientY - start.y);
      const end = (): void => {
        head.removeEventListener("pointermove", move);
        head.removeEventListener("pointerup", end);
        head.removeEventListener("pointercancel", end);
      };
      head.addEventListener("pointermove", move);
      head.addEventListener("pointerup", end);
      head.addEventListener("pointercancel", end);
    });
  }

  /** Calls `move` with the pointer's travel from a press on `handle` until it is released. */
  function trackDrag(handle: HTMLElement, event: PointerEvent, move: (dx: number, dy: number) => void): void {
    event.preventDefault();
    event.stopPropagation();
    const start = { x: event.clientX, y: event.clientY };
    handle.setPointerCapture?.(event.pointerId);
    const onMove = (next: PointerEvent): void => move(next.clientX - start.x, next.clientY - start.y);
    const end = (): void => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  /** An invisible strip along one edge or corner; dragging it sizes the window from that side. */
  function renderEdge(entry: Entry, kind: string, name: string, edges: Edges): HTMLElement {
    const edge = renderElement("div", { class: `ls-floating-window-edge ls-floating-window-edge-${name}`, "aria-hidden": "true" });
    edge.addEventListener("pointerdown", (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      const from = { ...entry.box };
      trackDrag(edge, event, (dx, dy) => resizeEdges(entry, from, edges, dx, dy, kind));
    });
    return edge;
  }

  /** The corner grip: dragging it, or the arrow keys while it has focus (Shift for bigger steps), sizes the window between the limits. */
  function renderGrip(entry: Entry, kind: string): HTMLElement {
    const grip = renderElement("div", { class: "ls-floating-window-resize", role: "separator", tabindex: "0", "aria-label": "Resize", title: "Drag to resize" });
    grip.addEventListener("pointerdown", (event) => {
      const from = { width: entry.box.width, height: entry.box.height };
      trackDrag(grip, event, (dx, dy) => resizeTo(entry, from.width + dx, from.height + dy, kind));
    });
    grip.addEventListener("keydown", (event) => {
      const step = event.shiftKey ? RESIZE_STEP_SHIFT : RESIZE_STEP;
      const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const change = delta[event.key];
      if (!change) return;
      event.preventDefault();
      resizeTo(entry, entry.box.width + change[0], entry.box.height + change[1], kind);
    });
    return grip;
  }

  return {
    open,
    list: () => entries.map((entry) => entry.win),
    onChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async closeAll() { await Promise.all(entries.map((entry) => entry.win.close())); },
    cycleFocus,
  };
}

function headButton(label: string, icon: IconName): HTMLButtonElement {
  return renderElement("button", { class: "ls-floating-window-btn", type: "button", "aria-label": label, title: label, html: renderIcon(icon) });
}
