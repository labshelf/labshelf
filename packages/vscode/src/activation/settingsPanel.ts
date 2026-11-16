// Opens the Settings tab (labshelf.settings): the core Settings view in one webview panel, over the labshelf.* settings the extension declares and the library folder.
import * as vscode from "vscode";
import {
  createNonce, serveSettingsTab, type HostToSettingsTab, type SettingsTabField, type SettingsTabPort, type SettingsTabSection, type SettingsTabState,
  type SettingsTabToHost, type SettingsTabValue,
} from "@labshelf/core";
import { createTabIcon, hasBundleFile, renderBundleMissingHtml, renderHtmlShell, webviewChunksDir } from "../ui/index.js";
import type { LibraryRootController } from "./libraryRootController.js";

const SETTINGS_COMMAND = "labshelf.settings";
const PREFIX = "labshelf.";

/** The groups in the order the tab shows them; a group missing here goes last under its own name. */
const SECTION_TITLES: ReadonlyArray<readonly [string, string]> = [
  ["reader", "Reader"],
  ["writing", "Writing"],
  ["cells", "Code cells"],
  ["equations", "Equations"],
  ["ocr", "Scanned papers"],
  ["ai", "Similar papers"],
];

/** Labels that reading the key's camel case would get wrong. */
const LABELS: Readonly<Record<string, string>> = {
  "labshelf.ai.enabled": "Index paper text",
  "labshelf.ocr.enabled": "Read scanned PDFs",
  "labshelf.reader.vimKeys": "Vim keys",
  "labshelf.reader.hoverDelayMs": "Hover delay (ms)",
  "labshelf.equations.pix2texPython": "pix2tex Python",
  "labshelf.cells.wolframscriptPath": "wolframscript path",
  "labshelf.cells.rscriptPath": "Rscript path",
  "labshelf.ocr.makeSearchable": "Make scans searchable",
  "labshelf.ocr.maxPages": "Max pages",
};

/** One declared setting of package.json, as far as the tab reads it. */
interface DeclaredSetting {
  type?: string;
  default?: unknown;
  description?: string;
  markdownDescription?: string;
  enum?: string[];
  enumDescriptions?: string[];
  minimum?: number;
  maximum?: number;
}

/** `hoverDelayMs` reads "Hover delay ms": the last part of the key split at its capitals, first letter up. */
function labelOf(key: string): string {
  const words = (key.split(".").pop() ?? key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return LABELS[key] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

function kindOf(declared: DeclaredSetting): SettingsTabField["kind"] {
  if (declared.enum) return "pick";
  if (declared.type === "boolean") return "boolean";
  if (declared.type === "number" || declared.type === "integer") return "number";
  if (declared.type === "array") return "list";
  return "text";
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function readField(key: string, declared: DeclaredSetting): SettingsTabField {
  const kind = kindOf(declared);
  const value = vscode.workspace.getConfiguration().get<SettingsTabValue>(key) ?? (declared.default as SettingsTabValue | undefined) ?? "";
  const field: SettingsTabField = {
    key, label: labelOf(key), description: declared.markdownDescription ?? declared.description ?? "", kind, value,
    isDefault: sameValue(value, declared.default ?? ""),
  };
  if (declared.minimum !== undefined) field.min = declared.minimum;
  if (declared.maximum !== undefined) field.max = declared.maximum;
  if (declared.enum) {
    field.options = declared.enum.map((option, index) => {
      const description = declared.enumDescriptions?.[index];
      return description ? { value: option, description } : { value: option };
    });
  }
  return field;
}

/** The labshelf.* settings the extension declares, grouped by the key's second part. */
function readSections(extension: vscode.Extension<unknown>): SettingsTabSection[] {
  const json = extension.packageJSON as { contributes?: { configuration?: { properties?: Record<string, DeclaredSetting> } | Array<{ properties?: Record<string, DeclaredSetting> }> } };
  const configuration = json.contributes?.configuration;
  const blocks = Array.isArray(configuration) ? configuration : configuration ? [configuration] : [];
  const groups = new Map<string, SettingsTabField[]>();
  for (const block of blocks) {
    for (const [key, declared] of Object.entries(block.properties ?? {})) {
      if (!key.startsWith(PREFIX)) continue;
      const group = key.slice(PREFIX.length).split(".")[0] ?? "";
      groups.set(group, [...(groups.get(group) ?? []), readField(key, declared)]);
    }
  }
  const order = SECTION_TITLES.map(([id]) => id);
  const rank = (id: string): number => { const index = order.indexOf(id); return index === -1 ? order.length : index; };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([id, fields]) => ({ id, title: SECTION_TITLES.find(([group]) => group === id)?.[1] ?? labelOf(id), fields }));
}

/** Writes where the value already lives: the workspace when it overrides the setting there, else the user settings. */
async function writeSetting(key: string, value: SettingsTabValue | undefined): Promise<void> {
  const configuration = vscode.workspace.getConfiguration();
  const target = configuration.inspect(key)?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
  await configuration.update(key, value, target);
}

/** The Settings port over the VS Code configuration; the state is read again on every labshelf.* change and library switch. */
function createSettingsSource(context: vscode.ExtensionContext, controller: LibraryRootController): SettingsTabPort & vscode.Disposable {
  const listeners = new Set<(state: SettingsTabState) => void>();
  const read = (): SettingsTabState => ({ libraryPath: controller.currentRoot()?.fsPath, sections: readSections(context.extension) });
  const notify = (): void => { const state = read(); for (const listener of [...listeners]) listener(state); };
  const subscriptions = [
    vscode.workspace.onDidChangeConfiguration((event) => { if (event.affectsConfiguration("labshelf")) notify(); }),
    controller.onDidChangeRoot(notify),
  ];
  return {
    watch(listener) {
      listeners.add(listener);
      listener(read());
      return () => { listeners.delete(listener); };
    },
    set: async (key, value) => {
      try {
        await writeSetting(key, value);
      } catch (error) {
        void vscode.window.showErrorMessage(`Could not save ${key}: ${error instanceof Error ? error.message : String(error)}`);
        notify();
      }
    },
    changeLibrary: async () => { await vscode.commands.executeCommand("labshelf.configureLibrary"); },
    openInEditor: async () => { await vscode.commands.executeCommand("labshelf.openSettings"); },
    dispose: () => { listeners.clear(); subscriptions.forEach((s) => s.dispose()); },
  };
}

const settingsBundleDirectory = (extensionUri: vscode.Uri): vscode.Uri => vscode.Uri.joinPath(extensionUri, "dist", "settings");

async function settingsHtml(webview: vscode.Webview, extensionUri: vscode.Uri): Promise<string> {
  const dir = settingsBundleDirectory(extensionUri);
  const script = vscode.Uri.joinPath(dir, "settings.js");
  if (!(await hasBundleFile(script))) {
    return renderBundleMissingHtml({ title: "Settings", heading: "Settings bundle not built", file: "dist/settings/settings.js", reopen: "Settings" });
  }
  return renderHtmlShell({
    nonce: createNonce(),
    cspSource: webview.cspSource,
    title: "Settings",
    stylesheetUrl: webview.asWebviewUri(vscode.Uri.joinPath(dir, "settings.css")).toString(),
    scriptUrl: webview.asWebviewUri(script).toString(),
  });
}

let current: vscode.WebviewPanel | undefined;

async function openSettingsTab(context: vscode.ExtensionContext, controller: LibraryRootController): Promise<void> {
  if (current) { current.reveal(); return; }
  const { extensionUri } = context;
  const panel = vscode.window.createWebviewPanel("labshelfSettings", "Settings", vscode.ViewColumn.Active, {
    enableScripts: true, localResourceRoots: [settingsBundleDirectory(extensionUri), webviewChunksDir(extensionUri)],
  });
  current = panel;
  panel.iconPath = createTabIcon(extensionUri);
  const source = createSettingsSource(context, controller);
  const handlers = new Set<(message: SettingsTabToHost) => void>();
  const stop = serveSettingsTab({
    post: (message: HostToSettingsTab) => { void panel.webview.postMessage(message); },
    subscribe: (handler) => { handlers.add(handler); return () => { handlers.delete(handler); }; },
  }, source);
  const received = panel.webview.onDidReceiveMessage((raw: SettingsTabToHost) => handlers.forEach((handler) => handler(raw)));
  panel.onDidDispose(() => { current = undefined; stop(); received.dispose(); source.dispose(); });
  panel.webview.html = await settingsHtml(panel.webview, extensionUri);
}

/** Registers labshelf.settings, the gear of the LabShelf sidebar, and labshelf.openSettings, the same settings in VS Code's own page. */
export function registerSettingsTab(context: vscode.ExtensionContext, controller: LibraryRootController): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(SETTINGS_COMMAND, () => openSettingsTab(context, controller)),
    vscode.commands.registerCommand("labshelf.openSettings", () => vscode.commands.executeCommand("workbench.action.openSettings", "labshelf")),
  );
}
