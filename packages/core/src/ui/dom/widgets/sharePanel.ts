// Draws the share dialog every shared thing uses (a project, a folder of papers, a Space): a head with the title and a close button,
// an optional invite by email, the access card (who can open the link, with Turn on or Copy link and the link itself), a footnote and a footer.
import { renderIcon, type IconName } from "../../icons/index.js";
import { mountCombobox, type Combobox, type ComboboxSuggestion } from "../combobox.js";
import { renderElement } from "../dom.js";
import { mountOverlay } from "./dialog.js";

export interface SharePanelNotice {
  tone: "info" | "ok" | "warning" | "error";
  text: string;
  /** A button beside the text; the panel closes before it runs. */
  action?: { label: string; run(): void };
}

/** What turning the link on gave: the link, or a notice that says why there is none. */
export type ShareLinkOutcome = { link: string } | { notice: SharePanelNotice };

/** A line of the access card: who can open the link, then what they can do. */
interface ShareAccessText { title: string; detail: string }

export interface SharePanelOptions {
  /** The dialog's heading, such as `Share "Thesis"`. */
  title: string;
  /** Invitations by email; absent where the thing cannot be sent that way. Sending turns the link on first when it is off. */
  email?: {
    /** People to suggest as the address is typed; a failing read suggests nobody. */
    suggestions(): Promise<ComboboxSuggestion[]>;
    /** Sends one invitation and says how it went; a rejection shows as an error under the field. */
    send(email: string): Promise<SharePanelNotice>;
  };
  link: {
    /** The link when it is on already. */
    current?: string;
    /** Turn the link on as the panel opens, as for a share whose link has to be read from the host. */
    startOn?: boolean;
    /** The section's name, such as "General access". */
    heading: string;
    off: ShareAccessText;
    on: ShareAccessText;
    turnOnLabel: string;
    /** Shown while turning on, until a progress text replaces it. */
    busyText: string;
    /** A choice shown while the link is off, such as including annotations, passed to `turnOn`. */
    option?: { label: string; checked: boolean };
    /** Aborting `signal` means the person cancelled or closed the dialog; the outcome is then ignored. */
    turnOn(signal: AbortSignal, option: boolean, progress: (text: string) => void): Promise<ShareLinkOutcome>;
    /** False when the clipboard refused the text; the link is then selected to copy by hand. */
    copy(link: string): Promise<boolean>;
  };
  /** The small print under the access card, such as how the edits travel, with a page that explains more. */
  footnote?: { text: string; learnMore?: { label: string; url: string } };
  /** Opens the footnote's page where a plain link cannot (a webview); without it the link opens in a new tab. */
  openLink?(url: string): void;
  /** Shown first, such as the share's connection problem. */
  notice?: SharePanelNotice;
  /** The footer's left button, such as Stop sharing on this device; the panel closes before it runs. `whenOn` hides it while the link is off. */
  footerAction?: { label: string; danger?: boolean; whenOn?: boolean; run(): void };
}

const COPIED_MS = 1800;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

const describeError = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const glyph = (name: IconName, className = "ls-share-glyph"): HTMLElement => renderElement("span", { class: className, "aria-hidden": "true", html: renderIcon(name) });

function renderNotice(notice: SharePanelNotice | undefined, close: () => void): HTMLElement | null {
  if (!notice) return null;
  const box = renderElement("div", { class: `ls-share-notice ${notice.tone}`, role: notice.tone === "error" ? "alert" : "status" },
    renderElement("span", { text: notice.text }));
  if (notice.action) {
    const { label, run } = notice.action;
    const button = renderElement("button", { class: "ls-btn", type: "button", text: label });
    button.addEventListener("click", () => { close(); run(); });
    box.append(button);
  }
  return box;
}

type LinkState = { kind: "off" } | { kind: "busy"; text: string; controller: AbortController } | { kind: "on"; link: string };

/** One open share dialog: its options, the link's state and the parts that are redrawn. */
interface Panel {
  options: SharePanelOptions;
  id: string;
  state: LinkState;
  closed: boolean;
  includeOption: boolean;
  copiedTimer: ReturnType<typeof setTimeout> | undefined;
  noticeSlot: HTMLElement;
  linkSection: HTMLElement;
  foot: HTMLElement;
  close(): void;
}

let panelCount = 0;

function showNotice(p: Panel, notice: SharePanelNotice | undefined): void {
  const box = renderNotice(notice, p.close);
  p.noticeSlot.replaceChildren(...(box ? [box] : []));
}

const iconLabel = (name: "copy" | "check" | "link", label: string): HTMLElement[] =>
  [renderElement("span", { html: renderIcon(name) }), renderElement("span", { text: label })];

/** The card's row: a round icon, who can open the link and what they can do (or a status), and the action at the right. */
function renderAccessRow(on: boolean, title: string, detail: HTMLElement, action: HTMLElement): HTMLElement {
  return renderElement("div", { class: "ls-share-access" },
    glyph(on ? "globe" : "lock", `ls-share-access-icon${on ? " on" : ""}`),
    renderElement("div", { class: "ls-share-access-text" }, renderElement("div", { class: "ls-share-access-title", text: title }), detail),
    action);
}

const detailOf = (text: string): HTMLElement => renderElement("div", { class: "ls-share-access-detail", text });

function renderLinkOn(p: Panel, link: string): HTMLElement {
  const field = renderElement("input", { class: "ls-input ls-share-link", type: "text", readonly: true, value: link, "aria-label": "Link", spellcheck: "false" });
  field.addEventListener("focus", () => field.select());
  const copy = renderElement("button", { class: "ls-btn ls-btn-primary ls-share-copy", type: "button" }, ...iconLabel("copy", "Copy link"));
  copy.addEventListener("click", () => void copyLink(p, copy, field, link));
  const { on } = p.options.link;
  return renderElement("div", { class: "ls-share-card" }, renderAccessRow(true, on.title, detailOf(on.detail), copy), field);
}

function renderLinkBusy(p: Panel, state: Extract<LinkState, { kind: "busy" }>): HTMLElement {
  const cancel = renderElement("button", { class: "ls-btn", type: "button", text: "Cancel" });
  cancel.addEventListener("click", () => state.controller.abort());
  const status = renderElement("div", { class: "ls-share-access-detail ls-share-status", "aria-live": "polite" },
    renderElement("span", { class: "ls-share-spinner", "aria-hidden": "true" }), renderElement("span", { class: "ls-share-status-text", text: state.text }));
  return renderElement("div", { class: "ls-share-card" }, renderAccessRow(false, p.options.link.off.title, status, cancel));
}

function renderLinkOff(p: Panel): HTMLElement {
  const { link } = p.options;
  const turnOn = renderElement("button", { class: "ls-btn ls-btn-primary", type: "button" }, ...iconLabel("link", link.turnOnLabel));
  turnOn.addEventListener("click", () => void turnLinkOn(p));
  const card = renderElement("div", { class: "ls-share-card" }, renderAccessRow(false, link.off.title, detailOf(link.off.detail), turnOn));
  if (link.option) {
    const check = renderElement("input", { type: "checkbox", checked: p.includeOption });
    check.addEventListener("change", () => { p.includeOption = check.checked; });
    card.append(renderElement("label", { class: "ls-share-option" }, check, renderElement("span", { text: link.option.label })));
  }
  return card;
}

function renderFootnote(p: Panel): HTMLElement | null {
  const note = p.options.footnote;
  if (!note) return null;
  const text = renderElement("span", { text: `${note.text} ` });
  const more = note.learnMore;
  if (more) {
    const anchor = renderElement("a", { href: more.url, target: "_blank", rel: "noopener noreferrer", class: "ls-share-more" }, more.label, glyph("external"));
    const open = p.options.openLink;
    if (open) anchor.addEventListener("click", (event) => { event.preventDefault(); open(more.url); });
    text.append(anchor);
  }
  return renderElement("p", { class: "ls-share-footnote" }, glyph("lock"), text);
}

function renderLink(p: Panel): void {
  const heading = renderElement("h3", { class: "ls-share-heading", id: `${p.id}-link`, text: p.options.link.heading });
  const { state } = p;
  const card = state.kind === "on" ? renderLinkOn(p, state.link) : state.kind === "busy" ? renderLinkBusy(p, state) : renderLinkOff(p);
  p.linkSection.replaceChildren(...[heading, card, renderFootnote(p)].filter((n): n is HTMLElement => n !== null));
  renderFoot(p);
}

function renderFoot(p: Panel): void {
  const parts: HTMLElement[] = [];
  const action = p.options.footerAction;
  if (action && (!action.whenOn || p.state.kind === "on")) {
    const button = renderElement("button", { class: `ls-btn ls-btn-ghost${action.danger ? " ls-btn-danger" : ""}`, type: "button", text: action.label });
    button.addEventListener("click", () => { p.close(); action.run(); });
    parts.push(button);
  }
  const done = renderElement("button", { class: "ls-btn ls-share-done", type: "button", text: "Done" });
  done.addEventListener("click", p.close);
  p.foot.replaceChildren(...parts, done);
}

async function copyLink(p: Panel, button: HTMLButtonElement, field: HTMLInputElement, link: string): Promise<void> {
  const copied = await p.options.link.copy(link).catch(() => false);
  if (p.closed) return;
  if (!copied) {
    field.focus();
    field.select();
    showNotice(p, { tone: "error", text: "The clipboard refused the copy; the link is selected, so copy it by hand." });
    return;
  }
  button.replaceChildren(...iconLabel("check", "Copied"));
  button.classList.add("copied");
  if (p.copiedTimer !== undefined) clearTimeout(p.copiedTimer);
  p.copiedTimer = setTimeout(() => {
    p.copiedTimer = undefined;
    button.replaceChildren(...iconLabel("copy", "Copy link"));
    button.classList.remove("copied");
  }, COPIED_MS);
}

/** Turns the link on; true once it is on. A cancel or a closed dialog leaves it off and drops the outcome. */
async function turnLinkOn(p: Panel): Promise<boolean> {
  if (p.state.kind === "on") return true;
  if (p.state.kind === "busy") return false;
  const controller = new AbortController();
  const busy: Extract<LinkState, { kind: "busy" }> = { kind: "busy", text: p.options.link.busyText, controller };
  p.state = busy;
  showNotice(p, undefined);
  renderLink(p);
  const progress = (text: string): void => {
    if (p.state !== busy) return;
    busy.text = text;
    const status = p.linkSection.querySelector(".ls-share-status-text");
    if (status) status.textContent = text;
  };
  const outcome = await p.options.link.turnOn(controller.signal, p.includeOption, progress)
    .catch((error: unknown): ShareLinkOutcome => ({ notice: { tone: "error", text: describeError(error) } }));
  if (p.closed) return false;
  p.state = !controller.signal.aborted && "link" in outcome ? { kind: "on", link: outcome.link } : { kind: "off" };
  renderLink(p);
  if (!controller.signal.aborted && "notice" in outcome) showNotice(p, outcome.notice);
  return p.state.kind === "on";
}

interface EmailField { section: HTMLFormElement; combobox: Combobox }

function sayEmail(status: HTMLElement, input: HTMLInputElement, next: SharePanelNotice | undefined): void {
  status.className = `ls-share-status-line${next ? ` ${next.tone}` : ""}`;
  status.textContent = next?.text ?? "";
  input.setAttribute("aria-invalid", String(next?.tone === "error"));
}

/** Sends the typed invitation, turning the link on first; the outcome shows under the field. */
async function submitEmail(p: Panel, spec: NonNullable<SharePanelOptions["email"]>, field: { combobox: Combobox; status: HTMLElement; submit: HTMLButtonElement }): Promise<void> {
  const { input } = field.combobox;
  const say = (next: SharePanelNotice | undefined): void => sayEmail(field.status, input, next);
  const address = input.value.trim();
  if (address === "" || !EMAIL.test(address)) {
    say({ tone: "error", text: address === "" ? "Enter an email address." : `"${address}" is not an email address.` });
    input.focus();
    return;
  }
  field.submit.disabled = true;
  try {
    if (!await turnLinkOn(p)) return;
    say({ tone: "info", text: `Sending the invitation to ${address}…` });
    const result = await spec.send(address).catch((error: unknown): SharePanelNotice => ({ tone: "error", text: `Could not send the invitation: ${describeError(error)}` }));
    if (p.closed) return;
    say(result);
    if (result.tone === "ok") input.value = "";
  } finally {
    field.submit.disabled = false;
  }
}

function mountEmail(p: Panel, spec: NonNullable<SharePanelOptions["email"]>): EmailField {
  const combobox = mountCombobox({ label: "Email address", type: "email", name: "email", placeholder: "Add an email", suggestions: [] });
  void spec.suggestions().then((s) => { if (!p.closed) combobox.setSuggestions(s); }, () => undefined);
  const submit = renderElement("button", { class: "ls-btn ls-btn-primary", type: "submit", text: "Invite" });
  const status = renderElement("p", { class: "ls-share-status-line", "aria-live": "polite" });
  const section = renderElement("form", { class: "ls-share-section", "aria-labelledby": `${p.id}-email`, novalidate: true },
    renderElement("h3", { class: "ls-share-heading", id: `${p.id}-email`, text: "Invite people" }),
    renderElement("div", { class: "ls-share-row" }, renderElement("div", { class: "ls-share-email" }, glyph("mail"), combobox.root), submit),
    status);
  combobox.input.addEventListener("input", () => { if (status.textContent) sayEmail(status, combobox.input, undefined); });
  section.addEventListener("submit", (event) => {
    event.preventDefault();
    void submitEmail(p, spec, { combobox, status, submit });
  });
  return { section, combobox };
}

/** Opens the share dialog; resolves once it is closed, whichever way. */
export function openSharePanel(options: SharePanelOptions): Promise<void> {
  return new Promise((resolve) => {
    const id = `ls-share-${++panelCount}`;
    const closeButton = renderElement("button", { class: "ls-icon-btn ls-share-x", type: "button", title: "Close", "aria-label": "Close", html: renderIcon("x") });
    const p: Panel = {
      options, id, closed: false, copiedTimer: undefined, includeOption: options.link.option?.checked ?? false,
      state: options.link.current === undefined ? { kind: "off" } : { kind: "on", link: options.link.current },
      noticeSlot: renderElement("div", { class: "ls-share-notice-slot" }),
      linkSection: renderElement("section", { class: "ls-share-section", "aria-labelledby": `${id}-link` }),
      foot: renderElement("div", { class: "ls-share-foot" }),
      close: () => undefined,
    };
    const email = options.email ? mountEmail(p, options.email) : undefined;
    const box = renderElement("div", { class: "ls-dialog ls-share-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": `${id}-title` },
      renderElement("div", { class: "ls-share-head" }, glyph("users", "ls-share-badge"), renderElement("h2", { class: "ls-share-title", id: `${id}-title`, text: options.title }), closeButton),
      renderElement("div", { class: "ls-share-body" }, p.noticeSlot, email?.section, p.linkSection),
      p.foot);
    const finish = (): void => {
      if (p.closed) return;
      p.closed = true;
      if (p.state.kind === "busy") p.state.controller.abort();
      if (p.copiedTimer !== undefined) clearTimeout(p.copiedTimer);
      email?.combobox.dispose();
      resolve();
    };
    // Escape first closes the email suggestions, which blur closes.
    const overlay = mountOverlay(box, finish, {
      onEscape: () => {
        if (email?.combobox.input.getAttribute("aria-expanded") !== "true") return false;
        email.combobox.input.blur();
        email.combobox.input.focus();
        return true;
      },
    });
    p.close = () => { overlay.close(); finish(); };
    closeButton.addEventListener("click", p.close);
    showNotice(p, options.notice);
    renderLink(p);
    (email?.combobox.input ?? closeButton).focus();
    if (options.link.startOn && p.state.kind === "off") void turnLinkOn(p);
  });
}
