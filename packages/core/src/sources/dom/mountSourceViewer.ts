// Mounts the source viewer: one pinned source's files, outline, open file and notes, over the host's message port.
import { renderElement } from "../../ui/dom/index.js";
import type { LineRange } from "../anchors/index.js";
import type { HostToViewer, ViewerFileContent, ViewerNote, ViewerSource, ViewerToHost } from "../viewer/protocol.js";
import { openBringDialog } from "./bringDialog.js";
import { createFilePane, type FilePane } from "./filePane.js";
import { createFilesPane, type FilesPane } from "./filesPane.js";
import { createNotesPane, type NotesPane } from "./notesPane.js";
import { createOutlinePane, type OutlinePane } from "./outlinePane.js";
import { createSidePanes, type SidePanes } from "./sidePanes.js";
import { createTabStrip } from "./tabStrip.js";
import { createViewerHeader, type ViewerHeader } from "./viewerHeader.js";
import { createViewerRequests, type ViewerRequests } from "./viewerRequests.js";
import { formatNoteCount, shortCommit } from "./viewerText.js";

export interface SourceViewerPort {
  post(message: ViewerToHost): void;
  /** @returns a function that stops the messages */
  onMessage(cb: (message: HostToViewer) => void): () => void;
}

type SourceMessage = Extract<HostToViewer, { type: "source" }>;
type UpdateResult = Extract<HostToViewer, { type: "update.result" }>;

const README = /^readme(\.[a-z]+)?$/i;

function describeUpdate(result: UpdateResult): string {
  if (!result.changed) return "The origin has nothing newer than this commit.";
  return `The origin is now at ${result.tag ? `${result.tag}, ` : ""}${shortCommit(result.commit)}. This version stays as it is.`;
}

type Message = Parameters<ViewerRequests["send"]>[0];

class SourceViewer {
  private readonly requests: ViewerRequests;
  private readonly page = renderElement("div", { class: "ls-source-viewer" });
  private readonly file: FilePane;
  private readonly files: FilesPane;
  private readonly outline: OutlinePane;
  private readonly notesPane: NotesPane;
  private readonly panes: SidePanes;
  private readonly header: ViewerHeader;
  private readonly stop: () => void;
  private source: ViewerSource | undefined;
  private available = false;
  private notes: readonly ViewerNote[] = [];
  /** The file asked for or shown, and its text once it has arrived. */
  private current: { path: string; text?: string } | undefined;
  private startPath: string | undefined;
  private cancelRead = (): void => {};
  private dialog: { close(): void } | undefined;
  private leftTab: "files" | "outline" = "files";

  constructor(root: HTMLElement, private readonly port: SourceViewerPort) {
    this.requests = createViewerRequests((message) => port.post(message));
    this.file = this.createFile();
    this.files = createFilesPane((path) => this.openPlace(path));
    this.outline = createOutlinePane((lines) => { this.panes.left.tuckAway(); this.goTo(lines); });
    this.notesPane = createNotesPane({
      onGo: (note) => this.openPlace(note.path, note.lines),
      onAdd: (place, body, done, fail) => this.change({ type: "note.add", ...place, body }, done, fail),
      onEdit: (noteId, body, done, fail) => this.change({ type: "note.edit", noteId, body }, done, fail),
      onDelete: (noteId, done, fail) => this.change({ type: "note.delete", noteId }, done, fail),
      onClosed: () => { this.panes.right.tuckAway(); this.file.focus(); },
    });
    const tabs = createTabStrip("Source", [{ id: "files", label: "Files", panel: this.files.el }, { id: "outline", label: "Outline", panel: this.outline.el }],
      (tab) => { this.leftTab = tab; this.showOutline(); });
    const left = renderElement("aside", { class: "sv-side sv-left", "aria-label": "Files and outline" }, tabs.el, this.files.el, this.outline.el);
    const right = renderElement("aside", { class: "sv-side sv-right", "aria-label": "Notes" }, this.notesPane.el);
    this.panes = createSidePanes(this.page, { left, right });
    this.header = this.createHeader();
    this.page.append(this.header.el, renderElement("div", { class: "sv-main" }, left, this.file.el, right));
    root.append(this.page);
    this.stop = port.onMessage((message) => this.receive(message));
    port.post({ type: "ready" });
  }

  dispose(): void {
    this.stop();
    this.dialog?.close();
    this.requests.clear();
    this.panes.destroy();
    this.file.destroy();
    this.notesPane.destroy();
    this.page.remove();
  }

  private createFile(): FilePane {
    return createFilePane({
      onAddNote: (place) => { this.panes.right.open(); this.notesPane.compose(place); },
      onCopyCitation: (place) => this.request({ type: "citation.copy", ...place }, "Citation copied."),
      onMark: (noteId) => { this.panes.right.open(); this.notesPane.focusNote(noteId); },
      onLink: (url) => this.port.post({ type: "link.open", url }),
      onRetry: (path) => this.readFile(path),
      onFetch: () => {
        this.file.setFetching(true);
        this.requests.send({ type: "snapshot.fetch" }, (answer) => this.file.setFetching(false, answer.type === "failed" ? answer.error : undefined));
      },
    });
  }

  private createHeader(): ViewerHeader {
    return createViewerHeader({
      onCopyCommit: () => this.request({ type: "commit.copy" }, "Commit copied."),
      onCheckUpdates: () => this.checkUpdates(),
      onOpenVersion: (id) => this.port.post({ type: "version.open", id }),
      onOpenOrigin: (url) => this.port.post({ type: "link.open", url }),
      onBring: (version) => {
        this.dialog?.close();
        this.dialog = openBringDialog(version, this.requests, (count) => this.header.say(`${formatNoteCount(count)} brought.`));
      },
    }, { left: this.panes.left.button, right: this.panes.right.button });
  }

  private checkUpdates(): void {
    this.header.setChecking(true);
    this.header.say("Checking the origin…");
    this.requests.send({ type: "update.check" }, (answer) => {
      this.header.setChecking(false);
      this.header.say(answer.type === "update.result" ? describeUpdate(answer) : answer.type === "failed" ? answer.error : "");
    });
  }

  private request(message: Message, done: string): void {
    this.requests.send(message, (answer) => this.header.say(answer.type === "failed" ? answer.error : done));
  }

  /** Runs `done` or `fail` by how the host answers a change of the notes. */
  private change(message: Message, done: () => void, fail: (error: string) => void): void {
    this.requests.send(message, (answer) => { if (answer.type === "failed") fail(answer.error); else done(); });
  }

  private receive(message: HostToViewer): void {
    if (message.type === "source") this.showSource(message);
    else if (message.type === "notes") {
      // Without the files no note could be compared with its text, so none is said to differ.
      this.notes = this.available ? message.notes : message.notes.map((note) => ({ ...note, attached: true }));
      this.notesPane.setNotes(this.notes);
      this.markNotes();
    } else { this.requests.settle(message); }
  }

  private markNotes(): void { this.file.setNotes(this.notes.filter((note) => note.path === this.current?.path)); }

  private showSource(message: SourceMessage): void {
    if (this.source && this.source.id !== message.source.id) this.leaveSource();
    this.source = message.source;
    this.available = message.unavailable === undefined;
    this.header.setSource(message.source);
    this.files.setFiles(message.files, message.truncated);
    const asked = message.startPath === this.startPath ? undefined : message.startPath;
    this.startPath = message.startPath;
    if (message.unavailable) {
      this.leaveFile();
      this.file.showUnavailable(message.unavailable);
      return;
    }
    const next = asked ?? this.current?.path ?? message.files.find((entry) => README.test(entry.path))?.path;
    if (next === undefined) this.file.showEmpty(message.files.length === 0 ? "This source has no files." : "Choose a file to read it.");
    // The same source sent again keeps the open file and the place in it.
    else if (this.current?.path === next && this.current.text !== undefined) this.files.reveal(next);
    else this.readFile(next);
  }

  /** The page now shows another source: nothing asked for, typed or remembered belongs to it. */
  private leaveSource(): void {
    this.dialog?.close();
    this.requests.clear();
    this.header.setChecking(false);
    this.header.say("");
    this.leaveFile();
    this.file.forget();
    this.notes = [];
    this.notesPane.reset();
    this.startPath = undefined;
  }

  private leaveFile(): void {
    this.cancelRead();
    this.current = undefined;
    this.notesPane.setPath(undefined);
    this.showOutline();
  }

  private readFile(path: string, lines?: LineRange): void {
    this.cancelRead();
    this.current = { path };
    this.file.showLoading(path);
    this.files.reveal(path);
    this.showOutline();
    this.notesPane.setPath(path);
    this.cancelRead = this.requests.send({ type: "file.read", path }, (answer) => {
      if (answer.type === "file.content") this.showFile(path, answer.content, lines);
      else if (answer.type === "failed") this.showFile(path, { status: "failed", code: "failed", error: answer.error }, lines);
    });
  }

  private showFile(path: string, content: ViewerFileContent, lines: LineRange | undefined): void {
    this.current = content.status === "text" ? { path, text: content.text } : { path };
    this.markNotes();
    this.file.showContent(path, content);
    this.showOutline();
    if (lines) this.goTo(lines);
  }

  private goTo(lines: LineRange): void { if (this.file.reveal(lines)) this.file.focus(); }

  private openPlace(path: string, lines?: LineRange): void {
    this.panes.left.tuckAway();
    if (lines) this.panes.right.tuckAway();
    if (!this.available) return;
    if (this.current?.path !== path || (lines && this.current.text === undefined)) this.readFile(path, lines);
    else if (lines) this.goTo(lines);
  }

  private showOutline(): void {
    // Reading a large file's outline takes a moment, so it waits until the tab is shown.
    if (this.leftTab !== "outline") return;
    const { current } = this;
    this.outline.setFile(current?.text === undefined ? undefined : { path: current.path, text: current.text });
  }
}

export function mountSourceViewer(root: HTMLElement, port: SourceViewerPort): { dispose(): void } {
  const viewer = new SourceViewer(root, port);
  return { dispose: () => viewer.dispose() };
}
