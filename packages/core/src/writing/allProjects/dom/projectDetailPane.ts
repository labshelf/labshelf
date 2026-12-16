// Mounts the All projects detail pane: head, tabs and folds for the selected project, with the pane's actions (copy, go to, add from library), and keeps the last detail of each project.
import { renderLoading, renderMuted, renderTabBarHtml, renderIconButton } from "../../../libraryUi/dom/index.js";
import { createListeners } from "../../../events/index.js";
import { askInputBox, pickQuickEntry, showMenu, showToast } from "../../../ui/dom/index.js";
import { formatError } from "../../../errors/index.js";
import { createCitationSnippet } from "../../citations/index.js";
import { escapeHtml, renderIcon } from "../../../ui/index.js";
import { formatDeadlineText, type LibraryPaperChoice, type ProjectPaneContent, type ProjectRow } from "../projectModel.js";
import type { AllProjectsToHost, HostToAllProjects } from "../protocol.js";
import { createProjectMenuEntries, type Post, type ProjectMenuContext } from "./projectActions.js";
import {
  renderBibliographyListHtml, renderBibliographyTabHtml, renderOverviewTabHtml, deriveProjectPaneTabs, formatProjectBuildStateText, formatMetaLine,
} from "./projectDetailTabs.js";

export interface ProjectHeadOptions {
  /** The host's label for the primary button, such as "Open in VS Code". */
  openLabel: string;
  now: number;
}

function targetMark(row: ProjectRow, now: number): string {
  const left = formatDeadlineText(row.target, now);
  const text = [row.target?.venue, left?.text].filter(Boolean).join(" · ");
  if (!text) return "";
  const tone = left && left.tone !== "normal" ? ` tone-${left.tone}` : "";
  return `<span class="status-target${tone}">${renderIcon("target")}<span>${escapeHtml(text)}</span></span>`;
}

/** A build that is fine (or fine from before this session) says nothing; the other states show. */
function buildChip(build: ProjectRow["build"]): string {
  const state = build?.state ?? "never";
  if (state === "ok" || state === "earlier") return "";
  return `<span class="status-build"><span class="ls-build-dot b-${state}"></span>${escapeHtml(formatProjectBuildStateText(build))}</span>`;
}

/** The status comes from the row until the detail, which knows the warning count, arrives. */
export function renderProjectPaneHeadHtml(row: ProjectRow, detail: ProjectPaneContent | undefined, o: ProjectHeadOptions): string {
  const build = detail?.build ?? row.build;
  const builds = row.format !== "qmd";
  const status = (builds ? buildChip(build) : "") + targetMark(row, o.now);
  const location = detail ? ` title="${escapeHtml(detail.location)}"` : "";
  return `<div class="detail-head">` +
    `<div class="head-more">${renderIconButton("more", "more", "More actions")}</div>` +
    `<div class="detail-title">${escapeHtml(row.title)}</div>` +
    `<div class="detail-meta"${location}>${escapeHtml(formatMetaLine(row, detail, o.now))}</div>` +
    `<div class="detail-toolbar">` +
      `<button class="ls-btn ls-button-soft open-btn" type="button" data-action="open">${escapeHtml(o.openLabel)}</button>` +
      (builds ? `<button class="ls-btn ls-btn-ghost" type="button" data-action="preview">Preview</button>` : "") +
    `</div>` +
    (status ? `<div class="detail-status-row">${status}</div>` : "") +
    `</div>`;
}

interface ProjectDetailActionDeps {
  post: Post;
  /** Asks the host for the library papers the project's bibliography does not hold yet. */
  libraryPapers: (id: string) => Promise<LibraryPaperChoice[]>;
  /** Read at click time so the menu sees the latest rows and host commands. */
  menu: () => ProjectMenuContext;
}

function validateDeadline(value: string): string | null {
  if (value === "") return null;
  // The round trip rejects impossible dates such as 2027-02-31, which Date.parse would roll over.
  const at = Date.parse(`${value}T00:00:00Z`);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
  return valid ? null : "Write the deadline as YYYY-MM-DD";
}

async function editTarget(row: ProjectRow, post: Post): Promise<void> {
  const venue = await askInputBox({ title: "Target venue", prompt: "Where is this project headed? Leave empty to clear it.", value: row.target?.venue ?? "" });
  if (venue === undefined) return;
  const deadline = await askInputBox({ title: "Deadline", prompt: "YYYY-MM-DD. Leave empty for no deadline.", value: row.target?.deadline ?? "", validate: validateDeadline });
  if (deadline === undefined) return;
  post({ type: "setTarget", id: row.id, ...(venue ? { venue } : {}), ...(deadline ? { deadline } : {}) });
}

async function copyToClipboard(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast(done, "info");
  } catch (error) {
    showToast(`Could not copy: ${formatError(error)}`, "error");
  }
}

function copyEntry(action: "copyCite" | "copyBibtex", key: string, row: ProjectRow, detail: ProjectPaneContent | undefined): void {
  if (action === "copyCite") {
    const cite = row.format === "qmd" ? `[@${key}]` : createCitationSnippet(row.format ?? "latex", key);
    void copyToClipboard(cite, `Copied ${cite}`);
    return;
  }
  const bibtex = detail?.bibEntries.find((entry) => entry.key === key)?.bibtex;
  if (bibtex !== undefined) void copyToClipboard(bibtex, `Copied BibTeX for ${key}`);
}

async function addFromLibrary(row: ProjectRow, deps: ProjectDetailActionDeps): Promise<void> {
  let papers: LibraryPaperChoice[];
  try {
    papers = await deps.libraryPapers(row.id);
  } catch (error) {
    showToast(`Could not list the library papers: ${formatError(error)}`, "error");
    return;
  }
  if (papers.length === 0) { showToast("Every library paper is already in this project's bibliography.", "info"); return; }
  const key = await pickQuickEntry(papers.map((paper) => ({
    label: paper.title, description: [paper.authors, paper.year, paper.key].filter(Boolean).join(" · "), value: paper.key,
  })), { title: "Add from library", placeholder: `Add a paper to the bibliography of ${row.title}` });
  if (key !== undefined) deps.post({ type: "addPaper", id: row.id, key });
}

/** `openAt` carries the file and zero-based line in its data attributes. */
function openAt(el: HTMLElement, row: ProjectRow, post: Post): void {
  const file = el.dataset["file"];
  const line = Number(el.dataset["line"]);
  if (file) post(Number.isInteger(line) && line >= 0 ? { type: "openFile", id: row.id, path: file, line } : { type: "openFile", id: row.id, path: file });
}

function runProjectDetailAction(action: string, anchor: HTMLElement, row: ProjectRow, detail: ProjectPaneContent | undefined, deps: ProjectDetailActionDeps): void {
  if (action === "open" || action === "preview" || action === "build" || action === "openLog") deps.post({ type: action, id: row.id });
  else if (action === "more") showMenu(anchor, createProjectMenuEntries(row, deps.menu()));
  else if (action === "editTarget") void editTarget(row, deps.post);
  else if (action === "openAt") openAt(anchor, row, deps.post);
  else if (action === "copyCite" || action === "copyBibtex") copyEntry(action, anchor.dataset["key"] ?? "", row, detail);
  else if (action === "addPaper") void addFromLibrary(row, deps);
}

interface ProjectPaneView {
  row: ProjectRow | undefined;
  detail: ProjectPaneContent | undefined;
  error: string | undefined;
  /** The host's label for the primary button, such as "Open in VS Code". */
  openLabel: string;
}

export interface ProjectDetailPane {
  update(view: ProjectPaneView): void;
}

interface PaneState {
  view: ProjectPaneView;
  tab: string;
  /** Only the folds the user toggled; sections not listed keep their default. */
  collapsed: Record<string, boolean>;
  /** The Bibliography tab's filter. */
  query: string;
}

function bodyHtml(s: PaneState, row: ProjectRow, now: number): string {
  const { detail, error } = s.view;
  if (error) return renderMuted(error);
  if (!detail) return renderLoading();
  if (s.tab === "bibliography") return renderBibliographyTabHtml(detail, s.query);
  return renderOverviewTabHtml(row, detail, s.collapsed, now);
}

function paneHtml(s: PaneState): string {
  const { row, detail, openLabel } = s.view;
  if (!row) return renderMuted("Select a project to see its details.");
  const now = Date.now();
  return renderProjectPaneHeadHtml(row, detail, { openLabel, now }) + renderTabBarHtml(deriveProjectPaneTabs(detail), s.tab) +
    `<div class="tab-body">${bodyHtml(s, row, now)}</div>`;
}

function toggleSection(slot: HTMLElement, s: PaneState, head: HTMLElement): void {
  const sec = head.dataset["sec"]!;
  const closed = head.getAttribute("aria-expanded") === "true";
  s.collapsed = { ...s.collapsed, [sec]: closed };
  head.classList.toggle("collapsed", closed);
  head.setAttribute("aria-expanded", String(!closed));
  slot.querySelector(`[data-sec-body="${sec}"]`)?.classList.toggle("hidden", closed);
}

export function mountProjectPane(slot: HTMLElement, deps: ProjectDetailActionDeps): ProjectDetailPane {
  const s: PaneState = { view: { row: undefined, detail: undefined, error: undefined, openLabel: "Open" }, tab: "overview", collapsed: {}, query: "" };
  const render = (): void => {
    // A re-render keeps the filter's focus and caret, so a detail arriving while the user types does not interrupt them.
    const typing = document.activeElement instanceof HTMLInputElement && slot.contains(document.activeElement) ? document.activeElement.selectionStart : null;
    slot.innerHTML = paneHtml(s);
    const search = typing === null ? null : slot.querySelector<HTMLInputElement>(".bib-search");
    if (search) { search.focus(); search.setSelectionRange(typing, typing); }
  };

  // Typing re-renders the rows alone, so the input keeps its focus and caret.
  slot.addEventListener("input", (e) => {
    const input = e.target as HTMLElement;
    if (!(input instanceof HTMLInputElement) || !input.classList.contains("bib-search") || !s.view.detail) return;
    s.query = input.value;
    const results = slot.querySelector<HTMLElement>(".bib-results");
    if (results) results.innerHTML = renderBibliographyListHtml(s.view.detail.bibEntries, s.query);
  });

  slot.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const button = target.closest<HTMLElement>("[data-action]");
    const row = s.view.row;
    if (button && row && !(button as HTMLButtonElement).disabled) {
      const action = button.dataset["action"]!;
      if (action !== "tab") { runProjectDetailAction(action, button, row, s.view.detail, deps); return; }
      s.tab = button.dataset["tab"]!;
      render();
      // Deep in a long tab, switching lands at the top of the new one, under the sticky tab bar.
      const bar = slot.querySelector<HTMLElement>(".detail-tabs");
      if (bar) slot.scrollTop = Math.min(slot.scrollTop, bar.offsetTop);
      return;
    }
    const head = target.closest<HTMLElement>(".sec-head");
    if (head) { toggleSection(slot, s, head); return; }
    const bibRow = target.closest<HTMLElement>(".bib-row[data-file]");
    if (bibRow && row) openAt(bibRow, row, deps.post);
  });
  slot.addEventListener("keydown", (e) => {
    const head = (e.target as HTMLElement).closest<HTMLElement>(".sec-head");
    if (!head || (e.key !== "Enter" && e.key !== " ")) return;
    toggleSection(slot, s, head);
    e.preventDefault();
  });

  render();
  return {
    update(view) {
      if (view.row?.id !== s.view.row?.id) s.query = "";
      s.view = view;
      render();
    },
  };
}

export interface PaneRequests {
  request(id: string): void;
  receive(message: Extract<HostToAllProjects, { type: "detail" }>): void;
  /** Asks the host for the papers the Bibliography tab can add; rejects with the host's reason. */
  libraryPapers(id: string): Promise<LibraryPaperChoice[]>;
  receivePapers(message: Extract<HostToAllProjects, { type: "libraryPapers" }>): void;
  /** The last detail received, kept while a newer one is on its way. */
  get(id: string): ProjectPaneContent | undefined;
  /** Why the last request for the project failed; cleared by the next detail. */
  error(id: string): string | undefined;
  /** The listener gets the id whose detail or error changed; returns the way to stop listening. */
  onChange(listener: (id: string) => void): () => void;
}

export function createPaneRequests(post: (message: AllProjectsToHost) => void): PaneRequests {
  const details = new Map<string, ProjectPaneContent>();
  const errors = new Map<string, string>();
  const listeners = createListeners<string>();
  // One pending ask per project; a newer ask for the same project replaces the older one, which stays unsettled.
  const asks = new Map<string, { resolve: (papers: LibraryPaperChoice[]) => void; reject: (error: Error) => void }>();
  return {
    libraryPapers: (id) => new Promise((resolve, reject) => { asks.set(id, { resolve, reject }); post({ type: "libraryPapers", id }); }),
    receivePapers(message) {
      const ask = asks.get(message.id);
      if (!ask) return;
      asks.delete(message.id);
      if ("error" in message) ask.reject(new Error(message.error));
      else ask.resolve(message.papers);
    },
    request: (id) => post({ type: "detail", id }),
    receive(message) {
      if ("error" in message) errors.set(message.id, message.error);
      else { details.set(message.id, message.detail); errors.delete(message.id); }
      listeners.emit(message.id);
    },
    get: (id) => details.get(id),
    error: (id) => errors.get(id),
    onChange: (listener) => listeners.add(listener),
  };
}
