// Renders the build preview's document-free empty state (not compiled, compiling, failed) into #preview-empty, with the logs view it opens.
import type { HostToWebview, PreviewBuildRoots, WebviewToHost } from "../index.js";
import { findElement, renderElement } from "../../ui/dom/index.js";
import { renderIcon } from "../../ui/index.js";
import { LogsView } from "./previewProblems.js";

type BuildStatusMessage = Extract<HostToWebview, { type: "buildStatus" }>;

interface PreviewEmptyDeps {
  post: (msg: WebviewToHost) => void;
  /** The element the logs view covers: the page area, the same parent the document's logs view uses. */
  logsParent: HTMLElement;
}

/** @returns "1 error" or "N errors". */
function formatErrorCount(errors: number): string {
  return `${errors} ${errors === 1 ? "error" : "errors"}`;
}

/**
 * The state a build preview shows while it has no PDF: Not compiled yet, Compiling… or The build failed, each in words.
 * Compile posts the same `recompile` as the preview header's Recompile; Show problems opens the logs of the shown root.
 */
export class PreviewEmpty {
  /** Handed to the document's preview chrome once a PDF opens, so there is one logs pane. */
  readonly logs: LogsView;
  private readonly root = findElement("preview-empty");
  private build: BuildStatusMessage | null = null;
  private roots: PreviewBuildRoots | null = null;
  // A failed build opens the logs once; a new build lets the next failure open them again.
  private logsShownForFailure = false;

  constructor(private readonly deps: PreviewEmptyDeps) {
    this.logs = new LogsView({ parent: deps.logsParent, post: deps.post });
  }

  /** The last build state the host sent, for the document's chrome to start from. */
  get lastBuild(): BuildStatusMessage | null { return this.build; }

  /** The last roots the host sent, for the document's chrome to start from. */
  get lastRoots(): PreviewBuildRoots | null { return this.roots; }

  /** Shows the empty state for the latest build state. */
  show(): void {
    this.root.hidden = false;
    this.render();
  }

  /** Removes the empty state once a document opens; the logs view stays for the document. */
  hide(): void {
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  applyBuild(build: BuildStatusMessage): void {
    this.build = build;
    if (build.state !== "failed") { this.logsShownForFailure = false; }
    this.render();
    this.openLogsForFailure();
  }

  applyRoots(roots: PreviewBuildRoots): void {
    this.roots = roots;
    this.logs.setRoots(roots);
    this.render();
    this.openLogsForFailure();
  }

  /** Opens the build logs of `rootPath`. */
  openLogs(rootPath: string): void {
    this.logs.open(rootPath);
  }

  private openLogsForFailure(): void {
    if (this.root.hidden || this.build?.state !== "failed" || !this.roots || this.logsShownForFailure) { return; }
    this.logsShownForFailure = true;
    this.logs.open(this.roots.shown);
  }

  private render(): void {
    if (this.root.hidden) { return; }
    const state = this.build?.state;
    const compile = this.renderButton("Compile", "rd-empty-btn rd-empty-primary", () => this.deps.post({ command: "recompile" }));
    if (state === "building") {
      this.renderState("building", "Compiling…", "The preview opens when the PDF is ready.", []);
    } else if (state === "failed") {
      const detail = this.build?.detail ?? formatErrorCount(this.build?.errors ?? 0);
      const roots = this.roots;
      const problems = this.renderButton("Show problems", "rd-empty-btn", () => { if (roots) { this.logs.open(roots.shown); } });
      problems.disabled = roots === null;
      this.renderState("failed", "The build failed", detail, [problems, compile]);
    } else {
      this.renderState("idle", "Not compiled yet", "This document has no PDF yet. Compile it to see the preview.", [compile]);
    }
  }

  /** Every state has a title and a sentence; Compiling… has no actions, so its actions row is empty. */
  private renderState(kind: "idle" | "building" | "failed", title: string, body: string, actions: HTMLElement[]): void {
    const icon = kind === "failed" ? "warning" : kind === "building" ? "refresh" : "file-text";
    this.root.dataset["state"] = kind;
    this.root.replaceChildren(
      renderElement("span", { class: "rd-empty-icon", "aria-hidden": "true", html: renderIcon(icon) }),
      renderElement("h2", { class: "rd-empty-title" }, title),
      renderElement("p", { class: "rd-empty-body" }, body),
      renderElement("div", { class: "rd-empty-actions" }, ...actions),
    );
  }

  private renderButton(label: string, cls: string, onClick: () => void): HTMLButtonElement {
    const button = renderElement("button", { class: cls, type: "button" }, label);
    button.addEventListener("click", onClick);
    return button;
  }
}
