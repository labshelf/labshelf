// Opens the Settings tab (labshelf.settings): the core Settings view in one webview panel, with its Account category, answered from the
// catalog's settings over the labshelf.* configuration, the library folder, the device-local switches in global state, the AI category over
// the AI settings host, the commands behind its actions and the desktop's relay.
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
import { postFetch } from "../equations/equationPort.js";
import type { LibraryRootController } from "./libraryRootController.js";
import { createAiSettingsHost, type AiSettingsDesktop, type AiSettingsHost } from "../ai/aiSettingsHost.js";
import type { AiSettingsStore } from "../ai/aiSettingsStore.js";
import type { AiServiceHolder } from "../ai/aiServiceHolder.js";

const PREFIX = "labshelf.";
const LIBRARY_FOLDER = "general.libraryFolder";
const INLINE_PREVIEW = "writing.inlinePreview";
const RESET_CALIBRATION = "decks.resetCalibration";

/** The command behind each action; an action whose command this VS Code does not register is not shown. */
const ACTION_COMMANDS: Readonly<Record<string, string>> = {
  "library.move": "labshelf.moveLibrary",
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

/** What only the desktop can tell Settings: whether the program a path setting names, or would find, is there; the Tools and Caches cards' port; and the AI category's desktop parts. */
export interface SettingsDesktop extends AiSettingsDesktop {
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

/** What the source keeps between reads: program statuses, the calibration date and the commands that exist. */
interface Cache {
  statuses: Map<string, SettingsTabStatus | undefined>;
  calibratedAt: string | undefined;
  commands: Set<string>;
}

function readValues(context: vscode.ExtensionContext, controller: LibraryRootController, declared: Map<string, DeclaredSetting>, cache: Cache): Record<string, SettingsTabEntry> {
  const values: Record<string, SettingsTabEntry> = {
    [LIBRARY_FOLDER]: { value: controller.currentRoot()?.fsPath ?? "", isDefault: true },
    [INLINE_PREVIEW]: { value: context.globalState.get<boolean>(INLINE_SHOWN_KEY) !== false, isDefault: context.globalState.get(INLINE_SHOWN_KEY) === undefined },
  };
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
    device: async (): Promise<void> => {
      cache.calibratedAt = (await calibration.load())?.measuredAt;
      cache.commands = new Set(await vscode.commands.getCommands(true));
      notify();
    },
  };
}

/** What makes the state read again: a labshelf.* change (and the program statuses it touches), a library switch and a change of the AI category. */
function watchChanges(controller: LibraryRootController, ai: AiSettingsHost, refresh: ReturnType<typeof createRefresh>, notify: () => void): vscode.Disposable[] {
  return [
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration("labshelf")) return;
      const changed = LOCATED.filter((id) => event.affectsConfiguration(PREFIX + id));
      if (changed.length > 0) void refresh.statuses(changed);
      if (event.affectsConfiguration("labshelf.ai.enabled")) void ai.refresh();
      notify();
    }),
    controller.onDidChangeRoot(() => { notify(); void ai.refresh(); }),
    { dispose: ai.onDidChange(notify) },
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

/** The Settings port over this VS Code; the state is read again on every labshelf.* change, library switch, AI change and calibration reset. */
function createSettingsSource(context: vscode.ExtensionContext, controller: LibraryRootController, ai: AiSettingsHost): SettingsTabPort & vscode.Disposable & { focus(category: unknown): void } {
  const declared = readDeclared(context.extension);
  const focus = createSettingsFocus();
  const listeners = new Set<(state: SettingsTabState) => void>();
  const cache: Cache = { statuses: new Map(), calibratedAt: undefined, commands: new Set() };
  const read = (): SettingsTabState => {
    const notes = { [RESET_CALIBRATION]: describeCalibration(cache.calibratedAt) };
    const actions = [...Object.keys(ACTION_COMMANDS).filter((id) => cache.commands.has(ACTION_COMMANDS[id] ?? "")), RESET_CALIBRATION];
    const current = focus.current();
    const panels = ["account", ...(desktop?.tools ? TOOLS_PANELS : [])];
    const snapshot = ai.snapshot();
    return { values: readValues(context, controller, declared, cache), actions, panels, notes, ...(current ? { focus: current } : {}), ...(snapshot ? { ai: snapshot } : {}) };
  };
  const notify = (): void => { const state = read(); for (const listener of [...listeners]) listener(state); };
  const refresh = createRefresh(context, cache, notify);
  const subscriptions = watchChanges(controller, ai, refresh, notify);
  void Promise.all([refresh.statuses(LOCATED), refresh.device(), ai.refresh()]);
  return {
    watch(listener) {
      listeners.add(listener);
      listener(read());
      return () => { listeners.delete(listener); };
    },
    set: (id, value) => writeEntry(context, id, value, notify),
    ai: (op) => ai.run(op),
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
function servePanel(panel: vscode.WebviewPanel, context: vscode.ExtensionContext, controller: LibraryRootController, logger: ILogger | undefined, ai: AiSettingsHost): OpenPanel {
  const settings = createSettingsSource(context, controller, ai);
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
async function openSettingsTab(context: vscode.ExtensionContext, controller: LibraryRootController, logger: ILogger | undefined, ai: AiSettingsHost, category: unknown): Promise<void> {
  if (current) { current.focus(category); current.panel.reveal(); return; }
  const { extensionUri } = context;
  const panel = vscode.window.createWebviewPanel("labshelfSettings", "Settings", vscode.ViewColumn.Active, {
    enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [settingsBundleDirectory(extensionUri), webviewChunksDir(extensionUri)],
  });
  panel.iconPath = createTabIcon(extensionUri);
  current = servePanel(panel, context, controller, logger, ai);
  current.focus(category);
  panel.webview.html = await settingsHtml(panel.webview, extensionUri);
}

/** The size on disk of the index database and its write-ahead log; undefined when there is none. */
async function databaseBytes(file: string | undefined): Promise<number | undefined> {
  if (!file) return undefined;
  const sizes = await Promise.all([file, `${file}-wal`].map(async (name) => (await vscode.workspace.fs.stat(vscode.Uri.file(name)).then((s) => s.size, () => 0))));
  return sizes.reduce((a, b) => a + b, 0);
}

/** The AI category's host over this VS Code, built once on the first open of Settings so its tests and models outlive a closed tab. */
function aiSettingsHostOf(context: vscode.ExtensionContext, controller: LibraryRootController, ai: { store: AiSettingsStore; service: AiServiceHolder }): () => AiSettingsHost {
  let host: AiSettingsHost | undefined;
  return () => host ??= (() => {
    const built = createAiSettingsHost({
      ...ai,
      desktop: () => desktop,
      indexEnabled: () => vscode.workspace.getConfiguration("labshelf.ai").get<boolean>("enabled") !== false,
      setIndexEnabled: (enabled) => writeSetting("labshelf.ai.enabled", enabled),
      indexBytes: () => databaseBytes(controller.currentServices()?.aiDatabasePath),
      fetch: postFetch,
      today: () => new Date().toISOString().slice(0, 10),
      showError: (message) => { void vscode.window.showErrorMessage(message); },
    });
    context.subscriptions.push({ dispose: built.dispose });
    return built;
  })();
}

/** Registers labshelf.settings, the gear of the LabShelf sidebar (an optional category id opens that category), and labshelf.openSettings, the same settings in VS Code's own page. */
export function registerSettingsTab(
  context: vscode.ExtensionContext, controller: LibraryRootController, getLogger: () => ILogger | undefined, ai: { store: AiSettingsStore; service: AiServiceHolder },
): void {
  const aiHost = aiSettingsHostOf(context, controller, ai);
  context.subscriptions.push(
    vscode.commands.registerCommand(SETTINGS_COMMAND, (category?: unknown) => openSettingsTab(context, controller, getLogger(), aiHost(), category)),
    vscode.commands.registerCommand("labshelf.openSettings", () => vscode.commands.executeCommand("workbench.action.openSettings", "labshelf")),
  );
}
