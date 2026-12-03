// Tests the inline build preview: the registry (reload after a build, failure counts, banner jump, Show Preview) and the host build status. The focus follower is in focusFollower.test.ts, the built PDF lookup in builtPdf.test.ts and SyncTeX links in synctex.test.ts.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";

import { CheckCounts } from "@labshelf/core";
import { LatexBuilds } from "../../../src/writing/build/node/builds";
import { BuildPreviews } from "../../../src/writing/preview";
import { registerShowPreview } from "../../../src/writing/preview/synctex";
import { fakeInlineEndpoint, inlineTab } from "../../support/inlinePreviewFixtures";
import { commandHandler, fakeHost, fakeProjectData, fakeProjects, openInEditor, readyEntry } from "../../support/writingFixtures";

jest.mock("../../../src/writing/build/node/toolchain", () => ({ ...jest.requireActual("../../../src/writing/build/node/toolchain"), reportToolchainMissing: jest.fn() }));

describe("preview registry", () => {
  const project = readyEntry("/p/paper") as Parameters<BuildPreviews["finished"]>[0];
  type Finished = Parameters<BuildPreviews["finished"]>[2];
  const failed: Extract<Finished, { status: "failed" }> = { status: "failed", problems: [
    { severity: "warning", message: "w", file: "/p/paper/w.tex", line: 1 },
    { severity: "error", message: "e1", file: "/p/paper/main.tex", line: 7 },
    { severity: "error", message: "e2", file: "/p/paper/other.tex" },
  ] };
  const succeeded: Finished = { status: "succeeded", pdf: "/p/paper/main.pdf", problems: [] };

  function setup() {
    const host = fakeHost();
    const counts = new CheckCounts();
    const projects = fakeProjects([project]);
    const previews = new BuildPreviews({ projects, checkCounts: counts, host, paths: path, uriOf: (target: string) => vscode.Uri.file(target), data: fakeProjectData(), listPapers: async () => [], highlightsOf: async () => [], extensionUri: vscode.Uri.file("/ext"), locatePdfjs: () => null, isMac: false, buildRootOf: async (_folder: string, main: string) => main, recompile: async () => {}, setEngine: async () => {}, fixes: () => undefined });
    const tab = inlineTab(previews, project);
    return { previews, controller: tab.controller, tab, host, counts, projects, close: () => tab.close() };
  }

  beforeEach(() => { jest.clearAllMocks(); jest.spyOn(Date, "now").mockReturnValue(5000); });
  afterEach(() => jest.restoreAllMocks());

  describe("BuildPreviews", () => {
    it("reloads an open preview and reports success", () => {
      const { previews, controller, tab } = setup();
      tab.show("main.tex", "/p/paper/main.pdf");
      previews.building("/p/paper", "main.tex");
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("building", 0, {});
      previews.finished(project, "main.tex", succeeded, "save");
      expect(controller.reloadDocument).toHaveBeenCalledTimes(1);
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("succeeded", 0, { stale: false, builtAt: 5000 });
    });

    it("reloads no preview after its last tab closed", () => {
      const { previews, controller, close, tab } = setup();
      tab.show("main.tex", "/p/paper/main.pdf");
      close();
      previews.finished(project, "main.tex", succeeded, "save");
      expect(controller.reloadDocument).not.toHaveBeenCalled();
      expect(previews.hasPreview("/p/paper")).toBe(false);
    });

    it("reports a failed build with its error count and keeps the document", () => {
      const { previews, controller, tab } = setup();
      tab.show("main.tex", "/p/paper/main.pdf");
      previews.finished(project, "main.tex", failed, "save");
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 2, {});
      expect(controller.reloadDocument).not.toHaveBeenCalled();
    });

    it("shows the last failed or running build in a preview opened afterwards, and nothing after a success", () => {
      const { previews, controller, tab } = setup();
      previews.finished(project, "main.tex", failed, "save");
      tab.show("main.tex", "/p/paper/main.pdf");
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 2, {});
      previews.building("/p/paper", "main.tex");
      previews.finished(project, "main.tex", succeeded, "save");
      controller.setBuildStatus.mockClear();
      tab.show("main.tex", "/p/paper/main.pdf");
      expect(controller.setBuildStatus).not.toHaveBeenCalled();
    });

    it("keeps the problems of each root: a root's success does not erase another root's failure", async () => {
      const { previews, controller, host, tab } = setup();
      const chapterFailure: Finished = { status: "failed", problems: [{ severity: "error", message: "in b", file: "/p/paper/b/main.tex", line: 4 }] };
      previews.finished(project, "main.tex", failed, "save");
      previews.finished(project, "b/main.tex", chapterFailure, "save");
      previews.finished(project, "b/main.tex", succeeded, "save");
      tab.show("main.tex", "/p/paper/main.pdf");
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 2, {});
      (vscode.window as unknown as { visibleTextEditors: unknown[] }).visibleTextEditors = [{ viewColumn: 1 }];
      const source = await tab.source();
      // The attached tab loads the document map, which may warn about SyncTeX data; only opening the problem is checked here.
      await new Promise((resolve) => setImmediate(resolve));
      (host.session.logger.log as jest.Mock).mockClear();
      await source.preview!.openProblem("main.tex", 1);
      expect((vscode.window.showTextDocument as jest.Mock).mock.calls[0][0].fsPath).toBe("/p/paper/main.tex");
      expect(host.session.logger.log).not.toHaveBeenCalledWith("WARN", "writing/preview", expect.any(String), expect.anything());
    });

  });

  describe("BuildPreviews roots", () => {
    it("sends the roots again with the finding count when a check records one", async () => {
      const { controller, counts, tab } = setup();
      // Publishing reads the roots' files from disk, so the test waits for each send rather than a fixed tick.
      const sent = async (count: number): Promise<void> => {
        for (let i = 0; i < 200 && controller.setPreviewRoots.mock.calls.length < count; i++) { await new Promise((resolve) => setTimeout(resolve, 5)); }
      };
      tab.show("main.tex", "/p/paper/main.pdf");
      await sent(1);
      const before = controller.setPreviewRoots.mock.calls.length;
      counts.record("/p/paper", 3);
      await sent(before + 1);
      await new Promise((resolve) => setImmediate(resolve));
      expect(controller.setPreviewRoots).toHaveBeenCalledTimes(before + 1);
      expect(controller.setPreviewRoots.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ checks: 3 }));
    });
  });

  describe("BuildPreviews with several roots", () => {
    const chapterPdf = "/p/paper/b/main.pdf";
    const chapterFailure: Finished = { status: "failed", problems: [{ severity: "error", message: "in b", file: "/p/paper/b/main.tex", line: 4 }] };
    const chapterSucceeded: Finished = { status: "succeeded", pdf: chapterPdf, problems: [] };

    it("shows another root's PDF in the open tab", () => {
      const { controller, tab } = setup();
      tab.show("main.tex", "/p/paper/main.pdf");
      tab.show("b/main.tex", chapterPdf);
      expect(tab.endpoint.showDocument).toHaveBeenCalledWith(expect.objectContaining({ fsPath: chapterPdf }), "main.pdf");
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("succeeded", 0, {});
    });

    it("switches the open tab to a root whose build was started by focus", async () => {
      const { previews, tab, projects } = setup();
      // The root's text comes from the fake, not a disk read, so the deck check settles before the timer below.
      jest.spyOn(projects.fs, "readText").mockResolvedValue("\\section{B}\n");
      tab.show("main.tex", "/p/paper/main.pdf");
      previews.finished(project, "b/main.tex", chapterSucceeded, "save");
      expect(tab.endpoint.showDocument).not.toHaveBeenCalled();
      previews.finished(project, "b/main.tex", chapterSucceeded, "focus");
      // The switch waits for the root's text, which tells a talk or poster (shown by its own workspace) from a chapter.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(tab.endpoint.showDocument).toHaveBeenCalledWith(expect.objectContaining({ fsPath: chapterPdf }), "main.pdf");
    });

    it("replays the shown root's failed build when switching to it", () => {
      const { previews, controller, tab } = setup();
      previews.finished(project, "b/main.tex", chapterFailure, "save");
      tab.show("main.tex", "/p/paper/main.pdf");
      tab.show("b/main.tex", chapterPdf);
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 1, {});
    });

    it("reloads on a build of the shown root only", () => {
      const { previews, controller, tab } = setup();
      tab.show("main.tex", "/p/paper/main.pdf");
      tab.show("b/main.tex", chapterPdf);
      previews.finished(project, "main.tex", succeeded, "save");
      expect(controller.reloadDocument).not.toHaveBeenCalled();
      previews.finished(project, "b/main.tex", chapterSucceeded, "save");
      expect(controller.reloadDocument).toHaveBeenCalledTimes(1);
    });

  });

  describe("BuildPreviews staleness", () => {
    const edit = (file: string) => (vscode.workspace as unknown as { _fireTextDocumentChange(event: unknown): void })
      ._fireTextDocumentChange({ document: { uri: { scheme: "file", fsPath: file } }, contentChanges: [{}] });

    it("sends when the shown root was built and that it is stale after a source edit", () => {
      const { previews, controller, tab } = setup();
      tab.show("main.tex", "/p/paper/main.pdf");
      previews.building("/p/paper", "main.tex");
      previews.finished(project, "main.tex", succeeded, "save");
      controller.setBuildStatus.mockClear();
      edit("/p/paper/main.tex");
      edit("/p/paper/main.tex");
      expect(controller.setBuildStatus).toHaveBeenCalledTimes(1);
      expect(controller.setBuildStatus).toHaveBeenCalledWith("succeeded", 0, { stale: true, builtAt: 5000 });
      previews.dispose();
    });

    it("does not resend for a root the preview does not show or for an edit without content changes", () => {
      const { previews, controller, tab } = setup();
      tab.show("main.tex", "/p/paper/main.pdf");
      previews.building("/p/paper", "b/main.tex");
      previews.finished(project, "b/main.tex", succeeded, "save");
      controller.setBuildStatus.mockClear();
      edit("/p/paper/b/main.tex");
      expect(controller.setBuildStatus).not.toHaveBeenCalled();
      (vscode.workspace as unknown as { _fireTextDocumentChange(event: unknown): void })
        ._fireTextDocumentChange({ document: { uri: { scheme: "file", fsPath: "/p/paper/main.tex" } }, contentChanges: [] });
      expect(controller.setBuildStatus).not.toHaveBeenCalled();
      previews.dispose();
    });

    it("keeps the stale mark on the status shown while a rebuild runs and replays it when the preview reopens", () => {
      const { previews, controller, close, tab } = setup();
      tab.show("main.tex", "/p/paper/main.pdf");
      previews.building("/p/paper", "main.tex");
      previews.finished(project, "main.tex", succeeded, "save");
      edit("/p/paper/main.tex");
      previews.building("/p/paper", "main.tex");
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("building", 0, { stale: true, builtAt: 5000 });
      previews.finished(project, "main.tex", failed, "save");
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 2, { stale: true, builtAt: 5000 });
      close();
      tab.show("main.tex", "/p/paper/main.pdf");
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 2, { stale: true, builtAt: 5000 });
      previews.dispose();
    });

    it("resends a build that could not run, not success, after a source edit, until a build starts", () => {
      const { previews, controller, tab } = setup();
      tab.show("main.tex", "/p/paper/main.pdf");
      previews.finished(project, "main.tex", succeeded, "save");
      previews.couldNotBuild("/p/paper", "LaTeX is not installed.");
      edit("/p/paper/main.tex");
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 0, { detail: "LaTeX is not installed." });
      previews.building("/p/paper", "main.tex");
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("building", 0, { stale: true, builtAt: 5000 });
      previews.dispose();
    });
  });

  describe("Show Preview command", () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "labshelf-preview-")); });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    function register(entries = [readyEntry(dir, { main: "chapters/main.tex" })]) {
      const previews = { inlineShown: jest.fn(() => false), setInlineShown: jest.fn() };
      registerShowPreview({ context: { subscriptions: [] } as never, projects: fakeProjects(entries), previews });
      openInEditor(path.join(dir, "chapters/intro.tex"));
      return previews;
    }

    it("shows the article tabs' panes when the main file has a built PDF", async () => {
      fs.mkdirSync(path.join(dir, "chapters"));
      fs.writeFileSync(path.join(dir, "chapters/main.pdf"), "%PDF");
      const previews = register();
      await commandHandler("labshelf.writing.showPreview")();
      expect(previews.setInlineShown).toHaveBeenCalledWith(true);
      expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
    });

    it("runs the build command when the PDF does not exist", async () => {
      (vscode.workspace.fs.stat as jest.Mock).mockRejectedValueOnce(Object.assign(new Error("FileNotFound"), { code: "FileNotFound" }));
      const previews = register();
      await commandHandler("labshelf.writing.showPreview")();
      expect(previews.setInlineShown).not.toHaveBeenCalled();
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith("labshelf.writing.build");
    });
  });
});

describe("host build status", () => {
  const stat = vscode.workspace.fs.stat as jest.Mock;
  const failed = { status: "failed" as const, problems: [{ severity: "error" as const, message: "e", file: "/p/paper/main.tex", line: 1 }] };

  function setup(entry = readyEntry("/p/paper"), requestBuild: jest.Mock = jest.fn()) {
    const project = entry as Parameters<BuildPreviews["finished"]>[0];
    const projects = fakeProjects([entry]);
    const host = fakeHost();
    const previews = new BuildPreviews({ projects, checkCounts: new CheckCounts(), host, paths: path, uriOf: (target: string) => vscode.Uri.file(target), data: fakeProjectData(), listPapers: async () => [], highlightsOf: async () => [], extensionUri: vscode.Uri.file("/ext"), locatePdfjs: () => null, isMac: false, buildRootOf: async (_folder: string, main: string) => main, recompile: async () => {}, setEngine: async () => {}, fixes: () => undefined, requestBuild });
    const endpoint = fakeInlineEndpoint();
    previews.attachInline("/p/paper", endpoint, "main.tex");
    return { requestBuild, project, projects, host, previews, endpoint, controller: endpoint.controller };
  }

  /** Makes only the given paths exist; any other stat fails like VS Code's FileNotFound. */
  function existing(...paths: string[]): void {
    stat.mockImplementation(async (uri: vscode.Uri) => {
      if (paths.includes(uri.fsPath)) { return { type: vscode.FileType.File, ctime: 0, mtime: 0, size: 1 }; }
      throw Object.assign(new Error("FileNotFound"), { code: "FileNotFound" });
    });
  }

  const settle = async (ms = 60): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)); };

  beforeEach(() => { jest.clearAllMocks(); jest.spyOn(Date, "now").mockReturnValue(5000); });
  afterEach(() => {
    jest.restoreAllMocks();
    stat.mockImplementation(async () => ({ type: vscode.FileType.File, ctime: 0, mtime: 0, size: 0 }));
  });

  describe("attaching an inline preview", () => {
    it("hs-b starts exactly one focus build when the preview attaches to a never-built root", async () => {
      existing();
      const { requestBuild } = setup();
      await settle();
      expect(requestBuild).toHaveBeenCalledTimes(1);
      expect(requestBuild).toHaveBeenCalledWith("/p/paper", "main.tex", "focus");
    });

    it("hs-b starts no build when the preview attaches to a root that has a PDF", async () => {
      existing("/p/paper/main.pdf");
      const { requestBuild } = setup();
      await settle();
      expect(requestBuild).not.toHaveBeenCalled();
    });

    it("hs-b starts no build when a build of the root is already running", async () => {
      existing();
      const { previews, requestBuild } = setup();
      await settle();
      requestBuild.mockClear();
      previews.building("/p/paper", "b/main.tex");
      previews.attachInline("/p/paper", fakeInlineEndpoint(), "b/main.tex");
      await settle();
      expect(requestBuild).not.toHaveBeenCalledWith("/p/paper", "b/main.tex", "focus");
    });

    it("hs-b starts no build when the root's last build is recorded", async () => {
      existing();
      const { previews, project, requestBuild } = setup();
      await settle();
      requestBuild.mockClear();
      previews.finished(project, "c/main.tex", failed, "save");
      previews.attachInline("/p/paper", fakeInlineEndpoint(), "c/main.tex");
      await settle();
      expect(requestBuild).not.toHaveBeenCalledWith("/p/paper", "c/main.tex", "focus");
    });
  });

  describe("builds that end without previews.finished", () => {
    type Answer = Record<string, unknown> | Error;

    function setupBuilds(entry = readyEntry("/p/paper"), answer: Answer = { status: "toolchain-missing" }) {
      const built = setup(entry);
      const queue = {
        request: jest.fn(async () => {
          if (answer instanceof Error) { throw answer; }
          return answer;
        }),
        cancelAll: jest.fn(),
      };
      const builds = new LatexBuilds({ host: built.host, projects: built.projects as never, queue: queue as never, diagnostics: { publish: jest.fn() }, previews: built.previews });
      return { ...built, builds };
    }

    it("hs-a sends failed with no errors and the LaTeX-not-installed detail when the toolchain is missing", async () => {
      const { builds, controller } = setupBuilds();
      await builds.request("/p/paper", "main.tex", "command");
      await settle(0);
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 0, expect.objectContaining({ detail: "LaTeX is not installed. Install it from the Templates view or the notification." }));
    });

    it("hs-a sends the toolchain-missing status to every attached inline preview of the project", async () => {
      const { builds, previews, controller } = setupBuilds();
      const other = fakeInlineEndpoint();
      previews.attachInline("/p/paper", other, "main.tex");
      await builds.request("/p/paper", "main.tex", "focus");
      await settle(0);
      for (const target of [controller, other.controller]) {
        expect(target.setBuildStatus).toHaveBeenLastCalledWith("failed", 0, expect.objectContaining({ detail: expect.stringContaining("LaTeX is not installed") }));
      }
    });

    it("hs-a sends failed with the no-main-file detail when the queue reports no main file", async () => {
      const { builds, controller } = setupBuilds(readyEntry("/p/paper"), { status: "no-main" });
      await builds.request("/p/paper", "main.tex", "command");
      await settle(0);
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 0, expect.objectContaining({ detail: "This project has no main file to compile." }));
    });

    it("hs-a sends failed with the no-main-file detail when the project has no main file", async () => {
      const { builds, controller } = setupBuilds(readyEntry("/p/paper", { main: undefined }));
      await builds.request("/p/paper", "main.tex", "command");
      await settle(0);
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 0, expect.objectContaining({ detail: "This project has no main file to compile." }));
    });

    it("hs-a sends failed with the error's text when the build throws", async () => {
      const { builds, controller } = setupBuilds(readyEntry("/p/paper"), new Error("boom in the queue"));
      await builds.request("/p/paper", "main.tex", "command");
      await settle(0);
      expect(controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 0, expect.objectContaining({ detail: expect.stringContaining("boom in the queue") }));
    });

    it("starts no first build again after one that could not run, and a preview attached later shows why", async () => {
      existing();
      const { builds, previews, requestBuild, endpoint } = setupBuilds();
      await settle();
      await builds.request("/p/paper", "main.tex", "focus");
      requestBuild.mockClear();
      // The tab switches away and back: its preview detaches and attaches again, with another tab of the project.
      previews.attachInline("/p/paper", endpoint, "main.tex").dispose();
      const later = fakeInlineEndpoint();
      previews.attachInline("/p/paper", later, "main.tex");
      await settle();
      expect(requestBuild).not.toHaveBeenCalled();
      expect(later.controller.setBuildStatus).toHaveBeenLastCalledWith("failed", 0, { detail: expect.stringContaining("LaTeX is not installed") });
    });

    it("hs-d sends no failed status for a cancelled build", async () => {
      const { builds, controller } = setupBuilds(readyEntry("/p/paper"), { status: "cancelled" });
      await builds.request("/p/paper", "main.tex", "command");
      await settle();
      expect(controller.setBuildStatus).not.toHaveBeenCalledWith("failed", expect.anything(), expect.anything());
    });

    it("hs-d sends no status at all for a cancelled build of an attached preview", async () => {
      const { builds, controller } = setupBuilds(readyEntry("/p/paper"), { status: "cancelled" });
      await builds.request("/p/paper", "main.tex", "save");
      await settle();
      expect(controller.setBuildStatus).not.toHaveBeenCalled();
    });
  });

  describe("a failed build with no PDF", () => {
    it("hs-c sends showLogs for the root when a save build fails and the root has no PDF", async () => {
      existing();
      const { previews, project, controller } = setup();
      previews.finished(project, "main.tex", failed, "save");
      await settle();
      expect(controller.showLogs).toHaveBeenCalledTimes(1);
      expect(controller.showLogs).toHaveBeenCalledWith("main.tex");
    });

    it("hs-c sends showLogs for the root when a focus build fails and the root has no PDF", async () => {
      existing("/p/paper/main.pdf");
      const { previews, project, controller } = setup();
      previews.finished(project, "b/main.tex", failed, "focus");
      await settle();
      expect(controller.showLogs).toHaveBeenCalledWith("b/main.tex");
    });

    it("hs-c does not send showLogs when a save build fails and the root has a PDF", async () => {
      existing("/p/paper/main.pdf");
      const { previews, project, controller } = setup();
      previews.finished(project, "main.tex", failed, "save");
      await settle();
      expect(controller.showLogs).not.toHaveBeenCalled();
    });

    it("hs-c does not send showLogs when a focus build fails and the root has a PDF", async () => {
      existing("/p/paper/main.pdf", "/p/paper/b/main.pdf");
      const { previews, project, controller } = setup();
      previews.finished(project, "b/main.tex", failed, "focus");
      await settle();
      expect(controller.showLogs).not.toHaveBeenCalled();
    });

    it("hs-c does not send showLogs after a successful save build", async () => {
      existing();
      const { previews, project, controller } = setup();
      previews.finished(project, "main.tex", { status: "succeeded", pdf: "/p/paper/main.pdf", problems: [] }, "save");
      await settle();
      expect(controller.showLogs).not.toHaveBeenCalled();
    });
  });
});
