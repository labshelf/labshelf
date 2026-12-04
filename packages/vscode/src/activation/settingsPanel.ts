// Opens the Settings tab (labshelf.settings): the core Settings view in one webview panel, with its Account category, answered from the
// catalog's settings over the labshelf.* configuration, the library folder, the device-local switches in global state, the AI keys in secret
// storage, the commands behind its actions and the desktop's relay.
import * as vscode from "vscode";
import {
  SETTINGS_ITEMS, createNonce, serveTools, type ToolsPort, type HostToTools, type ToolsToHost, createSettingsFocus, describeCalibration, findSettingsItem, serveAccount, serveSettingsTab, type AccountToHost, type HostToAccount,
  type HostToSettingsTab, type ILogger, type MessageEnd, type SettingsTabEntry, type SettingsTabPort, type SettingsTabState, type SettingsTabStatus,
  type SettingsTabToHost, type SettingsTabValue,
} from "@labshelf/core";
import { createVscodeAccountSource } from "../account/index.js";
import { createTabIcon, hasBundleFile, renderBundleMissingHtml, renderHtmlShell, webviewChunksDir } from "../ui/index.js";
import { clearGlobalCalibration, createGlobalCalibrationStore } from "../writing/deckEditor/index.js";
import { INLINE_SHOWN_KEY } from "../writing/preview/index.js";
import type { LibraryRootController } from "./libraryRootController.js";

const PREFIX = "labshelf.";
const LIBRARY_FOLDER = "general.libraryFolder";
const INLINE_PREVIEW = "writing.inlinePreview";
const RESET_CALIBRATION = "decks.resetCalibration";

/** The AI keys, under the names the desktop's AI host reads them by. */
const SECRET_NAMES: Readonly<Record<string, string>> = { "ai.anthropicKey": "labshelf.ai.anthropicKey", "ai.openaiKey": "labshelf.ai.openaiKey" };

/** The command behind each action; an action whose command this VS Code does not register is not shown. */
const ACTION_COMMANDS: Readonly<Record<string, string>> = {
  "library.move": "labshelf.moveLibrary",
  "ai.rebuildIndex": "labshelf.ai.rebuildIndex",
  "library.makeSearchable": "labshelf.makeLibrarySearchable",
  "browser.connect": "labshelf.connectBrowser",
  "browser.buildLatex": "labshelf.buildLatexForBrowser",
  "editor.openSettings": "labshelf.openSettings",
  "library.resolveMissingMetadata": "labshelf.resolveMissingMetadata",
  "library.resolveConflicts": "labshelf.resolveConflicts",
  "library.export": "labshelf.exportLibrary",
};

/** The path settings whose program the desktop can look for. */
const LOCATED = ["cells.pythonPath", "cells.rscriptPath", "cells.wolframscriptPath", "equations.pix2texPython"];

/** What only the desktop can tell Settings: whether the program a path setting names, or would find, is there, and the Tools and Caches cards' port. */
export interface SettingsDesktop {
  status(id: string): Promise<SettingsTabStatus | undefined>;
  tools?: ToolsPort;
}

/** The panels the Tools port fills. */
const TOOLS_PANELS = ["tools.managed", "advanced.caches"];

let desktop: SettingsDesktop | undefined;

/** Lets Settings say where each program was found; pass undefined to take it away. */
export function provideSettingsDesktop(next: SettingsDesktop | undefined): void {
  desktop = next;
}

interface DeclaredSetting { default?: unknown }

function readDeclared(extension: vscode.Extension<unknown>): Map<string, DeclaredSetting> {
  const json = extension.packageJSON as { contributes?: { configuration?: { properties?: Record<string, DeclaredSetting> } | Array<{ properties?: Record<string, DeclaredSetting> }> } };
  const configuration = json.contributes?.configuration;
  const blocks = Array.isArray(configuration) ? configuration : configuration ? [configuration] : [];
  return new Map(blocks.flatMap((block) => Object.entries(block.properties ?? {})));
}

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Writes where the value already lives: the workspace when it overrides the setting there, else the user settings. */
async function writeSetting(key: string, value: SettingsTabValue | undefined): Promise<void> {
  const configuration = vscode.workspace.getConfiguration();
  const target = configuration.inspect(key)?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
  await configuration.update(key, value, target);
}

/** What the source keeps between reads: program statuses, which keys are stored, the calibration date and the commands that exist. */
interface Cache {
  statuses: Map<string, SettingsTabStatus | undefined>;
  secrets: Map<string, boolean>;
  calibratedAt: string | undefined;
  commands: Set<string>;
}

function readValues(context: vscode.ExtensionContext, controller: LibraryRootController, declared: Map<string, DeclaredSetting>, cache: Cache): Record<string, SettingsTabEntry> {
  const values: Record<string, SettingsTabEntry> = {
    [LIBRARY_FOLDER]: { value: controller.currentRoot()?.fsPath ?? "", isDefault: true },
    [INLINE_PREVIEW]: { value: context.globalState.get<boolean>(INLINE_SHOWN_KEY) !== false, isDefault: context.globalState.get(INLINE_SHOWN_KEY) === undefined },
  };
  for (const [id] of Object.entries(SECRET_NAMES)) values[id] = { value: "", isDefault: true, isSet: cache.secrets.get(id) === true };
  const configuration = vscode.workspace.getConfiguration();
  for (const item of SETTINGS_ITEMS) {
    const setting = declared.get(PREFIX + item.id);
    if (item.type !== "field" || !setting) continue;
    const value = configuration.get<SettingsTabValue>(PREFIX + item.id) ?? (setting.default as SettingsTabValue | undefined) ?? "";
    const status = cache.statuses.get(item.id);
    values[item.id] = { value, isDefault: sameValue(value, setting.default ?? ""), ...(status ? { status } : {}) };
  }
  return values;
}

/** Asks for a program with the system's file dialog and stores its path. */
async function browseProgram(id: string): Promise<void> {
  const label = findSettingsItem(id)?.label ?? id;
  const picked = await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, canSelectMany: false, title: `Choose ${label}`, openLabel: "Choose" });
  const file = picked?.[0];
  if (file) await writeSetting(PREFIX + id, file.fsPath);
}

/** Fills the cache from the device, each refresh telling the view once it is done. */
function createRefresh(context: vscode.ExtensionContext, cache: Cache, notify: () => void) {
  const calibration = createGlobalCalibrationStore(context.globalState);
  return {
    statuses: async (ids: readonly string[]): Promise<void> => {
      await Promise.all(ids.map(async (id) => { cache.statuses.set(id, await desktop?.status(id).catch(() => undefined)); }));
      notify();
    },
    secrets: async (): Promise<void> => {
      await Promise.all(Object.entries(SECRET_NAMES).map(async ([id, name]) => { cache.secrets.set(id, Boolean(await context.secrets.get(name))); }));
      notify();
    },
    device: async (): Promise<void> => {
      cache.calibratedAt = (await calibration.load())?.measuredAt;
      cache.commands = new Set(await vscode.commands.getCommands(true));
      notify();
    },
  };
}

/** What makes the state read again: a labshelf.* change (and the program statuses it touches), a library switch and an AI key change. */
function watchChanges(context: vscode.ExtensionContext, controller: LibraryRootController, refresh: ReturnType<typeof createRefresh>, notify: () => void): vscode.Disposable[] {
  return [
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration("labshelf")) return;
      const changed = LOCATED.filter((id) => event.affectsConfiguration(PREFIX + id));
      if (changed.length > 0) void refresh.statuses(changed);
      notify();
    }),
    controller.onDidChangeRoot(notify),
    context.secrets.onDidChange((event) => { if (Object.values(SECRET_NAMES).includes(event.key)) void refresh.secrets(); }),
  ];
}

/** Stores a setting: the PDF beside the source in global state, the rest in the configuration; a failure says so and shows the stored value again. */
async function writeEntry(context: vscode.ExtensionContext, id: string, value: SettingsTabValue | undefined, notify: () => void): Promise<void> {
  try {
    if (id === INLINE_PREVIEW) { await context.globalState.update(INLINE_SHOWN_KEY, value); notify(); return; }
    await writeSetting(PREFIX + id, value);
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not save ${findSettingsItem(id)?.label ?? id}: ${error instanceof Error ? error.message : String(error)}`);
    notify();
  }
}

/** Runs an action: the calibration reset here, the others through their commands. */
async function runAction(context: vscode.ExtensionContext, cache: Cache, id: string, notify: () => void): Promise<void> {
  if (id === RESET_CALIBRATION) {
    await clearGlobalCalibration(context.globalState);
    cache.calibratedAt = undefined;
    notify();
    return;
  }
  const command = ACTION_COMMANDS[id];
  if (command) await vscode.commands.executeCommand(command);
}

/** The Settings port over this VS Code; the state is read again on every labshelf.* change, library switch, key change and calibration reset. */
function createSettingsSource(context: vscode.ExtensionContext, controller: LibraryRootController): SettingsTabPort & vscode.Disposable & { focus(category: unknown): void } {
  const declared = readDeclared(context.extension);
  const focus = createSettingsFocus();
  const listeners = new Set<(state: SettingsTabState) => void>();
  const cache: Cache = { statuses: new Map(), secrets: new Map(), calibratedAt: undefined, commands: new Set() };
  const read = (): SettingsTabState => {
    const notes = { [RESET_CALIBRATION]: describeCalibration(cache.calibratedAt) };
    const actions = [...Object.keys(ACTION_COMMANDS).filter((id) => cache.commands.has(ACTION_COMMANDS[id] ?? "")), RESET_CALIBRATION];
    const current = focus.current();
    const panels = ["account", ...(desktop?.tools ? TOOLS_PANELS : [])];
    return { values: readValues(context, controller, declared, cache), actions, panels, notes, ...(current ? { focus: current } : {}) };
  };
  const notify = (): void => { const state = read(); for (const listener of [...listeners]) listener(state); };
  const refresh = createRefresh(context, cache, notify);
  const subscriptions = watchChanges(context, controller, refresh, notify);
  void Promise.all([refresh.statuses(LOCATED), refresh.secrets(), refresh.device()]);
  return {
    watch(listener) {
      listeners.add(listener);
      listener(read());
      return () => { listeners.delete(listener); };
    },
    set: (id, value) => writeEntry(context, id, value, notify),
    setSecret: async (id, value) => {
      const name = SECRET_NAMES[id];
      if (!name) return;
      if (value === undefined) await context.secrets.delete(name); else await context.secrets.store(name, value);
    },
    runAction: (id) => runAction(context, cache, id, notify),
    browse: async (id) => {
      if (id === LIBRARY_FOLDER) { await vscode.commands.executeCommand("labshelf.configureLibrary"); return; }
      await browseProgram(id);
    },
    focus: (category) => { focus.ask(category); notify(); },
    dispose: () => { listeners.clear(); subscriptions.forEach((s) => s.dispose()); },
  };
}

const SETTINGS_COMMAND = "labshelf.settings";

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

type ToHost = SettingsTabToHost | AccountToHost | ToolsToHost;
type FromHost = HostToSettingsTab | HostToAccount | HostToTools;

interface OpenPanel { panel: vscode.WebviewPanel; focus(category: unknown): void }

let current: OpenPanel | undefined;

/** Serves the Settings and Account ports on the panel's one channel; each answers only its own messages. */
function servePanel(panel: vscode.WebviewPanel, context: vscode.ExtensionContext, controller: LibraryRootController, logger: ILogger | undefined): OpenPanel {
  const settings = createSettingsSource(context, controller);
  const account = createVscodeAccountSource(context, logger);
  const handlers = new Set<(message: ToHost) => void>();
  // Each port's server sees the channel typed with its own messages; both share the one set of handlers.
  const channel = <Out extends FromHost, In extends ToHost>(): MessageEnd<Out, In> => ({
    post: (message) => { void panel.webview.postMessage(message); },
    subscribe: (handler) => {
      const listener = handler as (message: ToHost) => void;
      handlers.add(listener);
      return () => { handlers.delete(listener); };
    },
  });
  const stops = [serveSettingsTab(channel(), settings), serveAccount(channel(), account), ...(desktop?.tools ? [serveTools(channel(), desktop.tools)] : [])];
  const subscriptions = [
    panel.webview.onDidReceiveMessage((raw: ToHost) => handlers.forEach((handler) => handler(raw))),
    // A connect or disconnect run from the command palette shows once the tab is visible again.
    panel.onDidChangeViewState(() => { if (panel.visible) void account.refresh(); }),
  ];
  panel.onDidDispose(() => { current = undefined; stops.forEach((stop) => stop()); subscriptions.forEach((s) => s.dispose()); settings.dispose(); });
  return { panel, focus: settings.focus };
}

/** Opens Settings, or shows the open one; `category` (e.g. `account`) is the category it shows. */
async function openSettingsTab(context: vscode.ExtensionContext, controller: LibraryRootController, logger: ILogger | undefined, category: unknown): Promise<void> {
  if (current) { current.focus(category); current.panel.reveal(); return; }
  const { extensionUri } = context;
  const panel = vscode.window.createWebviewPanel("labshelfSettings", "Settings", vscode.ViewColumn.Active, {
    enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [settingsBundleDirectory(extensionUri), webviewChunksDir(extensionUri)],
  });
  panel.iconPath = createTabIcon(extensionUri);
  current = servePanel(panel, context, controller, logger);
  current.focus(category);
  panel.webview.html = await settingsHtml(panel.webview, extensionUri);
}

/** Registers labshelf.settings, the gear of the LabShelf sidebar (an optional category id opens that category), and labshelf.openSettings, the same settings in VS Code's own page. */
export function registerSettingsTab(context: vscode.ExtensionContext, controller: LibraryRootController, getLogger: () => ILogger | undefined): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(SETTINGS_COMMAND, (category?: unknown) => openSettingsTab(context, controller, getLogger(), category)),
    vscode.commands.registerCommand("labshelf.openSettings", () => vscode.commands.executeCommand("workbench.action.openSettings", "labshelf")),
  );
}
