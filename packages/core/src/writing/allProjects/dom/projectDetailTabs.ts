// Builds the detail pane's tabs and their sentences: the tab list, the Overview (Needs attention, Submission, Outline) and Bibliography bodies, and the meta, venue, limit and build texts.
import { formatCompactTime } from "../../../time/index.js";
import { renderIconButton, renderField, renderMuted, renderSection, type TabSpec } from "../../../libraryUi/dom/index.js";
import { escapeHtml, formatCount, renderIcon } from "../../../ui/index.js";
import type { ProjectSubmission } from "../../project/index.js";
import {
  countDaysUntil, formatDeadlineText,
  type CountedLimit, type ProjectBibEntry, type ProjectBibEntryStatus, type ProjectBuildState, type ProjectOutlineSection, type ProjectPaneContent,
  type ProjectRow, type ProjectSourceLine,
} from "../projectModel.js";

const FORMAT_NAME = { latex: "LaTeX", typst: "Typst", qmd: "Notebook" } as const;
const BUILD_STATUS: Record<ProjectBuildState, string> = {
  ok: "Built", warnings: "Built, with warnings", failed: "Build failed", building: "Building", earlier: "Built", never: "Never built",
};

const count = (n: number): string => n.toLocaleString("en-US");

/** "LaTeX · main.tex · pdflatex · 8 pages · 5,120 words · modified 2 h ago", with only the parts the row and the detail know. */
export function formatMetaLine(row: ProjectRow, detail: Pick<ProjectPaneContent, "engine" | "pages" | "limits"> | undefined, now: number): string {
  const modified = row.modified === undefined ? undefined : formatCompactTime(row.modified, now);
  const words = detail?.limits.words?.counted;
  return [
    row.format && FORMAT_NAME[row.format],
    row.main,
    detail?.engine,
    detail?.pages !== undefined && formatCount(detail.pages, "page"),
    words !== undefined && `${count(words)} ${words === 1 ? "word" : "words"}`,
    modified && (modified === "now" ? "modified just now" : `modified ${modified} ago`),
  ].filter(Boolean).join(" · ");
}

/** "ICLR 2027 · due in 41 days"; the venue or the deadline alone when the other is unset. */
export function formatProjectVenueLine(target: ProjectSubmission | undefined, now: number): string | undefined {
  const days = countDaysUntil(target, now);
  const due = days === undefined ? undefined : days < 0 ? "deadline passed" : days === 0 ? "due today" : `due in ${formatCount(days, "day")}`;
  const line = [target?.venue, due].filter(Boolean).join(" · ");
  return line || undefined;
}

function withLimit(c: CountedLimit | undefined, noun: string): { counted: number; limit: number; noun: string } | undefined {
  return c?.limit === undefined ? undefined : { counted: c.counted, limit: c.limit, noun };
}

/** "1 page left · counted up to the references"; a page limit wins over a word limit, and no limit gives no sentence. */
export function describeLimits(limits: ProjectPaneContent["limits"]): string | undefined {
  const counted = withLimit(limits.pages, "page") ?? withLimit(limits.words, "word");
  if (!counted) return undefined;
  const left = counted.limit - counted.counted;
  const head = left > 0 ? `${formatCount(left, counted.noun)} left` : left === 0 ? "At the limit" : `${formatCount(-left, counted.noun)} over`;
  return `${head} · counted ${limits.countUpTo === "references" ? "up to the references" : "to the end"}`;
}

/** "2 warnings" when the count is known, else the state's name; no mark reads as never built. */
export function formatProjectBuildStateText(build: { state: ProjectBuildState; warnings?: number } | undefined): string {
  if (!build) return BUILD_STATUS.never;
  if (build.state === "warnings" && build.warnings !== undefined) return formatCount(build.warnings, "warning");
  return BUILD_STATUS[build.state];
}

/** The Bibliography badge counts the cited keys, found or not. */
export function deriveProjectPaneTabs(detail: ProjectPaneContent | undefined): TabSpec[] {
  const cited = detail?.bibEntries.filter((entry) => entry.status !== "unused").length;
  return [{ id: "overview", label: "Overview" }, cited ? { id: "bibliography", label: "Bibliography", badge: String(cited) } : { id: "bibliography", label: "Bibliography" }];
}

type Folds = Record<string, boolean>;

const grid = (...rows: string[]): string => `<div class="kv-grid">${rows.join("")}</div>`;
const button = (action: string, label: string, attrs = ""): string => `<button class="ls-btn ls-btn-ghost" type="button" data-action="${action}"${attrs}>${label}</button>`;
/** Data attributes of an `openAt` action: the project file and its zero-based line. */
const at = ({ file, line }: ProjectSourceLine): string => ` data-file="${escapeHtml(file)}" data-line="${line}"`;

function countedValue(c: CountedLimit | undefined, fallback?: number): string | undefined {
  if (!c) return fallback === undefined ? undefined : count(fallback);
  return c.limit === undefined ? count(c.counted) : `${count(c.counted)} / ${count(c.limit)}`;
}

/** Fills in proportion to the limit and is flagged at and past it; an unset or zero limit draws no bar. */
function limitBar(c: CountedLimit | undefined): string {
  if (!c?.limit) return "";
  const mod = c.counted > c.limit ? " past-limit" : c.counted === c.limit ? " at-limit" : "";
  const pct = Math.min(100, Math.round((c.counted / c.limit) * 100));
  return `<div class="ls-limit-bar${mod}" role="progressbar" aria-valuemin="0" aria-valuemax="${c.limit}" aria-valuenow="${c.counted}">` +
    `<div class="ls-limit-fill" style="width:${pct}%"></div></div>`;
}

// --- Needs attention ---

const attentionItem = (tone: "error" | "warning", textHtml: string, actions = ""): string =>
  `<li class="attention-item tone-${tone}"><span class="attention-text">${textHtml}</span>${actions ? `<span class="attention-actions">${actions}</span>` : ""}</li>`;

/** A build problem's line is one-based, as the log reports it; the open action takes a zero-based line. */
function buildAttention(d: ProjectPaneContent): string {
  const { build } = d;
  if (build.state !== "failed" && build.state !== "warnings") return "";
  const head = build.state === "failed" ? "Build failed" : formatCount(build.warnings, "warning");
  const first = build.first;
  const where = first?.file
    ? ` ${button("openAt", escapeHtml(first.line === undefined ? first.file : `${first.file}:${first.line}`), at({ file: first.file, line: Math.max(0, (first.line ?? 1) - 1) }))}`
    : "";
  const message = first ? ` · ${escapeHtml(first.message)}` : "";
  return attentionItem(build.state === "failed" ? "error" : "warning", `${escapeHtml(head)}${message}${where}`, d.log ? button("openLog", "Open log") : "");
}

function limitAttention(c: CountedLimit | undefined, noun: string): string {
  if (c?.limit === undefined || c.counted <= c.limit) return "";
  return attentionItem("error", escapeHtml(`${formatCount(c.counted - c.limit, noun)} over the limit`));
}

function deadlineAttention(row: ProjectRow, now: number): string {
  const left = formatDeadlineText(row.target, now);
  if (!left || left.tone === "normal") return "";
  return attentionItem(left.tone === "passed" ? "error" : "warning", escapeHtml(formatProjectVenueLine(row.target, now) ?? ""), renderIconButton("editTarget", "edit", "Edit venue and deadline"));
}

function attentionSection(row: ProjectRow, d: ProjectPaneContent, folds: Folds, now: number): string {
  const missing = d.bibEntries.filter((entry) => entry.status === "missing").length;
  const items = [
    buildAttention(d),
    missing ? attentionItem("error", button("tab", escapeHtml(`${formatCount(missing, "cited key")} not found`), ` data-tab="bibliography"`)) : "",
    limitAttention(d.limits.pages, "page"),
    limitAttention(d.limits.words, "word"),
    deadlineAttention(row, now),
  ].filter(Boolean);
  if (items.length === 0) return "";
  return renderSection("attention", "Needs attention", `<ul class="attention-list">${items.join("")}</ul>`, folds, { count: items.length });
}

// --- Submission ---

function lastVersion(d: ProjectPaneContent, now: number): string {
  const [newest] = d.versions;
  if (!newest) return "";
  const created = Date.parse(newest.created);
  const age = Number.isNaN(created) ? newest.created : `${formatCompactTime(created, now)} ago`;
  return renderMuted(`Last version: ${newest.name} · ${age}`);
}

function submissionSection(row: ProjectRow, d: ProjectPaneContent, folds: Folds, now: number): string {
  const venue = formatProjectVenueLine(row.target, now);
  const unset = !venue && d.limits.pages?.limit === undefined && d.limits.words?.limit === undefined;
  if (unset) return renderSection("submission", "Submission", button("editTarget", "Set target") + lastVersion(d, now), folds);
  const pages = countedValue(d.limits.pages, d.pages);
  const words = countedValue(d.limits.words);
  const sentence = describeLimits(d.limits);
  const body = grid(
    renderField("Venue", `<span class="kv-line"><span>${venue ? escapeHtml(venue) : "Not set"}</span>${renderIconButton("editTarget", "edit", "Edit venue and deadline")}</span>`),
    pages ? renderField("Pages", pages) : "",
    words ? renderField("Words", words) : "",
  ) + limitBar(d.limits.pages) + (sentence ? renderMuted(sentence) : "") + lastVersion(d, now);
  return renderSection("submission", "Submission", body, folds);
}

// --- Outline ---

/** The top level and the two below it show; deeper headings are counted in their parent's words. */
const OUTLINE_DEPTH = 3;

function outlineRows(sections: readonly ProjectOutlineSection[], depth: number): string {
  if (depth >= OUTLINE_DEPTH) return "";
  return sections.map((s) =>
    `<button class="outline-row" type="button" data-action="openAt"${at(s)} style="--depth:${depth}" title="${escapeHtml(`${s.file}:${s.line + 1}`)}">` +
      `<span class="outline-title">${escapeHtml(s.title)}</span><span class="outline-words">${count(s.words)}</span></button>` +
    outlineRows(s.children, depth + 1)).join("");
}

function outlineSection(d: ProjectPaneContent, folds: Folds): string {
  const body = d.outline.length === 0 ? renderMuted("No sections yet.") : `<div class="outline-tree">${outlineRows(d.outline, 0)}</div>`;
  return renderSection("outline", "Outline", body, folds);
}

/** `collapsed` holds the user's own folds. */
export function renderOverviewTabHtml(row: ProjectRow, detail: ProjectPaneContent, collapsed: Record<string, boolean>, now: number): string {
  return attentionSection(row, detail, collapsed, now) + submissionSection(row, detail, collapsed, now) + outlineSection(detail, collapsed);
}

// --- Bibliography ---

const GROUPS: { status: ProjectBibEntryStatus; title: string }[] = [
  { status: "missing", title: "Missing" }, { status: "cited", title: "Cited" }, { status: "unused", title: "Unused" },
];

/** Every whitespace-separated term appears in the key, title, authors or year. */
export function filterBibEntries(entries: readonly ProjectBibEntry[], query: string): ProjectBibEntry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    const haystack = [entry.key, entry.title, entry.authors, entry.year].filter(Boolean).join("\n").toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

function bibActions(e: ProjectBibEntry): string {
  const key = ` data-key="${escapeHtml(e.key)}"`;
  return `<span class="bib-actions">` +
    renderIconButton("copyCite", "copy", "Copy cite", key) +
    (e.bibtex === undefined ? "" : renderIconButton("copyBibtex", "file-text", "Copy BibTeX", key)) +
    (e.firstUse ? renderIconButton("openAt", "arrow-right", "Go to citation", at(e.firstUse)) : "") +
    (e.bibFile !== undefined && e.bibLine !== undefined ? renderIconButton("openAt", "book-open", "Go to entry", at({ file: e.bibFile, line: e.bibLine })) : "") +
    `</span>`;
}

/** A row click goes where the first action that leads somewhere goes: the first citation, else the entry. */
function bibRow(e: ProjectBibEntry): string {
  const text = [e.title, e.authors, e.year].filter(Boolean).map(escapeHtml).join(" · ");
  const tag = e.source === "library" ? "library" : e.bibFile;
  const target = e.firstUse ?? (e.bibFile !== undefined && e.bibLine !== undefined ? { file: e.bibFile, line: e.bibLine } : undefined);
  return `<div class="ls-cite-row bib-row${e.status === "missing" ? " missing" : ""}" role="listitem"${target ? at(target) : ""} data-key="${escapeHtml(e.key)}">` +
    `<span class="cite-key">${escapeHtml(e.key)}</span>` + (text ? `<span class="cite-text">${text}</span>` : "") +
    (tag ? `<span class="cite-source">${escapeHtml(tag)}</span>` : "") +
    (e.uses > 0 ? `<span class="cite-uses">cited ${e.uses}×</span>` : "") + bibActions(e) + `</div>`;
}

/** The grouped rows for `query`; empty groups are left out. */
export function renderBibliographyListHtml(entries: readonly ProjectBibEntry[], query: string): string {
  if (entries.length === 0) return renderMuted("No citations or bibliography entries yet.");
  const shown = filterBibEntries(entries, query);
  if (shown.length === 0) return renderMuted("No entries match.");
  return GROUPS.map(({ status, title }) => {
    const rows = shown.filter((e) => e.status === status);
    if (rows.length === 0) return "";
    return `<div class="bib-group bib-${status}"><div class="bib-group-head"><span>${title}</span><span class="bib-group-count">${rows.length}</span></div>` +
      `<div class="ls-cite-list" role="list">${rows.map(bibRow).join("")}</div></div>`;
  }).join("");
}

export function renderBibliographyTabHtml(detail: ProjectPaneContent, query: string): string {
  return `<div class="bib-toolbar">` +
    `<input class="ls-input bib-search" type="search" placeholder="Filter by key, title, author or year" aria-label="Filter the bibliography" spellcheck="false" value="${escapeHtml(query)}">` +
    `<button class="ls-btn ls-btn-ghost" type="button" data-action="addPaper">${renderIcon("book-plus")}<span>Add from library</span></button>` +
    `</div><div class="bib-results">${renderBibliographyListHtml(detail.bibEntries, query)}</div>`;
}
