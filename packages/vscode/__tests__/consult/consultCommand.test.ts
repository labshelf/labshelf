// Tests LabShelf: Consult…: in the palette and on a key in the LabShelf editor, it opens the active editor's chooser, and says where Consult lives otherwise.
import { readFileSync } from "fs";
import * as path from "path";
import * as vscode from "vscode";
import {
  CONSULT_COMMAND, CONSULT_FOCUS_NEXT_COMMAND, CONSULT_FOCUS_PREVIOUS_COMMAND, CONSULT_WINDOWS_CONTEXT, registerConsultCommand, runConsult,
} from "../../src/consult/consultCommand";
import type { SourceView } from "../../src/writing/activeSource";

const manifest = JSON.parse(readFileSync(path.join(__dirname, "../../package.json"), "utf8")) as {
  contributes: { commands: { command: string }[]; keybindings: { command: string; key: string; when?: string }[]; menus: { commandPalette: { command: string; when?: string }[] } };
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

describe("F6 / Shift+F6 in the LabShelf editor (G41 qa_cons3 C10)", () => {
  const view = (cycleConsultFocus: jest.Mock, open: boolean): SourceView => ({
    uri: vscode.Uri.file("/p/main.tex"), line: () => 1, reveal: () => undefined, consultWindowsOpen: () => open,
    updates: { insertText: jest.fn(), insertSnippet: jest.fn(), insertBlock: jest.fn(), wrap: jest.fn(), citeFromLibrary: jest.fn(), cycleConsultFocus },
  });
  const handlerOf = (id: string): (() => unknown) => {
    const call = (vscode.commands.registerCommand as jest.Mock).mock.calls.find(([command]) => command === id);
    return call![1] as () => unknown;
  };

  it("binds F6 and Shift+F6 only in the LabShelf editor while it has a consult window open", () => {
    for (const [command, key] of [[CONSULT_FOCUS_NEXT_COMMAND, "f6"], [CONSULT_FOCUS_PREVIOUS_COMMAND, "shift+f6"]] as const) {
      const binding = manifest.contributes.keybindings.find((entry) => entry.command === command);
      expect(binding?.key).toBe(key);
      expect(binding?.when).toContain("activeCustomEditorId == 'labshelf.sourceEditor'");
      expect(binding?.when).toContain(CONSULT_WINDOWS_CONTEXT);
      expect(manifest.contributes.commands.some((entry) => entry.command === command)).toBe(true);
    }
  });

  it("asks the page of the editor in use for the next and the previous stop of its focus cycle", () => {
    const cycle = jest.fn();
    const changed = new vscode.EventEmitter<SourceView | undefined>();
    registerConsultCommand({ subscriptions: [] } as unknown as vscode.ExtensionContext, { current: () => view(cycle, true), onDidChange: changed.event });
    handlerOf(CONSULT_FOCUS_NEXT_COMMAND)();
    handlerOf(CONSULT_FOCUS_PREVIOUS_COMMAND)();
    expect(cycle.mock.calls).toEqual([[false], [true]]);
  });

  it("sets the windows-open context from the editor that comes into use", () => {
    const changed = new vscode.EventEmitter<SourceView | undefined>();
    registerConsultCommand({ subscriptions: [] } as unknown as vscode.ExtensionContext, { current: () => undefined, onDidChange: changed.event });
    const execute = vscode.commands.executeCommand as jest.Mock;
    execute.mockClear();
    changed.fire(view(jest.fn(), true));
    changed.fire(undefined);
    expect(execute.mock.calls).toEqual([["setContext", CONSULT_WINDOWS_CONTEXT, true], ["setContext", CONSULT_WINDOWS_CONTEXT, false]]);
  });
});
