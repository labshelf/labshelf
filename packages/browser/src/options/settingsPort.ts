// The Settings port of the browser: the catalog's settings over the extension's storage and the library page's localStorage, the AI category, and the poster calibration; writes run one after another, so two quick changes never overwrite each other.
import {
  createSettingsFocus, describeCalibration, type ILogger, type ReaderPrefs, type SettingsTabPort, type SettingsTabState, type SettingsTabStatus,
} from "@labshelf/core";
import type { ILatexHelper } from "@labshelf/core/helper";
import { AI_SETTINGS_STORAGE_KEY, bx, readSettings, updateSettings, type ExtensionSettings } from "../platform";
import { createBrowserAiSettings, type BrowserAiSettings } from "./aiSettingsPort";
import { loadReaderPrefs, writeReaderPrefs } from "../libraryUi";
import { createSettingsBindings, type SettingsSnapshot, type SettingsWrites } from "./settingsBindings";

const CALIBRATION_KEY = "labshelf.decks.calibration";
const RESET_CALIBRATION = "decks.resetCalibration";
/** The storage.local keys whose change another page makes shows here too. */
const WATCHED_KEYS = ["labshelf.settings", "labshelf.readerPrefs", "labshelf.aiKeys", AI_SETTINGS_STORAGE_KEY, CALIBRATION_KEY];

export interface BrowserSettingsPortOptions {
  logger: ILogger;
  /** The panels this page mounts, e.g. `account` in the library page or `accountLink` on the options page. */
  panels: string[];
  /** The page's LabShelf Helper; the AI features need it, so without it the AI cards say so. */
  helper?: () => ILatexHelper;
}

/** The note under the ruler's Reset, from the stored calibration. */
function calibrationNote(raw: unknown): SettingsTabStatus {
  const measuredAt = typeof raw === "object" && raw !== null ? (raw as { measuredAt?: unknown }).measuredAt : undefined;
  return describeCalibration(typeof measuredAt === "string" ? measuredAt : undefined);
}

/** A queue of writes: each starts once the one before has settled. */
function createWriteQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
}

async function readState(snapshot: SettingsSnapshot, bindings: ReturnType<typeof createSettingsBindings>, panels: string[], ai: BrowserAiSettings): Promise<SettingsTabState> {
  const values: SettingsTabState["values"] = {};
  for (const [id, binding] of Object.entries(bindings)) values[id] = binding.read(snapshot);
  const calibration = ((await bx.storage.local.get(CALIBRATION_KEY)) as Record<string, unknown>)[CALIBRATION_KEY];
  return { values, actions: [RESET_CALIBRATION], panels, notes: { [RESET_CALIBRATION]: calibrationNote(calibration) }, ai: await ai.snapshot() };
}

export interface BrowserSettingsPort extends SettingsTabPort {
  focus(category: unknown): void;
  /** Stores a settings patch from a panel, in the same queue as the port's own writes. */
  saveSettings(patch: Partial<ExtensionSettings>): Promise<void>;
  dispose(): void;
}

export function createBrowserSettingsPort(options: BrowserSettingsPortOptions): BrowserSettingsPort {
  const bindings = createSettingsBindings();
  const listeners = new Set<(state: SettingsTabState) => void>();
  const focus = createSettingsFocus();
  const enqueue = createWriteQueue();
  const snapshot = async (): Promise<SettingsSnapshot> => ({ settings: await readSettings(), reader: await loadReaderPrefs() });
  let reads = 0;
  const ai = createBrowserAiSettings({ logger: options.logger, ...(options.helper ? { helper: options.helper } : {}), changed: () => { void notify(); } });
  const notify = async (): Promise<void> => {
    // Reads overlap; only the latest one is shown, so an older read finishing late never puts back a value just changed.
    const read = ++reads;
    const state = await readState(await snapshot(), bindings, options.panels, ai);
    if (read !== reads) return;
    const current = focus.current();
    for (const listener of [...listeners]) listener(current ? { ...state, focus: current } : state);
  };
  const writes: SettingsWrites = {
    settings: (patch: Partial<ExtensionSettings>) => updateSettings(patch),
    reader: async (patch: Partial<ReaderPrefs>) => { await writeReaderPrefs(patch); },
  };
  const onStorage = (changes: Record<string, unknown>, area: string): void => {
    if (area === "local" && WATCHED_KEYS.some((key) => key in changes)) void notify();
  };
  const onLocalStorage = (): void => { void notify(); };
  bx.storage.onChanged.addListener(onStorage);
  window.addEventListener("storage", onLocalStorage);
  const run = (action: string, task: () => Promise<void>): Promise<void> => enqueue(task)
    .catch((error: unknown) => options.logger.error("options", error, { action }))
    .then(() => notify());
  return {
    watch(listener) { listeners.add(listener); void notify(); return () => { listeners.delete(listener); }; },
    set: (id, value) => run(`save ${id}`, async () => {
      const binding = bindings[id];
      if (!binding) return;
      await binding.write(value, writes, await snapshot());
      await options.logger.log("INFO", "options", "setting saved", { id });
    }),
    // The catalog has no secret field left: the AI keys come in with saveConnection. The provider's origin is asked for
    // before the queue, which may hold the op past the click whose gesture the browser grants it from.
    ai: (op) => {
      ai.prepare(op);
      return run(`ai ${op.op}`, () => ai.run(op));
    },
    runAction: (id) => run(id, async () => { if (id === RESET_CALIBRATION) await bx.storage.local.remove(CALIBRATION_KEY); }),
    browse: async () => undefined,
    saveSettings: async (patch) => { await enqueue(() => updateSettings(patch)); void notify(); },
    focus: (category) => { focus.ask(category); void notify(); },
    dispose: () => { listeners.clear(); bx.storage.onChanged.removeListener(onStorage); window.removeEventListener("storage", onLocalStorage); },
  };
}
