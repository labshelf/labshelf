// The Settings port of the browser: the catalog's settings over the extension's storage and the library page's localStorage, the AI keys, and the poster calibration; writes run one after another, so two quick changes never overwrite each other.
import {
  createSettingsFocus, describeCalibration, type AiProvider, type ILogger, type ReaderPrefs, type SettingsTabPort, type SettingsTabState, type SettingsTabStatus,
} from "@labshelf/core";
import { bx, createAiCredentialStore, readSettings, updateSettings, type ExtensionSettings } from "../platform";
import { loadReaderPrefs, writeReaderPrefs } from "../libraryUi";
import { createSettingsBindings, type SettingsSnapshot, type SettingsWrites } from "./settingsBindings";

const SECRETS: Readonly<Record<string, AiProvider>> = { "ai.anthropicKey": "anthropic", "ai.openaiKey": "openai" };
const CALIBRATION_KEY = "labshelf.decks.calibration";
const RESET_CALIBRATION = "decks.resetCalibration";
/** The storage.local keys whose change another page makes shows here too. */
const WATCHED_KEYS = ["labshelf.settings", "labshelf.readerPrefs", "labshelf.aiKeys", CALIBRATION_KEY];

export interface BrowserSettingsPortOptions {
  logger: ILogger;
  /** The panels this page mounts, e.g. `account` in the library page or `accountLink` on the options page. */
  panels: string[];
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

async function readState(snapshot: SettingsSnapshot, bindings: ReturnType<typeof createSettingsBindings>, panels: string[]): Promise<SettingsTabState> {
  const values: SettingsTabState["values"] = {};
  for (const [id, binding] of Object.entries(bindings)) values[id] = binding.read(snapshot);
  const credentials = createAiCredentialStore();
  for (const [id, provider] of Object.entries(SECRETS)) values[id] = { value: "", isDefault: true, isSet: (await credentials.get(provider)) !== undefined };
  const calibration = ((await bx.storage.local.get(CALIBRATION_KEY)) as Record<string, unknown>)[CALIBRATION_KEY];
  return { values, actions: [RESET_CALIBRATION], panels, notes: { [RESET_CALIBRATION]: calibrationNote(calibration) } };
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
  const notify = async (): Promise<void> => {
    // Reads overlap; only the latest one is shown, so an older read finishing late never puts back a value just changed.
    const read = ++reads;
    const state = await readState(await snapshot(), bindings, options.panels);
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
    setSecret: (id, value) => run(`save ${id}`, async () => {
      const provider = SECRETS[id];
      if (!provider) return;
      const credentials = createAiCredentialStore();
      if (value === undefined) await credentials.delete(provider); else await credentials.set(provider, value);
    }),
    runAction: (id) => run(id, async () => { if (id === RESET_CALIBRATION) await bx.storage.local.remove(CALIBRATION_KEY); }),
    browse: async () => undefined,
    saveSettings: async (patch) => { await enqueue(() => updateSettings(patch)); void notify(); },
    focus: (category) => { focus.ask(category); void notify(); },
    dispose: () => { listeners.clear(); bx.storage.onChanged.removeListener(onStorage); window.removeEventListener("storage", onLocalStorage); },
  };
}
