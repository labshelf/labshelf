// The note link index behind the detail pane's Used in section: which notes (paper, project and Space notes) link to each paper, rebuilt after the notes change.
import * as vscode from "vscode";

import { collectNoteTexts, createDebouncer, indexNoteLinks, type ILogger, type NoteLinkIndex, type NoteSource } from "@labshelf/core";
import { disposeAll } from "../disposables/index.js";

const REBUILD_DEBOUNCE_MS = 1000;
const MODULE = "writing/noteIndex";

export interface NoteLinkIndexDeps {
  /** The notes of the open library; undefined while none is open, which leaves the index empty. */
  source(): NoteSource | undefined;
  /** The folders whose .qmd files hold notes: the library root and the project folders, as of now. */
  folders(): string[];
  /** Fire when the folders or the Spaces may differ, so the index is rebuilt and the watchers are set again. */
  changes: readonly vscode.Event<void>[];
  logger: ILogger;
}

/** Built on the first request, then rebuilt (debounced) when a note is saved or changes on disk, or a Space or a project changes. */
export class NoteLinkIndexer implements vscode.Disposable {
  private built: NoteLinkIndex | undefined;
  private pending: Promise<NoteLinkIndex> | undefined;
  private started = false;
  private rebuildCount = 0;
  private watchers: vscode.Disposable[] = [];
  private subscriptions: vscode.Disposable[] = [];
  private readonly rebuildSoon = createDebouncer(() => void this.rebuild(), REBUILD_DEBOUNCE_MS);
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changeEmitter.event;

  constructor(private readonly deps: NoteLinkIndexDeps) {}

  /** The index as last built; the first call starts watching and waits for the first build. */
  index(): Promise<NoteLinkIndex> {
    if (this.built) { return Promise.resolve(this.built); }
    this.start();
    return this.pending ??= this.rebuild();
  }

  private start(): void {
    if (this.started) { return; }
    this.started = true;
    const onDocument = (document: vscode.TextDocument): void => {
      if (document.uri.scheme === "file" && document.uri.fsPath.endsWith(".qmd")) { this.rebuildSoon.call(); }
    };
    this.subscriptions = [
      vscode.workspace.onDidSaveTextDocument(onDocument),
      ...this.deps.changes.map((event) => event(() => { this.watch(); this.rebuildSoon.call(); })),
    ];
    this.watch();
  }

  private watch(): void {
    disposeAll(this.watchers);
    this.watchers = [...new Set(this.deps.folders())].flatMap((folder) => {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), "**/*.qmd"));
      const changed = (): void => this.rebuildSoon.call();
      return [watcher, watcher.onDidCreate(changed), watcher.onDidChange(changed), watcher.onDidDelete(changed)];
    });
  }

  private async rebuild(): Promise<NoteLinkIndex> {
    const ticket = ++this.rebuildCount;
    let index: NoteLinkIndex = new Map();
    const source = this.deps.source();
    if (source) {
      try {
        index = indexNoteLinks(await collectNoteTexts(source));
      } catch (error) {
        await this.deps.logger.error(MODULE, error, { action: "rebuild" });
        index = this.built ?? index;
      }
    }
    // A slower, older rebuild must not overwrite a newer result.
    if (ticket !== this.rebuildCount) { return this.built ?? index; }
    this.built = index;
    this.changeEmitter.fire();
    return index;
  }

  dispose(): void {
    this.rebuildSoon.cancel();
    disposeAll(this.watchers);
    disposeAll(this.subscriptions);
    this.changeEmitter.dispose();
  }
}
