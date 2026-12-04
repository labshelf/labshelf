// Tests the warnings of the project bibliography sync.
import * as vscode from "vscode";
import { BibliographySync } from "../../../src/writing/citations/bibliographySync";
import { citationWorkspace } from "../../support/citationFixtures";

describe("BibliographySync", () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it("warns once that a cited paper left the library and labshelf.bib keeps its last entry", async () => {
    const workspace = citationWorkspace("latex");
    const update = workspace.projects.data.updateProjectBibliography as jest.Mock;
    update.mockResolvedValue({ written: false, papersWritten: false, missing: ["gone2020"], kept: ["gone2020"], mainLine: "not-needed" });
    const sync = new BibliographySync(workspace);
    await sync.update("/code/repo/main.tex");
    await sync.update("/code/repo/main.tex");
    const warn = vscode.window.showWarningMessage as jest.Mock;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("gone2020");
    expect(warn.mock.calls[0]![0]).toContain("no longer in the library");
  });
});
