// Tests which code files a project lists for Insert Code: its own workspace folder's, never those of another project open in the window.
import * as vscode from "vscode";

import { listWorkspaceCodeFiles } from "../../src/writing/codeSource";

const workspace = vscode.workspace as unknown as { workspaceFolders: unknown; findFiles: jest.Mock };

describe("listWorkspaceCodeFiles", () => {
  const files: Record<string, string[]> = {
    "/ws/pendulum-review": ["/ws/pendulum-review/code/simulate.py", "/ws/pendulum-review/main/analysis.R"],
    "/projects/pendulo-typst": ["/projects/pendulo-typst/code/sim.py"],
  };

  beforeEach(() => {
    workspace.workspaceFolders = [{ uri: vscode.Uri.file("/ws/pendulum-review"), name: "pendulum-review", index: 0 }];
    workspace.findFiles = jest.fn(async (pattern: vscode.RelativePattern) => (files[(pattern.base as unknown as vscode.Uri).fsPath] ?? []).map((path) => vscode.Uri.file(path)));
  });

  afterEach(() => { workspace.workspaceFolders = undefined; });

  it("lists only the project's own code when the project lies outside the open folder", async () => {
    expect(await listWorkspaceCodeFiles(vscode.Uri.file("/projects/pendulo-typst"))).toEqual(["code/sim.py"]);
  });

  it("lists the code beside a project inside the open folder, its own files first", async () => {
    expect(await listWorkspaceCodeFiles(vscode.Uri.file("/ws/pendulum-review/main"))).toEqual(["analysis.R", "../code/simulate.py"]);
  });
});
