// Tests the preview of a Typst project: whether one is open, and that source links explain they are LaTeX-only.
import * as path from "node:path";
import * as vscode from "vscode";

import { CheckCounts } from "@labshelf/core";
import { BuildPreviews } from "../../../src/writing/preview";
import { inlineTab } from "../../support/inlinePreviewFixtures";
import { fakeHost, fakeProjects, fakeProjectData, readyEntry } from "../../support/writingFixtures";


type Project = Parameters<BuildPreviews["finished"]>[0];
const typst = readyEntry("/p/typ", { main: "main.typ", settings: { id: "typ", format: "typst" } }) as Project;
const message = vscode.window.showInformationMessage as jest.Mock;
const TYPST_MESSAGE = expect.stringContaining("works in LaTeX projects");

function setup() {
  const host = fakeHost();
  const previews = new BuildPreviews({ host, paths: path, uriOf: (target: string) => vscode.Uri.file(target), data: fakeProjectData(), listPapers: async () => [], highlightsOf: async () => [], extensionUri: vscode.Uri.file("/ext"), locatePdfjs: () => null, isMac: false, buildRootOf: async (_folder: string, main: string) => main, recompile: async () => {}, projects: fakeProjects(), checkCounts: new CheckCounts(), setEngine: async () => {}, fixes: () => undefined });
  const tab = inlineTab(previews, typst);
  return { previews, controller: tab.controller, host, tab, close: () => tab.close(), ports: async () => (await tab.source()).preview! };
}

beforeEach(() => jest.clearAllMocks());

describe("BuildPreviews.hasPreview", () => {
  it("is true after the preview is shown and false before it and after it is closed", () => {
    const { previews, close, tab } = setup();
    expect(previews.hasPreview("/p/typ")).toBe(false);
    tab.show("main.typ", "/cache/typ/main.pdf");
    expect(previews.hasPreview("/p/typ")).toBe(true);
    expect(previews.hasPreview("/p/other")).toBe(false);
    close();
    expect(previews.hasPreview("/p/typ")).toBe(false);
  });
});

describe("Typst preview source links", () => {
  it("explains on a double-click that source links are LaTeX-only", async () => {
    const { ports, host, tab } = setup();
    tab.show("main.typ", "/cache/typ/main.pdf");
    await (await ports()).showSource({ page: 1, x: 10, y: 10 });
    expect(message).toHaveBeenCalledWith(TYPST_MESSAGE);
    expect(vscode.window.showTextDocument).not.toHaveBeenCalled();
    expect(host.session.logger.log).not.toHaveBeenCalledWith("WARN", expect.anything(), "No SyncTeX data for the preview", expect.anything());
  });

  it("explains in Show in Preview that source links are LaTeX-only, and reveals nothing", async () => {
    const { previews, controller, tab } = setup();
    tab.show("main.typ", "/cache/typ/main.pdf");
    await previews.revealSource(typst, "/p/typ/main.typ", 3);
    expect(message).toHaveBeenCalledWith(TYPST_MESSAGE);
    expect(controller.revealPoint).not.toHaveBeenCalled();
  });

  it("reloads the document after a build without reading SyncTeX data", async () => {
    const { previews, controller, tab } = setup();
    tab.show("main.typ", "/cache/typ/main.pdf");
    previews.finished(typst, "main.typ", { status: "succeeded", pdf: "/cache/typ/main.pdf", problems: [] }, "save");
    expect(controller.reloadDocument).toHaveBeenCalledTimes(1);
    expect(controller.setBuildStatus).toHaveBeenLastCalledWith("succeeded", 0, { stale: false, builtAt: expect.any(Number) });
  });
});

describe("Typst cites of the shown preview", () => {
  const area = { page: 1, left: 10, top: 10, right: 30, bottom: 20 };
  const cite = (key: string) => ({ key, at: { page: 1, x: 12, y: 15 } });
  const build = (cites: ReturnType<typeof cite>[]) => ({ status: "succeeded" as const, pdf: "/cache/typ/main.pdf", problems: [], cites });
  const keysAt = async (ports: () => Promise<{ lookupCitation(query: unknown): Promise<{ key: string }[]> }>) =>
    (await (await ports()).lookupCitation({ area, link: true })).map((entry) => entry.key);

  it("answers from the cites of the latest successful build, replaced by the next one", async () => {
    const { previews, ports, tab } = setup();
    tab.show("main.typ", "/cache/typ/main.pdf");
    expect(await keysAt(ports)).toEqual([]);
    previews.finished(typst, "main.typ", build([cite("a")]), "save");
    expect(await keysAt(ports)).toEqual(["a"]);
    previews.finished(typst, "main.typ", build([cite("b")]), "save");
    expect(await keysAt(ports)).toEqual(["b"]);
  });

  it("keeps the previous cites when a build fails", async () => {
    const { previews, ports, tab } = setup();
    tab.show("main.typ", "/cache/typ/main.pdf");
    previews.finished(typst, "main.typ", build([cite("a")]), "save");
    previews.finished(typst, "main.typ", { status: "failed", problems: [] }, "save");
    expect(await keysAt(ports)).toEqual(["a"]);
  });
});
