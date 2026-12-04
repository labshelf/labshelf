// Tests LabShelf: Consult…: in the palette and on a key in the LabShelf editor, it opens the active editor's chooser, and says where Consult lives otherwise.
import { readFileSync } from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { CONSULT_COMMAND, runConsult } from "../../src/consult/consultCommand";

const manifest = JSON.parse(readFileSync(path.join(__dirname, "../../package.json"), "utf8")) as {
  contributes: { commands: { command: string }[]; keybindings: { command: string; key: string }[]; menus: { commandPalette: { command: string; when?: string }[] } };
};

describe("LabShelf: Consult…", () => {
  it("is a command with a key, offered in the palette of the LabShelf editor", () => {
    expect(manifest.contributes.commands.some((entry) => entry.command === CONSULT_COMMAND)).toBe(true);
    expect(manifest.contributes.keybindings.find((entry) => entry.command === CONSULT_COMMAND)?.key).toBeTruthy();
    expect(manifest.contributes.menus.commandPalette.find((entry) => entry.command === CONSULT_COMMAND)?.when).toContain("labshelf.sourceEditor");
  });

  it("opens the chooser of the active LabShelf editor", async () => {
    const consult = jest.fn();
    await runConsult({ current: () => ({ uri: vscode.Uri.file("/p/main.tex"), line: () => 1, reveal: () => undefined, updates: { insertText: jest.fn(), insertSnippet: jest.fn(), insertBlock: jest.fn(), wrap: jest.fn(), citeFromLibrary: jest.fn(), consult } }) });
    expect(consult).toHaveBeenCalledTimes(1);
  });

  it("tells the user where Consult is when no LabShelf editor is active", async () => {
    const info = jest.spyOn(vscode.window, "showInformationMessage");
    await runConsult({ current: () => undefined });
    expect(info).toHaveBeenCalledWith(expect.stringContaining("Consult"));
  });
});
