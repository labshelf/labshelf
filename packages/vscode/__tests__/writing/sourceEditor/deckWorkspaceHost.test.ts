// Spec 6.3: the VS Code deck bridge and the files of a multi-file talk: writeFile writes a project file through applyEdit, refusing a path outside the project.
// Acceptance ids: 6.3c.
import * as vscode from "vscode";

import { TALK_PDF_CHOICES, describeSourceDeck, posixPathOps } from "@labshelf/core";
import { createDeckWorkspaceBridge, provideDeckWorkspace } from "../../../src/writing/sourceEditor/deckWorkspaceHost";

const mockLayout = jest.fn(async (..._args: unknown[]) => new Uint8Array([9]));
jest.mock("@labshelf/core", () => {
  const actual = jest.requireActual("@labshelf/core");
  return { ...actual, layoutTalkPdf: (...args: unknown[]) => mockLayout(...args) };
});
jest.mock("../../../src/writing/preview/index.js", () => ({ readBuiltPdf: async () => "/proj/talk/main.pdf" }));
const mockOpenSourceAt = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock("../../../src/writing/openSourceAt.js", () => ({ openSourceAt: (...args: unknown[]) => mockOpenSourceAt(...args) }));

const project = { kind: "ready", folder: "/proj", main: "talk/main.tex", settings: {} };
const document = { uri: vscode.Uri.file("/proj/talk/main.tex"), getText: () => "" } as unknown as vscode.TextDocument;
let disposable: vscode.Disposable;

beforeEach(() => {
  jest.clearAllMocks();
  (vscode.workspace as unknown as { textDocuments: unknown[] }).textDocuments = [];
  disposable = provideDeckWorkspace({ projects: { list: () => [project], paths: posixPathOps, data: {}, fs: {} } as never, logger: { log: jest.fn(), error: jest.fn() } as never, recompile: jest.fn() });
});
afterEach(() => disposable.dispose());

const bridge = () => createDeckWorkspaceBridge(document, { log: jest.fn(), error: jest.fn() } as never);

describe("deckOpenFile", () => {
  it("B15.3 opens the included file at its line in the group beside the talk, taking the focus", async () => {
    await bridge().handle("deckOpenFile", { path: "talk/part.tex", line: 7 });
    expect(mockOpenSourceAt).toHaveBeenCalledTimes(1);
    const [uri, line, options] = mockOpenSourceAt.mock.calls[0]! as [vscode.Uri, number, unknown];
    expect(uri.fsPath).toBe("/proj/talk/part.tex");
    expect(line).toBe(7);
    expect(options).toEqual({ viewColumn: vscode.ViewColumn.Beside });
  });

  it("B15.3 refuses a path outside the project", async () => {
    await expect(bridge().handle("deckOpenFile", { path: "../etc/passwd", line: 1 })).rejects.toThrow("outside the project");
    expect(mockOpenSourceAt).not.toHaveBeenCalled();
  });
});

describe("deckPresent", () => {
  it("B17.2 runs the Present command on the talk, starting at the page selected in the workspace", async () => {
    await bridge().handle("deckPresent", { page: 3 });
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("labshelf.decks.present", document.uri, { slide: 2 });
  });
});

describe("writeFile", () => {
  it("6.3c replaces an open document's whole text through applyEdit and saves it", async () => {
    const save = jest.fn(async () => true);
    const open = { uri: vscode.Uri.file("/proj/talk/part.tex"), getText: () => "old text", positionAt: (offset: number) => new vscode.Position(0, offset), save };
    (vscode.workspace as unknown as { textDocuments: unknown[] }).textDocuments = [open];
    await bridge().handle("writeFile", { path: "talk/part.tex", text: "new text" });
    const edit = (vscode.workspace.applyEdit as jest.Mock).mock.calls[0]![0] as { replacements: Array<{ uri: vscode.Uri; text: string; range: vscode.Range }> };
    expect(edit.replacements).toHaveLength(1);
    expect(edit.replacements[0]!.uri.fsPath).toBe("/proj/talk/part.tex");
    expect(edit.replacements[0]!.text).toBe("new text");
    expect(edit.replacements[0]!.range.end.character).toBe("old text".length);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("6.3c refuses a path outside the project", async () => {
    await expect(bridge().handle("writeFile", { path: "../etc/passwd", text: "x" })).rejects.toThrow("outside the project");
    await expect(bridge().handle("writeFile", { path: "/etc/passwd", text: "x" })).rejects.toThrow("outside the project");
    expect(vscode.workspace.applyEdit).not.toHaveBeenCalled();
  });
});

// Spec 7.1: the host reports the cursor of another file of the deck's project, so Split selects the slide under it. Acceptance id: 7.1d.
describe("deckCursor", () => {
  type SelectionEvent = { textEditor: { document: { uri: vscode.Uri } }; selections: Array<{ active: { line: number } }> };
  const move = (path: string, line: number): void => {
    const handler = (vscode.window.onDidChangeTextEditorSelection as jest.Mock).mock.calls.at(-1)![0] as (event: SelectionEvent) => void;
    handler({ textEditor: { document: { uri: vscode.Uri.file(path) } }, selections: [{ active: { line } }] });
  };

  it("7.1d posts the project path and 1-based line of a selection in an included file", () => {
    const post = jest.fn();
    const watching = bridge().watch(post);
    move("/proj/talk/part.tex", 6);
    expect(post).toHaveBeenCalledWith({ type: "deckCursor", path: "talk/part.tex", line: 7 });
    watching.dispose();
  });

  it("7.1d posts nothing for the deck's own document or a file outside the project", () => {
    const post = jest.fn();
    const watching = bridge().watch(post);
    move("/proj/talk/main.tex", 2);
    move("/elsewhere/notes.tex", 2);
    expect(post.mock.calls.filter(([message]) => (message as { type: string }).type === "deckCursor")).toEqual([]);
    watching.dispose();
  });
});

// Spec 7.3: an image dropped from the Explorer resolves, relative to the deck's folder, when it is inside the project. Acceptance id: 7.3d.
describe("deckDropImage", () => {
  it("7.3d resolves a file uri inside the project relative to the deck's folder", async () => {
    expect(await bridge().handle("deckDropImage", { uris: ["file:///proj/figures/plot.png"] })).toBe("../figures/plot.png");
  });

  it("7.3d, B16.2 refuses a file that is not an image LaTeX includes, with a warning", async () => {
    expect(await bridge().handle("deckDropImage", { uris: ["file:///proj/notes.txt"] })).toBeNull();
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith("LaTeX cannot include notes.txt: use PNG, JPG, JPEG, PDF or EPS.");
    expect(await bridge().handle("deckDropImage", { uris: ["file:///proj/figures/plot.svg"] })).toBeNull();
  });
});

// Spec 11.3 (A11): a LaTeX talk's Export PDF asks the talk choices and lays the built PDF out with the notes of describeSourceDeck, no page being placed without a kept page map.
describe("an image from outside the project", () => {
  const files = vscode.workspace.fs as unknown as { readFile: jest.Mock; writeFile: jest.Mock; createDirectory: jest.Mock };
  const dialog = vscode.window.showOpenDialog as jest.Mock;
  let store: Map<string, Uint8Array>;

  beforeEach(() => {
    store = new Map([["/elsewhere/My plot.png", new Uint8Array([1, 2])], ["/elsewhere/logo.svg", new Uint8Array([3])]]);
    files.readFile.mockImplementation(async (uri: vscode.Uri) => { const bytes = store.get(uri.path); if (!bytes) throw new Error("missing"); return bytes; });
    files.writeFile.mockImplementation(async (uri: vscode.Uri, bytes: Uint8Array) => { store.set(uri.path, bytes); });
  });
  afterEach(() => { files.readFile.mockReset(); files.writeFile.mockReset(); dialog.mockReset(); });

  it("B16.1 a picked file is copied to figures/ beside the deck file and named relative to its folder", async () => {
    dialog.mockResolvedValue([vscode.Uri.file("/elsewhere/My plot.png")]);
    expect(await bridge().handle("deckPickImage", {})).toBe("figures/My-plot.png");
    expect([...store.get("/proj/talk/figures/My-plot.png")!]).toEqual([1, 2]);
    expect(files.createDirectory).toHaveBeenCalledTimes(1);
    // The same file again reuses the copy.
    expect(await bridge().handle("deckPickImage", {})).toBe("figures/My-plot.png");
    expect(files.writeFile).toHaveBeenCalledTimes(1);
  });

  it("B16.2 a picked file inside the project keeps its own path and is not copied", async () => {
    dialog.mockResolvedValue([vscode.Uri.file("/proj/figures/plot.pdf")]);
    expect(await bridge().handle("deckPickImage", {})).toBe("../figures/plot.pdf");
    expect(files.readFile).not.toHaveBeenCalled();
    expect(files.writeFile).not.toHaveBeenCalled();
  });

  it("B16.2 a picked format LaTeX cannot include is refused with a warning and copies nothing", async () => {
    dialog.mockResolvedValue([vscode.Uri.file("/elsewhere/logo.svg")]);
    expect(await bridge().handle("deckPickImage", {})).toBeNull();
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith("LaTeX cannot include logo.svg: use PNG, JPG, JPEG, PDF or EPS.");
    expect(files.writeFile).not.toHaveBeenCalled();
    expect(dialog.mock.calls[0][0].filters).toEqual({ Images: ["png", "jpg", "jpeg", "pdf", "eps"] });
  });

  it("B16.1 a dropped file is copied the same way", async () => {
    expect(await bridge().handle("deckDropImage", { uris: ["file:///elsewhere/My%20plot.png"] })).toBe("figures/My-plot.png");
    expect(store.has("/proj/talk/figures/My-plot.png")).toBe(true);
  });
});

describe("deckExportPdf of a talk", () => {
  const TALK_TEX = "\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{One}\nA\n\\note{First note}\n\\end{frame}\n\\begin{frame}{Two}\nB\n\\end{frame}\n\\end{document}\n";
  const talkDocument = { uri: vscode.Uri.file("/proj/talk/main.tex"), getText: () => TALK_TEX } as unknown as vscode.TextDocument;
  const pickLabel = (label: string | undefined): void => {
    (vscode.window.showQuickPick as jest.Mock).mockImplementation(async (items: Array<{ label: string }>) => items.find((item) => item.label === label));
  };

  it("11.3 Handout 2 per page saves <name>-handout.pdf through layoutTalkPdf with the notes", async () => {
    pickLabel("Handout, 2 per page");
    const target = vscode.Uri.file("/out/main-handout.pdf");
    (vscode.window.showSaveDialog as jest.Mock).mockImplementation(async () => target);
    (vscode.workspace.fs.readFile as jest.Mock).mockImplementation(async () => new Uint8Array([1, 2]));
    await createDeckWorkspaceBridge(talkDocument, { log: jest.fn(), error: jest.fn() } as never).handle("deckExportPdf", null);
    const items = (vscode.window.showQuickPick as jest.Mock).mock.calls[0]![0] as Array<{ label: string }>;
    expect(items.map((item) => item.label)).toEqual(TALK_PDF_CHOICES.map((choice) => choice.label));
    expect((vscode.window.showSaveDialog as jest.Mock).mock.calls[0]![0].defaultUri.fsPath).toBe("/proj/talk/talk-handout-2.pdf");
    const { notes } = describeSourceDeck("latex", "talk/main.tex", TALK_TEX)!;
    expect(mockLayout).toHaveBeenCalledWith(new Uint8Array([1, 2]), { kind: "handout", perPage: 2 }, { notes, slideOfPage: [], format: "latex" });
    expect(vscode.workspace.fs.writeFile).toHaveBeenCalledWith(target, new Uint8Array([9]));
  });

  it("11.3 Notes pages default to <name>-notes.pdf and Escape cancels", async () => {
    pickLabel("Notes pages");
    await createDeckWorkspaceBridge(talkDocument, { log: jest.fn(), error: jest.fn() } as never).handle("deckExportPdf", null);
    expect((vscode.window.showSaveDialog as jest.Mock).mock.calls[0]![0].defaultUri.fsPath).toBe("/out/talk-notes.pdf");
    (vscode.window.showSaveDialog as jest.Mock).mockClear();
    pickLabel(undefined);
    expect(await createDeckWorkspaceBridge(talkDocument, { log: jest.fn(), error: jest.fn() } as never).handle("deckExportPdf", null)).toBeNull();
    expect(vscode.window.showSaveDialog).not.toHaveBeenCalled();
  });

  const exportTo = async (fsPath: string): Promise<unknown> => {
    pickLabel(TALK_PDF_CHOICES.find((choice) => !choice.layout)!.label);
    (vscode.window.showSaveDialog as jest.Mock).mockImplementation(async () => vscode.Uri.file(fsPath));
    return createDeckWorkspaceBridge(talkDocument, { log: jest.fn(), error: jest.fn() } as never).handle("deckExportPdf", null);
  };
  const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  // The vscode mock has no fs.copy, which the plain export uses.
  const copy = jest.fn(async (..._args: unknown[]) => undefined);
  beforeEach(() => { (vscode.workspace.fs as unknown as { copy: unknown }).copy = copy; });

  it("L1b.4 copies the built PDF and says 'Exported <name>' with Reveal and Open, each acting on the written file", async () => {
    const info = vscode.window.showInformationMessage as jest.Mock;
    info.mockImplementation(async () => "Reveal");
    await exportTo("/out/talk.pdf");
    await flush();
    const target = expect.objectContaining({ fsPath: "/out/talk.pdf" });
    expect(copy).toHaveBeenCalledWith(expect.objectContaining({ fsPath: "/proj/talk/main.pdf" }), target, { overwrite: true });
    expect(info).toHaveBeenCalledWith("Exported talk.pdf", "Reveal", "Open");
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("revealFileInOS", target);
    info.mockImplementation(async () => "Open");
    await exportTo("/out/talk.pdf");
    await flush();
    expect(vscode.env.openExternal).toHaveBeenCalledWith(target);
    info.mockImplementation(async () => undefined);
  });

  it("L1b.4 refuses the build's own PDF as the target and reports 'Export failed:' without writing", async () => {
    await expect(exportTo("/proj/talk/main.pdf")).rejects.toThrow("The build's own PDF cannot be the export; choose another name.");
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith("Export failed: The build's own PDF cannot be the export; choose another name.");
    expect(copy).not.toHaveBeenCalled();
    expect(vscode.workspace.fs.writeFile).not.toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
  });

  it("L1b.4 reports a failed write as 'Export failed: <reason>'", async () => {
    copy.mockImplementationOnce(async () => { throw new Error("disk full"); });
    await expect(exportTo("/out/talk.pdf")).rejects.toThrow("disk full");
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith("Export failed: disk full");
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
  });
});
