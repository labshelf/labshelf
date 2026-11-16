/**
 * Renders the detail tabs: the tab bar, the paper tab bar with its counts, and the body of each tab (Details, Annotations,
 * Notes, Related) with the annotation and paper-line pieces other views reuse. Notes only lists the paper's notes; they open in the notes editor.
 */
import { deriveRelatedGroups } from "../../listModel.js";
import { describeTextLayer } from "../../folderModel.js";
import type { DetailsTab } from "../../store/index.js";
import { countPaperUses, type NoteUse, type PaperNoteView, type SpaceUse } from "../../protocol/index.js";
import { type PaneState, type PaperView, renderIconButton, renderLoading, renderMuted, renderSection, copyBtn, renderField } from "./paneState.js";
import { formatRelativeTime, formatDateTime, formatShortDate } from "../../../time/index.js";
import { ANNOTATION_COLORS, type Annotation, type PaperRecord } from "../../../model/index.js";
import { compareAnnotations } from "../../../reader/index.js";
import { escapeHtml, renderIcon } from "../../../ui/index.js";
import { PDF_FILE, formatBytes, formatAuthors, STATUS_LABEL } from "../../../library/index.js";
import type { Backlink } from "../../../writing/index.js";

export interface TabSpec {
  id: string;
  label: string;
  /** A count shown after the label. */
  badge?: string;
}

export function renderTabBarHtml(tabs: readonly TabSpec[], active: string): string {
  return `<div class="detail-tabs" role="tablist">${tabs.map((t) => {
    const mark = t.badge ? `<span class="tab-badge">${t.badge}</span>` : "";
    return `<button class="detail-tab${active === t.id ? " active" : ""}" type="button" role="tab" aria-selected="${active === t.id}" data-action="tab" data-tab="${t.id}">${t.label}${mark}</button>`;
  }).join("")}</div>`;
}

export function renderPaperTabBarHtml(pane: PaneState, v: PaperView): string {
  const annotations = v.details?.annotations.length ?? v.stats?.annotations ?? 0;
  const related = deriveRelatedGroups(v.p, v.library, v.similar ?? []).total;
  const notes = (v.details?.notes ?? []).filter((n) => n.body.trim()).length;
  const usedIn = v.details?.usedIn;
  const uses = usedIn ? countPaperUses(usedIn) : 0;
  // A host that does not report uses gets no Used in tab, unless it is the open one (a saved choice), which then says so.
  const showUses = !v.details || usedIn !== undefined || pane.tab === "usedIn";
  const tabs: (TabSpec & { id: DetailsTab })[] = [
    { id: "details", label: "Details" },
    { id: "annotations", label: "Annotations", ...(annotations ? { badge: String(annotations) } : {}) },
    { id: "notes", label: "Notes", ...(notes ? { badge: String(notes) } : {}) },
    ...(showUses ? [{ id: "usedIn" as const, label: "Used in", ...(uses ? { badge: String(uses) } : {}) }] : []),
    { id: "related", label: "Related", ...(related ? { badge: String(related) } : {}) },
  ];
  return renderTabBarHtml(tabs, pane.tab);
}

const FILTER_FROM = 5;

const annText = (a: Annotation): string => a.content.trim();

/** The annotations the filter field and the colour buttons let through, by page. */
export function deriveFilteredAnnotations(pane: PaneState, all: readonly Annotation[]): Annotation[] {
  const f = pane.annFilter.toLowerCase();
  return [...all].sort(compareAnnotations).filter((a) => (!pane.annColor || a.color === pane.annColor) && (!f || annText(a).toLowerCase().includes(f)));
}

/** One annotation as a card that opens the PDF at its page. */
function renderAnnotationCard(a: Annotation): string {
  const isNote = a.type !== "highlight";
  return `<div class="ann-card${a.color ? ` c-${a.color}` : ""}${isNote ? " is-note" : ""}" data-action="open" data-page="${a.pageNumber}" title="Open at page ${a.pageNumber}">` +
    (isNote ? `<span class="ann-kind">${renderIcon("note")}</span>` : "") +
    `<div class="ann-text">${escapeHtml(annText(a))}</div>` +
    `<div class="ann-meta"><span>p. ${a.pageNumber}</span><span class="muted-text">${escapeHtml(formatRelativeTime(a.createdAt))}</span><span class="tb-spacer"></span>` +
      renderIconButton("copyAnnotation", "copy", "Copy as a quote with its citation", ` data-id="${escapeHtml(a.id)}"`) + `</div></div>`;
}

export function renderAnnotationListHtml(pane: PaneState, all: readonly Annotation[]): string {
  const shown = deriveFilteredAnnotations(pane, all);
  if (!shown.length) return renderMuted("No annotation matches.");
  let html = "";
  let page = -1;
  for (const a of shown) {
    if (a.pageNumber !== page) { page = a.pageNumber; html += `<div class="ann-page">Page ${page}</div>`; }
    html += renderAnnotationCard(a);
  }
  return html;
}

function emptyTab(v: PaperView): string {
  return `<div class="tab-empty">${renderIcon("highlighter")}<div>No annotations yet.</div><div class="muted-text">Highlights and notes you make in the reader appear here, by page.</div>` +
    (v.p.hasPdf ? `<button class="ls-btn ls-btn-primary" type="button" data-action="open">${renderIcon("book-open")}<span>Open PDF</span></button>` : "") + `</div>`;
}

function toolbar(pane: PaneState, all: readonly Annotation[]): string {
  const colors = ANNOTATION_COLORS.filter((c) => all.some((a) => a.color === c));
  const count = all.length >= FILTER_FROM
    ? `<input class="mini-input ann-filter" placeholder="Filter ${all.length} annotations" value="${escapeHtml(pane.annFilter)}" spellcheck="false" aria-label="Filter annotations"/>`
    : `<span class="muted-text">${all.length} annotation${all.length === 1 ? "" : "s"}</span><span class="tb-spacer"></span>`;
  const swatches = colors.length > 1 ? colors.map((c) =>
    `<button class="ann-color c-${c}${pane.annColor === c ? " on" : ""}" type="button" data-action="annColor" data-color="${c}" title="Only ${c} highlights" aria-pressed="${pane.annColor === c}"></button>`).join("") : "";
  return `<div class="tab-toolbar">${count}${swatches}` + renderIconButton("copyAnnotations", "copy", "Copy these as Markdown") +
    renderIconButton("exportAnnotations", "download", "Export to a Markdown file…") + `</div>`;
}

export function renderAnnotationsTabHtml(pane: PaneState, v: PaperView): string {
  if (!v.details) return renderLoading("Loading annotations…");
  const all = v.details.annotations;
  if (!all.length) return emptyTab(v);
  return toolbar(pane, all) + `<div class="ann-list">${renderAnnotationListHtml(pane, all)}</div>`;
}

// A note's first line is its title (a heading loses its #s), and the rest, flattened, its excerpt.
function noteSummary(body: string): { title: string; excerpt: string } {
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  const plain = (l: string): string => l.replace(/^(#{1,6}|>|[-*+]|\d+\.)\s+/, "");
  return { title: plain(lines[0] ?? ""), excerpt: lines.slice(1).filter((l) => !l.startsWith("```")).map(plain).join(" ") };
}

/** One note as a row that opens the paper's notes in the editor; the pane only shows them. */
function renderNoteRow(item: PaperNoteView, id: string): string {
  const { title, excerpt } = noteSummary(item.body);
  return `<button class="note-row" type="button" data-action="openNotes" data-id="${escapeHtml(id)}" title="Open in the notes editor">` +
    `<span class="note-row-head"><span class="note-row-title">${escapeHtml(title || "Untitled note")}</span>` +
      (item.created ? `<span class="note-row-date" title="${escapeHtml(formatDateTime(item.created))}">${escapeHtml(formatShortDate(item.created))}</span>` : "") + `</span>` +
    (excerpt ? `<span class="note-row-excerpt">${escapeHtml(excerpt)}</span>` : "") + `</button>`;
}

export function renderNotesTabHtml(pane: PaneState, v: PaperView): string {
  if (!v.details) return renderLoading("Loading notes…");
  const items = (v.details.notes ?? []).filter((n) => n.body.trim());
  const pdfNotes = v.details.annotations.filter((a) => a.type !== "highlight");
  const canAdd = !pane.ctx.readOnly && !!v.details.notes;
  const add = canAdd ? `<button class="link-btn note-new" type="button" data-action="openNotes" data-id="${escapeHtml(v.p.id)}">${renderIcon("plus")}<span>New note</span></button>` : "";
  if (!items.length && !pdfNotes.length) return add ? `<div class="notes-tab">${add}</div>` : renderMuted("No notes.");
  return `<div class="notes-tab">${items.map((n) => renderNoteRow(n, v.p.id)).join("")}${add}</div>` +
    (pdfNotes.length ? renderSection("pdfnotes", "Notes in the PDF", pdfNotes.map(renderAnnotationCard).join(""), pane.collapsed, { count: pdfNotes.length }) : "");
}

function pdfLine(pane: PaneState, v: PaperView): string {
  const caps = pane.ctx.caps;
  const pdf = v.details?.pdf;
  if (v.details && !pdf) return `<span class="muted-text">Not on this device yet</span>`;
  const link = `<button class="link-btn" type="button" data-action="open" title="${escapeHtml(pdf?.relPath ?? PDF_FILE)}">${PDF_FILE}</button>`;
  const size = pdf ? `<span class="muted-text">${formatBytes(pdf.size)}</span>` : `<span class="muted-text">…</span>`;
  return `<span class="kv-line">${link}${size}` +
    (caps.openExternal ? renderIconButton("openExternal", "external", "Open in the default PDF app") : "") +
    (caps.reveal ? renderIconButton("reveal", "folder", pane.ctx.labels.revealPaper ?? "Reveal folder") : "") + `</span>`;
}

// The PDF and its text layer; without a PDF the head already offers Find PDF and Attach PDF.
function fileFields(pane: PaneState, v: PaperView): string {
  if (!v.p.hasPdf) return renderField("PDF", `<span class="muted-text">Not attached</span>`);
  return renderField("PDF", pdfLine(pane, v)) +
    (pane.ctx.caps.textLayer ? renderField("Text", `<span class="tl-field">${escapeHtml(describeTextLayer(v.p, v.job))}</span>`) : "");
}

function projectUseRow(link: Backlink): string {
  const where = `${link.file}:${link.line + 1}`;
  return `<button class="rel-row" type="button" data-action="openSource" data-project="${escapeHtml(link.project)}"` +
    ` data-file="${escapeHtml(link.file)}" data-line="${link.line}" title="Open ${escapeHtml(where)}">` +
    `<span class="rel-main"><span class="rel-title">${escapeHtml(link.project)}${link.section ? ` <span class="rel-why">${escapeHtml(link.section)}</span>` : ""}</span>` +
    `<span class="rel-sub mono">${escapeHtml(where)}</span></span></button>`;
}

function noteUseRow(use: NoteUse): string {
  const links = use.links > 1 ? ` <span class="rel-why">${use.links} links</span>` : "";
  const file = use.ref.kind === "paper" ? "" : ` data-file="${escapeHtml(use.ref.file)}"`;
  return `<button class="rel-row" type="button" data-action="openNote" data-kind="${use.ref.kind}" data-id="${escapeHtml(use.ref.id)}"${file} title="Open this note">` +
    `<span class="rel-main"><span class="rel-title">${escapeHtml(use.title)}${links}</span>` +
    `<span class="rel-sub">${escapeHtml(use.place)}</span></span></button>`;
}

function spaceUseRow(use: SpaceUse): string {
  const where = [
    ...use.folders,
    ...(use.desk ? ["On the desk"] : []),
    ...use.reading.map((title) => `Reading: ${title}`),
  ];
  const sub = where.length ? where.join(" · ") : "In the Space's papers";
  return `<button class="rel-row" type="button" data-action="openSpace" data-id="${escapeHtml(use.id)}" title="Open this Space">` +
    `<span class="rel-main"><span class="rel-title">${escapeHtml(use.name)}${use.archived ? ` <span class="rel-why">Archived</span>` : ""}</span>` +
    `<span class="rel-sub">${escapeHtml(sub)}</span></span></button>`;
}

const USE_GROUP_SHOWN = 5;

// One kind of place as a section, like Related's; past USE_GROUP_SHOWN rows the rest folds behind Show all until the paper changes.
function useGroup(pane: PaneState, id: string, label: string, rows: readonly string[]): string {
  if (!rows.length) return "";
  const open = pane.usesOpen.has(id);
  const shown = open ? rows : rows.slice(0, USE_GROUP_SHOWN);
  const more = rows.length > USE_GROUP_SHOWN
    ? `<button class="link-btn more-link use-more" type="button" data-action="toggleUses" data-group="${id}">${open ? "Show fewer" : `Show all ${rows.length}`}</button>` : "";
  return renderSection(`uses-${id}`, label, shown.join("") + more, pane.collapsed, { count: rows.length });
}

/** The Used in tab: the projects, notes and Spaces that use the paper, each kind under its own section. */
export function renderUsedInTabHtml(pane: PaneState, v: PaperView): string {
  if (!v.details) return renderLoading("Looking for where this paper is used…");
  const uses = v.details.usedIn;
  if (!uses) return renderMuted("This app does not track where papers are used.");
  if (!countPaperUses(uses)) {
    return `<div class="tab-empty">${renderIcon("link")}<div>Not used anywhere yet.</div><div class="muted-text">Projects that cite this paper, notes that link to it and Spaces that hold it appear here.</div></div>`;
  }
  return useGroup(pane, "projects", "Projects", uses.projects.map(projectUseRow)) +
    useGroup(pane, "notes", "Notes", uses.notes.map(noteUseRow)) +
    useGroup(pane, "spaces", "Spaces", uses.spaces.map(spaceUseRow));
}

const ABSTRACT_CLAMP_AT = 300;

// The keywords close the abstract as chips: they describe the same text and are too short for a section of their own.
function abstractBody(pane: PaneState, v: PaperView): string {
  const summary = v.p.summary;
  const keywords = v.p.keywords?.length ? keywordsBody(v.p.keywords) : "";
  if (!summary) return renderMuted(pane.ctx.caps.fetchMetadata ? "No abstract. Fetch Metadata Online in the paper menu can often find one." : "No abstract.") + keywords;
  const long = summary.length > ABSTRACT_CLAMP_AT;
  return `<div class="detail-abstract${long && !pane.abstractOpen ? " clamped" : ""}">${escapeHtml(summary)}</div>` +
    (long ? `<div class="abstract-actions"><button class="link-btn more-link" type="button" data-action="toggleAbstract">${pane.abstractOpen ? "Show less" : "Show more"}</button></div>` : "") + keywords;
}

function keywordsBody(keywords: readonly string[]): string {
  return `<div class="kw-list">${keywords.map((k) =>
    `<button class="kw" type="button" data-action="searchKeyword" data-keyword="${escapeHtml(k)}" title="Find papers with this keyword">${escapeHtml(k)}</button>`).join("")}</div>`;
}

function linkLine(href: string, text: string, cls: string, label: string, copy: string): string {
  return `<span class="kv-line"><a class="link-btn ${cls}" href="${escapeHtml(href)}" target="_blank" rel="noopener" title="${escapeHtml(href)}">${escapeHtml(text)}</a>${copyBtn(copy, label)}</span>`;
}

// What the head does not show: the venue, year, volume, pages and folder are left out, as the head carries them.
function infoBody(pane: PaneState, v: PaperView): string {
  const p = v.p;
  let html = "";
  if (p.journal && p.publisher && p.publisher !== p.journal) html += renderField("Publisher", escapeHtml(p.publisher));
  if (p.doi) html += renderField("DOI", linkLine(`https://doi.org/${p.doi}`, p.doi, "mono", "DOI", p.doi));
  if (p.url && !(p.doi && p.url.includes(p.doi))) html += renderField("URL", linkLine(p.url, p.url.replace(/^https?:\/\/(www\.)?/, ""), "url", "URL", p.url));
  if (p.issn) html += renderField("ISSN", escapeHtml(p.issn));
  if (p.language) html += renderField("Language", escapeHtml(p.language));
  html += renderField("Cite key", `<span class="kv-line"><span class="mono">${escapeHtml(p.citeKey)}</span>${copyBtn(p.citeKey, "cite key")}</span>`);
  html += fileFields(pane, v);
  return `<div class="kv-grid">${html}</div>`;
}

export function renderDetailsTabHtml(pane: PaneState, v: PaperView): string {
  const copyAbstract = v.p.summary ? renderIconButton("copyAbstract", "copy", "Copy abstract") : "";
  return renderSection("abstract", "Abstract", abstractBody(pane, v), pane.collapsed, { actions: copyAbstract }) +
    renderSection("info", "Info", infoBody(pane, v), pane.collapsed);
}

/** One paper in a list of papers, as Related and a multi-selection show them. */
export function renderPaperLine(q: PaperRecord, action: string, title: string, why = ""): string {
  return `<div class="rel-row" data-action="${action}" data-id="${escapeHtml(q.id)}" title="${escapeHtml(title)}">` +
    `<span class="ls-dot s-${q.status}" title="${STATUS_LABEL[q.status]}"></span>` +
    `<div class="rel-main"><div class="rel-title">${escapeHtml(q.title)}</div>` +
      `<div class="rel-sub">${escapeHtml([formatAuthors(q.authors), q.year].filter(Boolean).join(" · "))}${why ? `<span class="rel-why">${escapeHtml(why)}</span>` : ""}</div></div>` +
    (action === "openRelated" ? renderIconButton("open", "book-open", "Open PDF", ` data-id="${escapeHtml(q.id)}"`) : "") + `</div>`;
}

const relRow = (q: PaperRecord, why = ""): string => renderPaperLine(q, "openRelated", "Show this paper — double-click to open it", why);

export function renderRelatedTabHtml(pane: PaneState, v: PaperView): string {
  const g = deriveRelatedGroups(v.p, v.library, v.similar ?? []);
  const c = pane.collapsed;
  let html = "";
  if (pane.ctx.caps.similar && v.similar === null) html += renderSection("relSimilar", "Similar content", renderLoading("Searching the AI index…"), c);
  else if (g.similar.length) html += renderSection("relSimilar", "Similar content", g.similar.map((x) => relRow(x.paper, `${Math.round(x.score * 100)}% match`)).join(""), c, { count: g.similar.length });
  if (g.authors.length) html += renderSection("relAuthors", "Same authors", g.authors.map((q) => relRow(q)).join(""), c, { count: g.authors.length });
  if (g.shared.length) html += renderSection("relShared", "Shared tags & keywords", g.shared.map((x) => relRow(x.paper, x.common.join(", "))).join(""), c, { count: g.shared.length });
  if (g.venue.length) html += renderSection("relVenue", "Same venue", g.venue.map((q) => relRow(q)).join(""), c, { count: g.venue.length });
  return html || `<div class="tab-empty">${renderIcon("link")}<div>No related papers yet.</div><div class="muted-text">Papers that share authors, tags or keywords, or the venue with this one appear here. Tagging papers helps.</div></div>`;
}
