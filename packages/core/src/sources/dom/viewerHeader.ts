// The head of the source viewer: the title, what the source is pinned at, checking its origin, its other versions and the buttons that show the side panes.
import { renderElement, renderIcon, showMenu } from "../../ui/dom/index.js";
import { SOURCE_KIND_LABEL } from "../kind.js";
import type { ViewerSource, ViewerVersion } from "../viewer/protocol.js";
import { formatDay, formatVersion, shortCommit } from "./viewerText.js";

export interface HeaderHandlers {
  onCopyCommit(): void;
  onCheckUpdates(): void;
  onOpenVersion(id: string): void;
  onOpenOrigin(url: string): void;
  onBring(from: ViewerVersion): void;
}

export interface ViewerHeader {
  el: HTMLElement;
  setSource(source: ViewerSource): void;
  setChecking(busy: boolean): void;
  /** Says how an action ended, to the eye and to a screen reader. */
  say(text: string): void;
}

const isWebOrigin = (origin: string | undefined): origin is string => origin !== undefined && /^https?:\/\//i.test(origin);

function createFacts(source: ViewerSource, h: HeaderHandlers): HTMLElement {
  const facts = renderElement("div", { class: "sv-facts" }, renderElement("span", { class: "sv-kind", text: SOURCE_KIND_LABEL[source.kind] }));
  if (source.commit) {
    const copy = renderElement("button", { type: "button", class: "ls-icon-btn sv-copy-commit", "aria-label": "Copy the full commit", title: "Copy the full commit", html: renderIcon("copy") });
    copy.addEventListener("click", h.onCopyCommit);
    facts.append(renderElement("span", { class: "sv-pinned", title: source.commit, text: `Pinned at ${shortCommit(source.commit)}` }), copy);
  }
  if (source.tag) facts.append(renderElement("span", { class: "sv-tag", text: source.tag }));
  if (source.capturedAt) facts.append(renderElement("span", { text: `Captured ${formatDay(source.capturedAt)}` }));
  const { origin } = source;
  if (isWebOrigin(origin)) {
    const link = renderElement("button", { type: "button", class: "sv-link sv-origin", text: origin.replace(/^https?:\/\//i, ""), title: origin });
    link.addEventListener("click", () => h.onOpenOrigin(origin));
    facts.append(link);
  }
  return facts;
}

function createVersions(source: ViewerSource, h: HeaderHandlers): HTMLElement | null {
  if (source.otherVersions.length === 0) return null;
  const links = source.otherVersions.map((version) => {
    const link = renderElement("button", { type: "button", class: "sv-link", text: formatVersion(version), title: `Open the version pinned at ${shortCommit(version.commit)}` });
    link.addEventListener("click", () => h.onOpenVersion(version.id));
    return link;
  });
  const bring = renderElement("button", { type: "button", class: "ls-btn ls-btn-ghost sv-bring-open", text: "Bring notes from…", "aria-haspopup": "menu" });
  bring.addEventListener("click", () => showMenu(bring, source.otherVersions.map((version) => ({ label: formatVersion(version), onSelect: () => h.onBring(version) }))));
  return renderElement("div", { class: "sv-versions" }, renderElement("span", { text: "Other versions:" }), ...links, bring);
}

/** A narrow head hides the origin and the other versions, and keeps them in this menu. */
function showOverflow(anchor: HTMLElement, source: ViewerSource, h: HeaderHandlers): void {
  const { origin } = source;
  showMenu(anchor, [
    ...source.otherVersions.map((version) => ({ label: `Open ${formatVersion(version)}`, onSelect: () => h.onOpenVersion(version.id) })),
    ...source.otherVersions.map((version) => ({ label: `Bring notes from ${formatVersion(version)}…`, onSelect: () => h.onBring(version) })),
    ...(isWebOrigin(origin) ? [{ label: "Open the origin", onSelect: () => h.onOpenOrigin(origin) }] : []),
  ]);
}

export function createViewerHeader(h: HeaderHandlers, paneButtons: { left: HTMLElement; right: HTMLElement }): ViewerHeader {
  const main = renderElement("div", { class: "sv-head-main" });
  const status = renderElement("div", { class: "sv-head-status", role: "status" });
  const check = renderElement("button", { type: "button", class: "ls-btn sv-check", "aria-label": "Check for updates", title: "Check for updates", html: `${renderIcon("sync")}<span class="sv-check-label">Check for updates</span>`, hidden: true });
  check.addEventListener("click", h.onCheckUpdates);
  let shown: ViewerSource | undefined;
  const more = renderElement("button", { type: "button", class: "ls-icon-btn sv-head-more", "aria-label": "Other versions and the origin", title: "Other versions and the origin", "aria-haspopup": "menu", html: renderIcon("more"), hidden: true });
  more.addEventListener("click", () => { if (shown) showOverflow(more, shown, h); });
  return {
    el: renderElement("header", { class: "sv-head" }, paneButtons.left, main, renderElement("div", { class: "sv-head-side" }, check, more, status), paneButtons.right),
    setSource(source) {
      main.replaceChildren(renderElement("h1", { text: source.title }), createFacts(source, h), createVersions(source, h) ?? "");
      check.hidden = !source.updatable;
      shown = source;
      more.hidden = source.otherVersions.length === 0 && !isWebOrigin(source.origin);
    },
    setChecking(busy) { check.disabled = busy; },
    say(text) { status.textContent = text; },
  };
}
