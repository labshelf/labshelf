// The Tools settings service on Node: builds each tool's row (system copy with its version, LabShelf's copy with its size, the copy in use, the choice, the actions),
// runs install, reinstall, remove, test, reveal and the Wolfram activation, lists and changes libraries, stores the choice, and measures and clears the host's caches.
import * as os from "node:os";

import { isToolLocked, readToolPreferences, runCancellable, writeToolPreference } from "../../latex/node/index.js";
import type { ILogger } from "../../ports/index.js";
import { pickToolSource, type ToolAction, type ToolCache, type ToolId, type ToolLibraryList, type ToolPreference, type ToolStatus } from "../toolsModel.js";
import { clearFolder, measureFolder, removeManagedCopy } from "./toolDisk.js";
import type { ToolDriver, ToolProgress } from "./toolDrivers.js";

/** A folder the host keeps to work faster; `keep` names files that are the user's and survive a clear (a dictionary's `words.txt`). */
export interface ToolCacheLocation { id: string; label: string; description: string; path: string; keep?: string[] }

/** Runs a program with a time limit; tests inject a fake. */
export type ToolRun = (executable: string, args: string[], timeoutMs: number) => Promise<{ code: number | null; output: string }>;

export interface ToolsServiceOptions {
  toolsDir: string;
  drivers: ToolDriver[];
  logger: ILogger;
  /** The path settings that override the search, by tool, read at each status. */
  overrides?: () => Partial<Record<ToolId, string>>;
  caches?: () => ToolCacheLocation[];
  /** Shows a path in the system's file manager. */
  reveal?: (path: string) => Promise<void>;
  /** Opens a terminal running a program the user talks to (the Wolfram ID sign-in); without it Activate says what to run. */
  openTerminal?: (name: string, executable: string, args: string[]) => Promise<void>;
  run?: ToolRun;
}

/** How an action ended; `warning` marks one that worked with a caveat, shown in the warning tone. */
export interface ToolActionOutcome { ok: boolean; text: string; warning?: boolean }

export interface ToolsService {
  status(): Promise<ToolStatus[]>;
  caches(): Promise<ToolCache[]>;
  setPreference(id: ToolId, preference: ToolPreference): Promise<void>;
  run(id: ToolId, action: ToolAction, onProgress: ToolProgress): Promise<ToolActionOutcome>;
  /** Clears one cache by id, or every cache with `all`. */
  clearCache(id: string): Promise<void>;
  /** Forgets the versions read so far, so the next status asks the programs again. */
  forgetVersions(): void;
  /** The libraries of the tool's copy in use. */
  libraries(id: ToolId): Promise<ToolLibraryList>;
  changeLibrary(id: ToolId, change: "install" | "remove", name: string, onProgress: ToolProgress): Promise<ToolActionOutcome>;
}

const VERSION_TIMEOUT_MS = 8_000;
const TEST_TIMEOUT_MS = 60_000;

const defaultRun: ToolRun = (executable, args, timeoutMs) => runCancellable(executable, args, os.tmpdir(), new AbortController().signal, { timeoutMs });

/** The version in a program's version output: TeX Live's year for TeX, else the first dotted number. */
export function parseToolVersion(id: ToolId, output: string): string | undefined {
  if (id === "tex") {
    const year = /TeX Live (\d{4})/.exec(output);
    if (year) return `TeX Live ${year[1]}`;
  }
  return /(\d+\.\d+(?:\.\d+)*)/.exec(output)?.[1];
}

const firstLine = (text: string): string => text.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";

export function createToolsService(options: ToolsServiceOptions): ToolsService {
  const { drivers, logger, toolsDir } = options;
  const run = options.run ?? defaultRun;
  const versions = new Map<string, Promise<string | undefined>>();
  const driverOf = (id: ToolId): ToolDriver => {
    const driver = drivers.find((candidate) => candidate.id === id);
    if (!driver) throw new Error(`No tool named ${id}`);
    return driver;
  };

  const versionOf = (driver: ToolDriver, program: string): Promise<string | undefined> => {
    const key = `${driver.id}:${program}`;
    let known = versions.get(key);
    if (!known) {
      const command = driver.versionCommand(program);
      const asked = () => run(command.executable, command.args, VERSION_TIMEOUT_MS).then((outcome) => parseToolVersion(driver.id, outcome.output), () => undefined);
      known = driver.systemVersion
        ? driver.systemVersion(program).then((version) => version ?? asked(), asked)
        : asked();
      versions.set(key, known);
    }
    return known;
  };

  async function rowOf(driver: ToolDriver, preferences: Record<ToolId, ToolPreference>): Promise<ToolStatus> {
    const override = options.overrides?.()[driver.id]?.trim() || undefined;
    const [systemPath, labshelf, locked, detail] = await Promise.all([
      driver.system(override), driver.labshelf(), driver.lockFolder ? isToolLocked(driver.lockFolder) : Promise.resolve(false),
      driver.detail?.() ?? Promise.resolve(undefined),
    ]);
    const extraActions = (await driver.extraActions?.(systemPath)) ?? [];
    if (labshelf.installed && labshelf.folder) labshelf.bytes = await measureFolder(labshelf.folder);
    const version = systemPath ? await versionOf(driver, systemPath) : undefined;
    const preference = driver.choice ? preferences[driver.id] : undefined;
    // An explicit path setting wins over the choice, as at resolution.
    const inUse = override && systemPath ? "system"
      : preference ? pickToolSource(preference, systemPath !== undefined, labshelf.installed)
        : systemPath ? "system" : labshelf.installed ? "labshelf" : undefined;
    const actions: ToolAction[] = [];
    if (labshelf.installable && !labshelf.installed && driver.install) actions.push("install");
    if (labshelf.installed) actions.push("reinstall", "remove");
    actions.push(...extraActions);
    if (inUse) actions.push("test");
    if (labshelf.installed || systemPath) actions.push("reveal");
    return {
      id: driver.id, name: driver.name, labshelf, actions, locked,
      ...(systemPath ? { system: { path: systemPath, ...(version ? { version } : {}) } } : {}),
      ...(inUse ? { inUse } : {}),
      ...(preference ? { preference } : {}),
      ...(detail ? { detail } : {}),
      ...(driver.downloadUrl ? { downloadUrl: driver.downloadUrl } : {}),
      ...(driver.pathSetting ? { pathSetting: driver.pathSetting } : {}),
      ...(driver.capabilities ? { capabilities: driver.capabilities } : {}),
    };
  }

  async function test(row: ToolStatus, driver: ToolDriver): Promise<ToolActionOutcome> {
    const program = programInUse(row);
    if (!program) return { ok: false, text: `No ${driver.name} to test.` };
    if (driver.customTest) return driver.customTest(program);
    const check = driver.test(program);
    try {
      const outcome = await run(check.executable, check.args, TEST_TIMEOUT_MS);
      const passed = outcome.code === 0 && (check.expect === undefined || outcome.output.includes(check.expect));
      if (passed) return { ok: true, text: `${driver.name} works${firstLine(outcome.output) ? `: ${firstLine(outcome.output)}` : ""}` };
      return { ok: false, text: `${driver.name} failed (exit code ${String(outcome.code)}): ${outcome.output.trim().slice(-400) || "no output"}` };
    } catch (error) {
      return { ok: false, text: `${driver.name} could not run: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  const programInUse = (row: ToolStatus): string | undefined => (row.inUse === "system" ? row.system?.path : row.inUse === "labshelf" ? row.labshelf.path : undefined);

  async function activate(row: ToolStatus, driver: ToolDriver): Promise<ToolActionOutcome> {
    const program = programInUse(row);
    if (!program || !driver.activateCommand) return { ok: false, text: `No ${driver.name} to activate.` };
    const command = driver.activateCommand(program);
    const typed = [command.executable, ...command.args].map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(" ");
    if (!options.openTerminal) return { ok: true, text: `Open a terminal and run ${typed}, then sign in with your Wolfram ID.` };
    await options.openTerminal(`Activate ${driver.name}`, command.executable, command.args);
    return { ok: true, text: "Sign in with your Wolfram ID in the terminal, then press Check licence." };
  }

  async function act(driver: ToolDriver, action: ToolAction, onProgress: ToolProgress): Promise<ToolActionOutcome> {
    const row = await rowOf(driver, await readToolPreferences(toolsDir));
    const { folder } = row.labshelf;
    switch (action) {
      case "test": return test(row, driver);
      case "activate": return activate(row, driver);
      case "reveal": {
        const target = row.inUse === "system" || !row.labshelf.installed ? row.system?.path : folder;
        if (!target || !options.reveal) return { ok: false, text: "Nothing to show." };
        await options.reveal(target);
        return { ok: true, text: "" };
      }
      case "remove": {
        if (!folder || !driver.lockFolder) return { ok: false, text: `LabShelf cannot remove ${driver.name}.` };
        await removeManagedCopy(driver.name, folder, driver.lockFolder, logger);
        return { ok: true, text: `Removed LabShelf's ${driver.name}.` };
      }
      case "install":
        if (!driver.install) return { ok: false, text: `LabShelf cannot install ${driver.name}.` };
        await driver.install(onProgress);
        return { ok: true, text: `Installed LabShelf's ${driver.name}.` };
      case "reinstall":
        if (driver.reinstall) { await driver.reinstall(onProgress); } else {
          if (!driver.install || !folder || !driver.lockFolder) return { ok: false, text: `LabShelf cannot reinstall ${driver.name}.` };
          await removeManagedCopy(driver.name, folder, driver.lockFolder, logger);
          await driver.install(onProgress);
        }
        return { ok: true, text: `Reinstalled LabShelf's ${driver.name}.` };
      default:
        if (!driver.runExtra || !row.actions.includes(action)) return { ok: false, text: "That does not apply here." };
        return { ok: true, text: (await driver.runExtra(action, onProgress, programInUse(row))) || "Done." };
    }
  }

  return {
    async status() {
      const preferences = await readToolPreferences(toolsDir);
      return Promise.all(drivers.map((driver) => rowOf(driver, preferences)));
    },
    async caches() {
      const locations = options.caches?.() ?? [];
      return Promise.all(locations.map(async ({ id, label, description, path, keep }) => ({ id, label, description, path, bytes: await measureFolder(path, keep) })));
    },
    setPreference: (id, preference) => writeToolPreference(toolsDir, id, preference),
    async run(id, action, onProgress) {
      const driver = driverOf(id);
      try {
        return await act(driver, action, onProgress);
      } catch (error) {
        await logger.error("ToolsSettings", error, { tool: id, action });
        return { ok: false, text: error instanceof Error ? error.message : String(error) };
      } finally {
        versions.clear();
      }
    },
    async clearCache(id) {
      const locations = (options.caches?.() ?? []).filter((location) => id === "all" || location.id === id);
      for (const location of locations) await clearFolder(location.path, location.keep);
      await logger.log("INFO", "ToolsSettings", "Cleared caches", { caches: locations.map((location) => location.id) });
    },
    forgetVersions: () => versions.clear(),
    async libraries(id) {
      const driver = driverOf(id);
      if (!driver.libraries) throw new Error(`${driver.name} has no libraries here.`);
      const row = await rowOf(driver, await readToolPreferences(toolsDir));
      const program = programInUse(row);
      if (!program || !row.inUse) throw new Error(`No ${driver.name} is in use.`);
      return driver.libraries.list(row.inUse, program);
    },
    async changeLibrary(id, change, name, onProgress) {
      const driver = driverOf(id);
      try {
        const row = await rowOf(driver, await readToolPreferences(toolsDir));
        const program = programInUse(row);
        if (!driver.libraries?.change || !program || !row.inUse) return { ok: false, text: `LabShelf cannot change ${driver.name}'s libraries here.` };
        await driver.libraries.change(row.inUse, program, change, name, onProgress);
        await logger.log("INFO", "ToolsSettings", `${change === "install" ? "Installed" : "Removed"} a library`, { tool: id, source: row.inUse, name });
        return { ok: true, text: `${change === "install" ? "Installed" : "Removed"} ${name}.` };
      } catch (error) {
        await logger.error("ToolsSettings", error, { tool: id, action: `${change} library`, name });
        return { ok: false, text: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}
