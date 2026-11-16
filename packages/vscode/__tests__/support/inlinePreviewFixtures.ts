// Stands in for the LabShelf editor's article tab: a fake inline preview endpoint that the build-preview tests attach to BuildPreviews.
import * as path from "node:path";
import type * as vscode from "vscode";

import type { ReaderSource } from "../../src/reader/index.js";
import type { BuildPreviews, InlinePreviewEndpoint } from "../../src/writing/preview/index.js";
import type { ReadyProject } from "../../src/writing/projects/index.js";

/** An article tab's preview whose reader calls and pane calls are mocks. */
export function fakeInlineEndpoint() {
  const controller = { setBuildStatus: jest.fn(), reloadDocument: jest.fn(), setPreviewRoots: jest.fn(), revealPoint: jest.fn(), showLogs: jest.fn(), setDocumentMap: jest.fn() };
  return { controller, showDocument: jest.fn(), setShown: jest.fn() } satisfies InlinePreviewEndpoint;
}

/** One article tab of a project: `show` attaches it on its first call and then switches the project to the root, `close` detaches it, `source` is what the tab's reader starts from. */
export function inlineTab(previews: Pick<BuildPreviews, "attachInline" | "showRoot" | "prepareInline">, project: ReadyProject) {
  const endpoint = fakeInlineEndpoint();
  let attached: vscode.Disposable | undefined;
  return {
    endpoint,
    controller: endpoint.controller,
    show(root: string, pdf: string): void {
      attached ??= previews.attachInline(project.folder, endpoint, root);
      previews.showRoot(project, root, pdf);
    },
    close(): void {
      attached?.dispose();
      attached = undefined;
    },
    async source(): Promise<ReaderSource> {
      const start = await previews.prepareInline(project, path.join(project.folder, project.main ?? "main.tex"));
      if (!start) { throw new Error("The project has no inline preview to start"); }
      return start.source;
    },
  };
}
