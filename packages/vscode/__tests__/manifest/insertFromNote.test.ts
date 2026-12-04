// Tests that Insert from Note is reachable where the docs put it: the command palette in the text editor and in the LabShelf editor, and the command itself in the LabShelf editor.
import { readFileSync } from "fs";
import * as path from "path";
import * as vscode from "vscode";

import { registerNoteLinks } from "../../src/writing/citations/noteLinks";
import { fakeLogger, fakeProjects, readyEntry } from "../support/writingFixtures";
const manifest = JSON.parse(readFileSync(path.join(__dirname, "../../package.json"), "utf8")) as { contributes: { menus: { commandPalette: { command: string; when?: string }[] } } };

type PaletteEntry = { command: string; when?: string };
const palette = (command: string): PaletteEntry | undefined =>
  (manifest.contributes.menus.commandPalette as PaletteEntry[]).find((entry) => entry.command === command);

describe("Insert from Note in the command palette", () => {
  it("is offered in the LabShelf editor as its siblings are (editorLangId is empty there)", () => {
    expect(palette("labshelf.writing.insertFromNote")?.when).toContain("activeCustomEditorId == 'labshelf.sourceEditor'");
    expect(palette("labshelf.writing.citeFromLibrary")?.when).toContain("activeCustomEditorId == 'labshelf.sourceEditor'");
  });

  it("is offered in the plain LaTeX editor of a project", () => {
    const when = palette("labshelf.writing.insertFromNote")?.when ?? "";
    expect(when).toContain("labshelf.writing.inProject");
    expect(when).toMatch(/editorLangId (==|=~) \/?['^(]*latex/);
  });
});

describe("the Insert from Note command in the LabShelf editor", () => {
  it("asks the focused LabShelf editor to open its insert, as Link Output does, when no text editor is active", async () => {
    (vscode.window as unknown as { activeTextEditor: unknown }).activeTextEditor = undefined;
    const insertFromNote = jest.fn();
    const context = { subscriptions: [] as unknown[] } as unknown as vscode.ExtensionContext;
    registerNoteLinks(context, {
      projects: fakeProjects([readyEntry("/p/proj")]) as never, notes: { list: jest.fn(), read: jest.fn() } as never, logger: fakeLogger(), library: () => undefined,
      activeSource: { current: () => ({ uri: vscode.Uri.file("/p/proj/main.tex"), line: () => 1, reveal: jest.fn(), updates: { insertFromNote } }) },
    } as never);
    const call = (vscode.commands.registerCommand as jest.Mock).mock.calls.filter(([name]) => name === "labshelf.writing.insertFromNote").pop()!;
    await (call[1] as () => Promise<void>)();
    expect(insertFromNote).toHaveBeenCalledTimes(1);
  });
});
