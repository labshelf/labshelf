/** The editor tab that shows a source's files and the user's notes on their lines; one tab per item. */
import * as vscode from "vscode";
import {
  createNonce, createViewerController, createViewerNoteWrites, describeSourceError, formatError,
  type HostToViewer, type ILogger, type PaperNotesStore, type PaperRecord, type ViewerController, type ViewerHostPort,
} from "@labshelf/core";
import type { SourcesPort } from "../libraryUi/index.js";
import { followPaperNotes } from "../reader/index.js";
import { createTabIcon, hasBundleFile, renderBundleMissingHtml, renderHtmlShell, webviewChunksDir } from "../ui/index.js";
import { createItemPort } from "./itemPort.js";

const LOG_MODULE = "sourceViewer";

export interface SourceViewerDeps {
  extensionUri: vscode.Uri;
  sources: SourcesPort;
  notes: PaperNotesStore;
  /** The open library's items. */
  records(): Promise<PaperRecord[]>;
  logger: ILogger;
}

const bundleDirectory = (extensionUri: vscode.Uri): vscode.Uri => vscode.Uri.joinPath(extensionUri, "dist", "sourceViewer");

async function viewerHtml(webview: vscode.Webview, extensionUri: vscode.Uri): Promise<string> {
  const dir = bundleDirectory(extensionUri);
  const script = vscode.Uri.joinPath(dir, "sourceViewer.js");
  if (!(await hasBundleFile(script))) {
    return renderBundleMissingHtml({ title: "Source", heading: "Source viewer bundle not built", file: "dist/sourceViewer/sourceViewer.js", reopen: "the source" });
  }
  return renderHtmlShell({
    nonce: createNonce(), cspSource: webview.cspSource, title: "Source",
    stylesheetUrl: webview.asWebviewUri(vscode.Uri.joinPath(dir, "sourceViewer.css")).toString(), scriptUrl: webview.asWebviewUri(script).toString(),
  });
}

/** The open tabs. The folder of an item names its tab, since another library may hold the same id. */
export class SourceViewers implements vscode.Disposable {
  private readonly open = new Map<string, { panel: vscode.WebviewPanel; controller: ViewerController }>();

  /** Shows the item in its tab, at `file` when given; a tab that is open is brought to the front. */
  async show(deps: SourceViewerDeps, item: PaperRecord, file?: string): Promise<void> {
    const shown = this.open.get(item.path);
    if (shown) {
      shown.panel.reveal();
      if (file !== undefined) { await shown.controller.showFile(file); }
      return;
    }
    const records = await deps.records();
    // Reading the records let another request open the same item.
    if (this.open.has(item.path)) { await this.show(deps, item, file); return; }
    const panel = vscode.window.createWebviewPanel("labshelfSource", item.title, vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [bundleDirectory(deps.extensionUri), webviewChunksDir(deps.extensionUri)],
    });
    panel.iconPath = createTabIcon(deps.extensionUri);
    const controller = createViewerController({
      port: this.hostPort(deps, item, records), post: (message: HostToViewer) => { void panel.webview.postMessage(message); }, ...(file !== undefined && { startPath: file }),
    });
    this.open.set(item.path, { panel, controller });
    const subscriptions = [
      panel.webview.onDidReceiveMessage((raw: unknown) => { void controller.handle(raw); }),
      followPaperNotes(item.path, () => { void controller.refreshNotes(); }),
    ];
    panel.onDidDispose(() => {
      this.open.delete(item.path);
      controller.dispose();
      for (const subscription of subscriptions) { subscription.dispose(); }
    });
    panel.webview.html = await viewerHtml(panel.webview, deps.extensionUri);
  }

  private hostPort(deps: SourceViewerDeps, item: PaperRecord, records: readonly PaperRecord[]): ViewerHostPort {
    const { sources, notes, logger } = deps;
    const findItem = async (id: string): Promise<PaperRecord | undefined> => (await deps.records()).find((record) => record.id === id);
    return {
      ...createItemPort(sources, item, records, () => notes.read(item.id)),
      notes: createViewerNoteWrites(notes, item.id),
      async otherVersion(id) {
        const other = await findItem(id);
        return other && createItemPort(sources, other, records, () => notes.read(other.id));
      },
      checkForUpdate: () => sources.checkForUpdate(item),
      fetchSnapshot: (signal) => sources.fetchSnapshot(item, signal),
      copyText: async (text) => { await vscode.env.clipboard.writeText(text); },
      // VS Code itself asks before it opens a site the user has not trusted.
      openLink: async (url) => { await vscode.env.openExternal(vscode.Uri.parse(url, true)); },
      openVersion: async (id) => {
        const other = await findItem(id);
        if (!other) { throw new Error("This version is not in the library any more."); }
        await this.show(deps, other);
      },
      report(action, error) {
        void logger.error(LOG_MODULE, error, { action, id: item.id });
        void vscode.window.showErrorMessage(`LabShelf: ${describeSourceError("failed", formatError(error))}`);
      },
    };
  }

  dispose(): void {
    for (const { panel } of [...this.open.values()]) { panel.dispose(); }
  }
}
