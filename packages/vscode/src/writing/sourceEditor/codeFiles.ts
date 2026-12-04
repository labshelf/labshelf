// The feeds that tell the LabShelf editor's open panels that a code file their listings or a note their equations may link to changed; reading a code file is codeSource.ts.
// CONTRACT: documents/contracts/library-format.md#code-listings
import * as vscode from "vscode";

import { CODE_FILE_GLOB, createDebouncer } from "@labshelf/core";
import { isCodeFile } from "../codeSource.js";

/** The changes of a burst of saves and disk writes reach the panels once, this long after the last. */
const FILE_CHANGE_DELAY_MS = 300;

/** Tells its listeners, debounced, that a file of one kind was saved or changed on disk; one watcher serves every panel and runs only while one listens. */
export interface FileChangeFeed {
  subscribe(listener: () => void): vscode.Disposable;
}

/** Code files, for the listings copied from them. */
export function createCodeChangeFeed(): FileChangeFeed {
  return createFileChangeFeed(CODE_FILE_GLOB, isCodeFile);
}

/** Notes (.qmd), for the equations copied from them. A paper's notes outside the workspace are seen only when saved here; the page also reads the notes again when it is shown. */
export function createNoteChangeFeed(): FileChangeFeed {
  return createFileChangeFeed("**/*.qmd", (path) => path.endsWith(".qmd"));
}

function createFileChangeFeed(glob: string, matches: (path: string) => boolean): FileChangeFeed {
  const listeners = new Set<() => void>();
  let watching: vscode.Disposable | undefined;
  const notify = createDebouncer(() => { for (const listener of [...listeners]) { listener(); } }, FILE_CHANGE_DELAY_MS);
  const onUri = (uri: vscode.Uri): void => { if (matches(uri.path)) { notify.call(); } };
  const start = (): vscode.Disposable => {
    const watcher = vscode.workspace.createFileSystemWatcher(glob);
    return vscode.Disposable.from(
      watcher, watcher.onDidChange(onUri), watcher.onDidCreate(onUri), watcher.onDidDelete(onUri),
      vscode.workspace.onDidSaveTextDocument((document) => onUri(document.uri)),
    );
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      watching ??= start();
      return new vscode.Disposable(() => {
        listeners.delete(listener);
        if (listeners.size > 0) { return; }
        notify.cancel();
        watching?.dispose();
        watching = undefined;
      });
    },
  };
}
