// Tests the previews shown inside article tabs: switching roots, the build status and reloads reach every tab, one-off requests go to the focused tab, and the shared shown state.
import * as path from "node:path";
import * as vscode from "vscode";

import { CheckCounts } from "@labshelf/core";
import { BuildPreviews, previewVisibility } from "../../../src/writing/preview";
import { INLINE_SHOWN_KEY } from "../../../src/writing/preview/panel";
import { registerShowPreview } from "../../../src/writing/preview/synctex";
import { fakeInlineEndpoint as fakeEndpoint } from "../../support/inlinePreviewFixtures";
import { commandHandler, fakeHost, fakeProjectData, fakeProjects, readyEntry } from "../../support/writingFixtures";

describe("inline previews", () => {
  const project = readyEntry("/p/paper") as Parameters<BuildPreviews["finished"]>[0];
  const succeeded = { status: "succeeded" as const, pdf: "/p/paper/main.pdf", problems: [] };

  function setup() {
    const stored = new Map<string, unknown>();
    const state = { get: <T>(key: string) => stored.get(key) as T, update: async (key: string, value: unknown) => { stored.set(key, value); } };
    const projects = fakeProjects([project]);
    const previews = new BuildPreviews({ projects, checkCounts: new CheckCounts(), host: fakeHost(), paths: path, uriOf: (target: string) => vscode.Uri.file(target), data: fakeProjectData(), listPapers: async () => [], highlightsOf: async () => [], extensionUri: vscode.Uri.file("/ext"), locatePdfjs: () => null, isMac: false, buildRootOf: async (_folder: string, main: string) => main, recompile: async () => {}, setEngine: async () => {}, fixes: () => undefined, state });
    return { previews, stored, projects };
  }

  beforeEach(() => { jest.clearAllMocks(); jest.spyOn(Date, "now").mockReturnValue(5000); });
  afterEach(() => jest.restoreAllMocks());

  it("switches every attached tab to another root's PDF", () => {
    const { previews } = setup();
    const endpoint = fakeEndpoint();
    previews.attachInline("/p/paper", endpoint, "main.tex");
    previews.showRoot(project, "main.tex", "/p/paper/main.pdf");
    expect(endpoint.showDocument).not.toHaveBeenCalled();
    previews.showRoot(project, "chapter.tex", "/p/paper/chapter.pdf");
    expect(endpoint.showDocument).toHaveBeenCalledWith(expect.objectContaining({ fsPath: "/p/paper/chapter.pdf" }), "chapter.pdf");
    expect(previews.hasPreview("/p/paper")).toBe(true);
  });

  it("does nothing for a root shown while no tab is attached", () => {
    const { previews } = setup();
    previews.showRoot(project, "main.tex", "/p/paper/main.pdf", true);
    expect(previews.hasPreview("/p/paper")).toBe(false);
  });

  it("sends the build status and reloads to every attached tab", () => {
    const { previews } = setup();
    const one = fakeEndpoint();
    const two = fakeEndpoint();
    previews.attachInline("/p/paper", one, "main.tex");
    previews.attachInline("/p/paper", two, "main.tex");
    previews.building("/p/paper", "main.tex");
    for (const endpoint of [one, two]) { expect(endpoint.controller.setBuildStatus).toHaveBeenLastCalledWith("building", 0, {}); }
    previews.finished(project, "main.tex", succeeded, "save");
    for (const endpoint of [one, two]) {
      expect(endpoint.controller.reloadDocument).toHaveBeenCalledTimes(1);
      expect(endpoint.controller.setBuildStatus).toHaveBeenLastCalledWith("succeeded", 0, { stale: false, builtAt: 5000 });
    }
  });

  it("sends a failed main build's logs to the tab focused last", async () => {
    const { previews } = setup();
    const one = fakeEndpoint();
    const two = fakeEndpoint();
    previews.attachInline("/p/paper", one, "main.tex");
    previews.attachInline("/p/paper", two, "main.tex");
    previews.focusInline(one);
    previews.finished(project, "main.tex", { status: "failed", problems: [] }, "command");
    await new Promise((resolve) => setImmediate(resolve));
    expect(one.controller.showLogs).toHaveBeenCalledWith("main.tex");
    expect(two.controller.showLogs).not.toHaveBeenCalled();
  });

  it("forgets the project's preview once the last tab detaches", () => {
    const { previews } = setup();
    const endpoint = fakeEndpoint();
    const attached = previews.attachInline("/p/paper", endpoint, "main.tex");
    attached.dispose();
    expect(previews.hasPreview("/p/paper")).toBe(false);
    previews.finished(project, "main.tex", succeeded, "command");
    expect(endpoint.controller.reloadDocument).not.toHaveBeenCalled();
  });

  it("shows hidden panes after a build asked for with the command, and leaves them hidden after a save", () => {
    const { previews } = setup();
    const endpoint = fakeEndpoint();
    previews.attachInline("/p/paper", endpoint, "main.tex");
    previews.setInlineShown(false);
    previews.finished(project, "main.tex", succeeded, "save");
    expect(endpoint.setShown).toHaveBeenLastCalledWith(false);
    previews.finished(project, "main.tex", succeeded, "command");
    expect(endpoint.setShown).toHaveBeenLastCalledWith(true);
  });

  it("shares and stores the shown state, which the eye toggles for every tab", async () => {
    const { previews, stored, projects } = setup();
    const endpoint = fakeEndpoint();
    previews.attachInline("/p/paper", endpoint, "main.tex");
    expect(endpoint.setShown).toHaveBeenLastCalledWith(true);
    expect(previewVisibility.isOpen("/p/paper")).toBe(true);
    const context = { subscriptions: [] as vscode.Disposable[] };
    registerShowPreview({ context: context as never, projects, previews, activeSource: { current: () => ({ uri: vscode.Uri.file("/p/paper/main.tex"), line: () => 1 }) as never } });
    await commandHandler("labshelf.writing.togglePreview")();
    expect(endpoint.setShown).toHaveBeenLastCalledWith(false);
    expect(stored.get(INLINE_SHOWN_KEY)).toBe(false);
    expect(previewVisibility.isOpen("/p/paper")).toBe(false);
    await commandHandler("labshelf.writing.togglePreview")();
    expect(endpoint.setShown).toHaveBeenLastCalledWith(true);
  });
});
