/**
 * The Details tab's sections about what a source is: the description with who wrote it, and the facts of its kind (a repo's
 * commit and versions, a dataset's files, a page's address and capture, a transcript's tool, a talk's link).
 * Everything shown comes from files anyone may have edited, so all of it is escaped text and links are http or https only.
 */
import {
  describeSourceError, deriveSourceKind, isPaperItem, listOtherVersions,
  type DatasetFile, type DatasetSource, type RepoSource, type SourceDetails, type TalkSource, type TranscriptSource, type WebSource,
} from "../../../sources/index.js";
import { formatDateTime } from "../../../time/index.js";
import { formatBytes } from "../../../library/index.js";
import { escapeHtml, renderIcon } from "../../../ui/index.js";
import type { SourceFileCheck } from "../../protocol/index.js";
import type { SourceCheckState } from "../../store/index.js";
import { describeDescriptionAuthor } from "../../sourceModel.js";
import { canEditFields, renderFieldEditorHtml } from "./fieldEditor.js";
import { copyBtn, renderField, renderMuted, renderSection, type PaneState, type PaperView } from "./paneState.js";

export function renderDescriptionSectionHtml(pane: PaneState, v: PaperView): string {
  const editor = renderFieldEditorHtml(pane, "description");
  const { description } = v.p;
  const edit = canEditFields(pane) ? ` data-action="editField" data-field="description" role="button" tabindex="0" title="Edit the description"` : "";
  const author = describeDescriptionAuthor(v.p);
  const shown = description
    ? `<div class="source-description${edit ? " kv-editable" : ""}"${edit}>${escapeHtml(description)}</div>` + (author ? `<div class="source-by muted-text">${escapeHtml(author)}</div>` : "")
    : edit ? `<div class="muted-note kv-editable"${edit}>No description. Click to add one line about this source.</div>` : renderMuted("No description.");
  return renderSection("description", "Description", editor ?? shown, pane.collapsed);
}

const isWebUrl = (url: string): boolean => /^https?:\/\//i.test(url);

function urlHtml(url: string, label: string): string {
  const shown = escapeHtml(url.replace(/^https?:\/\/(www\.)?/, ""));
  return `<span class="kv-line">` + (isWebUrl(url)
    ? `<a class="link-btn url" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(url)}">${shown}</a>` : shown) + `${copyBtn(url, label)}</span>`;
}

const optional = (label: string, value: string | undefined): string => (value ? renderField(label, escapeHtml(value)) : "");
const grid = (html: string): string => `<div class="kv-grid">${html}</div>`;
const button = (action: string, icon: Parameters<typeof renderIcon>[0], label: string, busy: boolean): string =>
  `<button class="ls-btn" type="button" data-action="${action}"${busy ? " disabled" : ""}>${busy ? `<span class="spin">${renderIcon("loader")}</span>` : renderIcon(icon)}<span>${label}</span></button>`;

const SHORT_COMMIT = 7;
const shortCommit = (commit: string): string => commit.slice(0, SHORT_COMMIT);

// ---- Repo

function updateLine(source: RepoSource, update: SourceCheckState["update"]): string {
  if (update === undefined || update === "busy") return "";
  if (update.status === "failed") return `<div class="source-result is-error" role="status">${escapeHtml(describeSourceError(update.code, update.error))}</div>`;
  const where = source.ref ? `of ${source.ref}` : "of the default branch";
  const text = update.changed
    ? `There is a newer commit ${where}: ${update.tag ? `${update.tag}, ` : ""}${shortCommit(update.commit)}. Adding it keeps this version as it is.`
    : `This is the latest commit ${where}.`;
  return `<div class="source-result" role="status">${escapeHtml(text)}</div>`;
}

function versionRow(q: PaperView["p"] | PaperView["library"][number]): string {
  const source = q.source?.kind === "repo" ? q.source : undefined;
  const label = [source?.tag ?? source?.ref, source && shortCommit(source.commit), q.year].filter(Boolean).join(" · ");
  return `<button class="rel-row" type="button" data-action="openRelated" data-id="${escapeHtml(q.id)}" title="Show this version">` +
    `<span class="rel-main"><span class="rel-title">${escapeHtml(label || q.id)}</span><span class="rel-sub">${escapeHtml(q.title)}</span></span></button>`;
}

function repoBody(pane: PaneState, v: PaperView, source: RepoSource): string {
  const { caps, readOnly } = pane.ctx;
  const check = pane.ctx.store.get().sourceChecks[v.p.id]?.update;
  const fields = renderField("Origin", urlHtml(source.origin, "origin")) +
    renderField("Commit", `<span class="kv-line"><span class="mono" title="${escapeHtml(source.commit)}">${shortCommit(source.commit)}</span>${copyBtn(source.commit, "commit")}</span>`) +
    optional("Branch or tag", source.ref) + optional("Tag", source.tag) + optional("License", source.license) + optional("Toolchain", source.toolchain);
  const actions = caps.checkSources
    ? `<div class="source-actions">${button("checkUpdate", "refresh", check === "busy" ? "Checking…" : "Check for updates", check === "busy")}` +
      `${readOnly ? "" : button("addVersion", "plus", "Add new version", false)}</div>${updateLine(source, check)}`
    : renderMuted("The files and updates of a repository are in LabShelf for VS Code, on a computer with Git.");
  const others = listOtherVersions(v.library, v.p);
  return grid(fields) + actions + (others.length ? `<div class="source-sub">Other versions</div>${others.map(versionRow).join("")}` : "");
}

// ---- Dataset

const FILES_SHOWN = 100;
const CHECK_TEXT: Readonly<Record<SourceFileCheck["status"], string>> = {
  ok: "Unchanged", changed: "Changed since it was added", missing: "Not found on this computer",
};

// Names may hold commas and quotes, so each is a chip of its own, and the hover text quotes each one.
function columnsHtml(columns: readonly string[]): string {
  const count = `${columns.length} column${columns.length === 1 ? "" : "s"}:`;
  const chips = columns.map((name) => `<span class="source-column">${escapeHtml(name)}</span>`).join("");
  return `<span class="source-file-columns" title="${escapeHtml(columns.map((name) => JSON.stringify(name)).join(", "))}">${count} ${chips}</span>`;
}

function fileRow(pane: PaneState, id: string, file: DatasetFile, check: SourceFileCheck | undefined): string {
  const columns = file.columns?.length ? columnsHtml(file.columns) : "";
  const opens = file.stored && pane.ctx.caps.openSources?.includes("dataset");
  const name = opens
    ? `<button class="link-btn mono" type="button" data-action="openSourceFile" data-id="${escapeHtml(id)}" data-file="${escapeHtml(file.path)}" title="Open for reading">${escapeHtml(file.path)}</button>`
    : `<span class="mono">${escapeHtml(file.path)}</span>`;
  return `<li class="source-file">${name}<span class="source-file-facts">${escapeHtml([formatBytes(file.bytes), file.stored ? "Stored here" : "Not stored, only its checksum"].join(" · "))}` +
    (check ? ` · <span class="source-check c-${check.status}">${CHECK_TEXT[check.status]}</span>` : "") + `</span>${columns}</li>`;
}

function verifyLine(verify: SourceCheckState["verify"]): string {
  if (verify === undefined || verify === "busy") return "";
  if (verify.status === "failed") return `<div class="source-result is-error" role="status">${escapeHtml(verify.error)}</div>`;
  const count = (status: SourceFileCheck["status"]): number => verify.files.filter((f) => f.status === status).length;
  const [changed, missing] = [count("changed"), count("missing")];
  const text = changed + missing === 0 ? "Every file is as it was when it was added."
    : [...(changed ? [`${changed} changed`] : []), ...(missing ? [`${missing} not found on this computer`] : []), `${count("ok")} unchanged`].join(", ") + ".";
  return `<div class="source-result${changed ? " is-error" : ""}" role="status">${text}</div>`;
}

function datasetBody(pane: PaneState, v: PaperView, source: DatasetSource): string {
  const verify = pane.ctx.store.get().sourceChecks[v.p.id]?.verify;
  const checks = new Map(verify && verify !== "busy" && verify.status === "checked" ? verify.files.map((f) => [f.path, f]) : []);
  const rest = source.files.length - FILES_SHOWN;
  const total = source.files.reduce((sum, file) => sum + file.bytes, 0);
  return (source.origin ? grid(renderField("Origin", urlHtml(source.origin, "origin"))) : "") +
    `<div class="source-sub">${source.files.length} file${source.files.length === 1 ? "" : "s"}, ${formatBytes(total)}</div>` +
    `<ul class="source-files">${source.files.slice(0, FILES_SHOWN).map((file) => fileRow(pane, v.p.id, file, checks.get(file.path))).join("")}</ul>` +
    (rest > 0 ? renderMuted(`${rest} more file${rest === 1 ? "" : "s"} not listed here.`) : "") +
    (pane.ctx.caps.checkSources
      ? `<div class="source-actions">${button("verifyDataset", "check", verify === "busy" ? "Verifying…" : "Verify", verify === "busy")}</div>${verifyLine(verify)}`
      : renderMuted("LabShelf for VS Code can verify these files against their checksums."));
}

// ---- The other kinds

function webBody(source: WebSource): string {
  return grid(renderField("Address", urlHtml(source.url, "address")) + renderField("Captured", escapeHtml(formatDateTime(source.capturedAt))));
}

function transcriptBody(source: TranscriptSource): string {
  return grid(renderField("Tool", escapeHtml(source.tool ?? "Not stated")) + renderField("Model", escapeHtml(source.model ?? "Not stated")));
}

function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function talkBody(source: TalkSource): string {
  const fields = (source.url ? renderField("Address", urlHtml(source.url, "address")) : "") + (source.durationSeconds === undefined ? "" : renderField("Length", formatDuration(source.durationSeconds)));
  return fields ? grid(fields) : renderMuted("No link and no length.");
}

function factsBody(pane: PaneState, v: PaperView, source: SourceDetails): string {
  switch (source.kind) {
    case "repo": return repoBody(pane, v, source);
    case "dataset": return datasetBody(pane, v, source);
    case "web": return webBody(source);
    case "transcript": return transcriptBody(source);
    case "talk": return talkBody(source);
  }
}

const FACTS_TITLE = { repo: "Repository", dataset: "Files", web: "Page", talk: "Talk", transcript: "Conversation" } as const;

/** The section about the item's kind; empty for papers and books, whose record says everything. */
export function renderSourceFactsHtml(pane: PaneState, v: PaperView): string {
  const kind = deriveSourceKind(v.p);
  if (isPaperItem(v.p) || kind === "book" || kind === "paper") return "";
  const { source } = v.p;
  const body = source?.kind === kind ? factsBody(pane, v, source) : renderMuted("Where this source came from is missing or not valid in its metadata.yaml.");
  return renderSection("sourceFacts", FACTS_TITLE[kind], body, pane.collapsed);
}

/** The buttons that open an item that is not a paper: in the reader, through the host, or the live page. */
export function renderOpenButtonsHtml(pane: PaneState, v: PaperView): string {
  const { p } = v;
  const { source } = p;
  const primary = (label: string, icon: Parameters<typeof renderIcon>[0]): string =>
    `<button class="ls-btn ls-button-soft open-btn" type="button" data-action="open" title="Open (Enter)">${renderIcon(icon)}<span>${label}</span></button>`;
  if (p.hasPdf) return primary((v.stats?.lastPage ?? 0) > 1 ? `Continue · p. ${v.stats!.lastPage}` : "Open PDF", "book-open");
  const opens = pane.ctx.caps.openSources ?? [];
  switch (deriveSourceKind(p)) {
    case "repo": return opens.includes("repo") ? primary("Open files", "code") : "";
    case "dataset": return opens.includes("dataset") ? primary("Open files", "grid") : "";
    case "transcript": return opens.includes("transcript") ? primary("Open transcript", "message") : "";
    case "talk": return source?.kind === "talk" && source.url ? liveLink(source.url, "Open talk") : "";
    case "web": return (opens.includes("web") ? primary("Open stored copy", "file-text") : "") + (source?.kind === "web" ? liveLink(source.url, "Open live page") : "");
    default: return "";
  }
}

// A plain link, so the browser or VS Code asks and opens it outside LabShelf.
function liveLink(url: string, label: string): string {
  return isWebUrl(url) ? `<a class="ls-btn" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${renderIcon("external")}<span>${label}</span></a>` : "";
}
