// The document map rail drawn in the sash between an article's code and its PDF preview: headings, marks and the two sync
// arrows, from the layouts the reader sends over a rail channel. A drag on its background still moves the sash; its buttons only click.
import { renderElement } from "../dom.js";
import { renderIcon, type IconName } from "../../icons/index.js";
import type { RailHeading, RailMark, RailMarkKind, ViewRailChannel } from "./railChannel.js";

const COLLAPSED_KEY = "labshelf.preview.documentMap.collapsed";
/** The sash's class while it carries a map: as wide as the rail, without its grip. */
export const SASH_RAIL_CLASS = "ls-split-sash--rail";

const MARK_NAMES: Record<RailMarkKind, string> = {
  comment: "Comment", edit: "Suggested edit", equation: "Equation", figure: "Figure", table: "Table", image: "Image",
};

export interface DocumentMapRailView {
  /** Removes the rail and gives the sash back its grip. */
  dispose(): void;
}

function readCollapsed(): boolean {
  try { return localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return false; }
}

function storeCollapsed(collapsed: boolean): void {
  try { localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0"); } catch { /* storage is optional: the rail opens expanded next time */ }
}

function railButton(className: string, label: string, glyph: IconName, onClick: () => void): HTMLButtonElement {
  const button = renderElement("button", { class: `ls-docmap-button ${className}`, type: "button", title: label, "aria-label": label, html: renderIcon(glyph) });
  button.addEventListener("click", onClick);
  return button;
}

const percent = (share: number): string => `${Number((Math.min(1, Math.max(0, share)) * 100).toFixed(3))}%`;

function headingNode(heading: RailHeading, index: number): HTMLElement {
  return renderElement("button", {
    class: "ls-docmap-heading", type: "button", "data-depth": String(heading.depth), "data-entry": "heading", "data-index": String(index),
    "data-tip": `${heading.title} · ${heading.file}:${heading.line}`, "aria-label": heading.title, style: `top:${percent(heading.top)}`,
  }, heading.number !== undefined ? renderElement("span", { class: "ls-docmap-number" }, String(heading.number)) : null);
}

function markNode(mark: RailMark, index: number): HTMLElement {
  const name = MARK_NAMES[mark.kind] ?? mark.kind;
  return renderElement("button", {
    class: "ls-docmap-mark", type: "button", "data-kind": mark.kind, "data-entry": "mark", "data-index": String(index),
    "data-tip": mark.label ? `${name} · ${mark.label}` : name, "aria-label": name, style: `top:${percent(mark.top)}`,
  });
}

/**
 * Draws the document map into `sash` (a sash wired by attachSplitSash) from what `channel` brings; hidden until the first layout.
 * Buttons stop pointerdown so a click never starts a drag; a press anywhere else in the rail bubbles to the sash and resizes the split.
 */
export function mountDocumentMapRail(sash: HTMLElement, channel: ViewRailChannel): DocumentMapRailView {
  const rail = renderElement("nav", { class: "ls-docmap", "aria-label": "Document map", hidden: "" });
  const items = renderElement("div", { class: "ls-docmap-items" });
  const track = renderElement("div", { class: "ls-docmap-track" }, renderElement("div", { class: "ls-docmap-line" }), items);
  const tip = renderElement("div", { class: "ls-docmap-tip", role: "tooltip", hidden: "" });
  rail.append(renderRailHead(rail, tip, channel), track, tip);
  sash.append(rail);

  wireRailItems(rail, items, tip, track, channel);
  const off = channel.onMessage((message) => {
    if (message.type !== "layout") { return; }
    items.replaceChildren(...message.headings.map(headingNode), ...message.marks.map(markNode));
    rail.hidden = false;
    sash.classList.add(SASH_RAIL_CLASS);
  });
  channel.post({ type: "hello" });
  return {
    dispose() {
      off();
      rail.remove();
      sash.classList.remove(SASH_RAIL_CLASS);
    },
  };
}

/** The collapse toggle, kept across pages, and the two sync arrows; collapsed, the rail keeps only these. */
function renderRailHead(rail: HTMLElement, tip: HTMLElement, channel: ViewRailChannel): HTMLElement {
  let collapsed = readCollapsed();
  const setCollapsed = (next: boolean): void => {
    collapsed = next;
    storeCollapsed(next);
    rail.toggleAttribute("data-collapsed", next);
    const label = next ? "Show the document map" : "Hide the document map";
    toggle.title = label;
    toggle.setAttribute("aria-label", label);
    toggle.innerHTML = renderIcon(next ? "chevron-right" : "chevron-left");
    tip.hidden = true;
  };
  const toggle = railButton("ls-docmap-toggle", "", "chevron-left", () => setCollapsed(!collapsed));
  const toSource = railButton("ls-docmap-sync", "Show this place in the source", "arrow-left", () => channel.post({ type: "toSource" }));
  const toPdf = railButton("ls-docmap-sync", "Show the editor cursor in the PDF", "arrow-right", () => channel.post({ type: "toPdf" }));
  setCollapsed(collapsed);
  return renderElement("div", { class: "ls-docmap-head" }, toggle, toSource, toPdf);
}

/** Clicks on headings and marks, their tooltips toward the PDF, and the pointerdown guard that keeps buttons out of the sash's drag. */
function wireRailItems(rail: HTMLElement, items: HTMLElement, tip: HTMLElement, track: HTMLElement, channel: ViewRailChannel): void {
  rail.addEventListener("pointerdown", (event) => {
    if (event.target instanceof Element && event.target.closest("button")) { event.stopPropagation(); }
  });
  const entryOf = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>("[data-entry]") : null);
  items.addEventListener("click", (event) => {
    const node = entryOf(event.target);
    if (!node) { return; }
    channel.post({ type: "go", entry: node.dataset["entry"] === "mark" ? "mark" : "heading", index: Number(node.dataset["index"]) });
  });
  items.addEventListener("pointerover", (event) => {
    const node = entryOf(event.target);
    if (!node) { return; }
    tip.textContent = node.dataset["tip"] ?? "";
    tip.hidden = false;
    tip.style.top = `${node.offsetTop + track.offsetTop}px`;
  });
  items.addEventListener("pointerout", (event) => { if (entryOf(event.target)) { tip.hidden = true; } });
}
