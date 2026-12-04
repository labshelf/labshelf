// Describes the programs LabShelf runs or downloads, as the Settings tab shows them: which copy is found on the system, which one LabShelf installed,
// which one is in use and why, what the user can do with each, and the caches beside them; plus the port a host implements and the messages that carry it across a webview.
// CONTRACT: documents/contracts/managed-tools.md#preferences
import type { MessageEnd } from "../libraryUi/protocol/index.js";

export type ToolId = "tex" | "python" | "r" | "wolfram" | "pandoc" | "chromium" | "pix2tex";

export const TOOL_IDS: readonly ToolId[] = ["tex", "python", "r", "wolfram", "pandoc", "chromium", "pix2tex"];

/** Which copy a tool uses: the system's when found, else LabShelf's (automatic), or only the one named. */
export type ToolPreference = "automatic" | "system" | "labshelf";

const TOOL_PREFERENCES: readonly ToolPreference[] = ["automatic", "system", "labshelf"];

export type ToolSource = "system" | "labshelf";

/**
 * The copy to use: under `automatic` the system copy when found, else LabShelf's; a named source only when present, so a choice never quietly
 * runs the other copy. Undefined when nothing fits.
 */
export function pickToolSource(preference: ToolPreference, hasSystem: boolean, hasLabShelf: boolean): ToolSource | undefined {
  if (preference === "system") return hasSystem ? "system" : undefined;
  if (preference === "labshelf") return hasLabShelf ? "labshelf" : undefined;
  return hasSystem ? "system" : hasLabShelf ? "labshelf" : undefined;
}

/** What a run says when the chosen copy is missing; it never falls back to the other copy. */
export function unmetChoiceText(name: string, preference: "system" | "labshelf"): string {
  return preference === "system"
    ? `${name}: the system copy is chosen but none was found. Change it in Settings > Tools.`
    : `${name}: the LabShelf copy is chosen but it is not installed. Install it or change the choice in Settings > Tools.`;
}

export function isToolPreference(value: unknown): value is ToolPreference {
  return typeof value === "string" && (TOOL_PREFERENCES as readonly string[]).includes(value);
}

/** A copy found on the system. */
export interface ToolSystemCopy {
  path: string;
  /** Undefined when the version command failed or timed out. */
  version?: string;
}

/** LabShelf's copy, in the shared tools folder. */
export interface ToolLabShelfCopy {
  installed: boolean;
  /** False where LabShelf has no build for this computer or cannot install the tool at all (Wolfram, and R until its install exists). */
  installable: boolean;
  version?: string;
  /** The program, when installed. */
  path?: string;
  /** The folder it lives in, for Reveal and Remove. */
  folder?: string;
  /** Its size on disk, when installed. */
  bytes?: number;
  /** What an install downloads, when known. */
  downloadBytes?: number;
}

/**
 * What a row offers: the common ones, the TeX ones and the Wolfram ones. `installAllPackages` and `installTexLive` apply to LabShelf's TeX only;
 * `test` runs a trivial program with the copy in use; `activate` opens a terminal for the Wolfram ID sign-in and `checkLicence` asks the kernel
 * whether it is activated. `installLibrary` and `removeLibrary` only name the activity of a library change.
 */
export type ToolAction = "install" | "reinstall" | "remove" | "test" | "reveal" | "installAllPackages" | "installTexLive" | "activate" | "checkLicence"
  | "installLibrary" | "removeLibrary";

/** What a running action says, and how its last run ended; one per tool. */
export type ToolActivity =
  | { state: "running"; action: ToolAction; message?: string; fraction?: number }
  | { state: "done"; action: ToolAction; ok: boolean; text: string; warning?: boolean };

/** Optional abilities a row may have; later waves fill them in without reshaping the row. */
export interface ToolCapabilities {
  /** The row lists the tool's libraries (Python, R). */
  libraries?: boolean;
  /** The row guides an install LabShelf cannot do itself, e.g. the free Wolfram Engine. */
  guide?: "wolframEngine";
}

export interface ToolStatus {
  id: ToolId;
  name: string;
  system?: ToolSystemCopy;
  labshelf: ToolLabShelfCopy;
  /** The copy the next run uses; undefined when none fits the preference. */
  inUse?: ToolSource;
  /** Undefined for a tool with no choice (pix2tex needs its own environment). */
  preference?: ToolPreference;
  actions: ToolAction[];
  /** True while an install or a run holds the tool's folder; Remove is then refused. */
  locked: boolean;
  /** One more line, e.g. TeX's kind and year or whether TinyTeX has every package. */
  detail?: string;
  /** The official download page, shown when nothing is found. */
  downloadUrl?: string;
  /** The Settings path field that overrides the search for this tool, when there is one. */
  pathSetting?: string;
  capabilities?: ToolCapabilities;
}

/** A folder LabShelf keeps to work faster; none holds user data, and each is downloaded or rebuilt when needed. */
export interface ToolCache {
  id: string;
  label: string;
  description: string;
  bytes: number;
  path: string;
}

/** One installed library; `origin` tells LabShelf R's conda-forge packages from those R built itself. */
export interface ToolLibrary { name: string; version: string; origin?: "conda" | "R" }

/** The libraries of the copy in use. TeX gives only a `count`; `canChange` is false for a copy LabShelf only reads (system Python). */
export interface ToolLibraryList {
  source: ToolSource;
  libraries: ToolLibrary[];
  count?: number;
  canChange: boolean;
  /** E.g. "Managed outside LabShelf" or that an install changes the user's R. */
  note?: string;
}

/** The libraries read for a row, or why they could not be. */
export type ToolLibrariesState = ToolLibraryList | { error: string };

/** A library name LabShelf passes to pip, micromamba or R: letters, digits and `._-`, starting with a letter or digit; never a flag, a path or a version spec. */
export function isLibraryName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name);
}

export interface ToolsState {
  tools: ToolStatus[];
  caches: ToolCache[];
  /** The shared tools folder. */
  toolsDir: string;
  /** By tool id, and `cache` for the caches. */
  activity: Partial<Record<ToolId | "cache", ToolActivity>>;
  /** By tool id, once the row's libraries were asked for. */
  libraries?: Partial<Record<ToolId, ToolLibrariesState>>;
}

/** What the Tools and Caches cards read and run; VS Code implements it in its extension host and the browser later through LabShelf Helper. */
export interface ToolsPort {
  /** Calls `listener` with the state once it is read, then after each change; returns what stops it. */
  watch(listener: (state: ToolsState) => void): () => void;
  /** Reads every tool and cache again. */
  refresh(): Promise<void>;
  setPreference(id: ToolId, preference: ToolPreference): Promise<void>;
  /** Runs an action; its progress and outcome arrive in the state's `activity`. */
  run(id: ToolId, action: ToolAction): Promise<void>;
  /** Clears one cache by id, or every cache. */
  clearCache(id: string | "all"): Promise<void>;
  /** Reads the libraries of the copy in use into the state's `libraries`. */
  listLibraries(id: ToolId): Promise<void>;
  /** Installs or removes one library by name; progress and outcome arrive in `activity`, the new list in `libraries`. */
  changeLibrary(id: ToolId, change: "install" | "remove", name: string): Promise<void>;
}

// ---- Webview messages
export type ToolsToHost =
  | { type: "tools.ready" }
  | { type: "tools.refresh" }
  | { type: "tools.preference"; id: ToolId; preference: ToolPreference }
  | { type: "tools.run"; id: ToolId; action: ToolAction }
  | { type: "tools.clearCache"; id: string }
  | { type: "tools.libraries"; id: ToolId }
  | { type: "tools.library"; id: ToolId; change: "install" | "remove"; name: string };

export type HostToTools = { type: "tools.state"; state: ToolsState };

/** Answers the Tools cards across a message channel; returns what stops answering. Messages of other views on the same channel are left alone. */
export function serveTools(end: MessageEnd<HostToTools, ToolsToHost>, port: ToolsPort): () => void {
  let stopWatch: (() => void) | undefined;
  const stop = end.subscribe((message) => {
    switch (message.type) {
      case "tools.ready":
        stopWatch?.();
        stopWatch = port.watch((state) => end.post({ type: "tools.state", state }));
        return;
      case "tools.refresh": void port.refresh(); return;
      case "tools.preference": void port.setPreference(message.id, message.preference); return;
      case "tools.run": void port.run(message.id, message.action); return;
      case "tools.clearCache": void port.clearCache(message.id); return;
      case "tools.libraries": void port.listLibraries(message.id); return;
      case "tools.library": void port.changeLibrary(message.id, message.change, message.name); return;
    }
  });
  return () => { stop(); stopWatch?.(); };
}

/** The view side of `serveTools`: calls resolve once sent, and the state the host posts afterwards updates the view. */
export function createToolsClient(end: MessageEnd<ToolsToHost, HostToTools>): ToolsPort {
  return {
    watch(listener) {
      const stop = end.subscribe((message) => { if (message.type === "tools.state") listener(message.state); });
      end.post({ type: "tools.ready" });
      return stop;
    },
    refresh: async () => { end.post({ type: "tools.refresh" }); },
    setPreference: async (id, preference) => { end.post({ type: "tools.preference", id, preference }); },
    run: async (id, action) => { end.post({ type: "tools.run", id, action }); },
    clearCache: async (id) => { end.post({ type: "tools.clearCache", id }); },
    listLibraries: async (id) => { end.post({ type: "tools.libraries", id }); },
    changeLibrary: async (id, change, name) => { end.post({ type: "tools.library", id, change, name }); },
  };
}
