// Where each Settings item of the browser lives: the extension's settings and reader preferences in storage.local, the theme, the library page's preferences and the PDF beside the source in localStorage.
import {
  DEFAULT_CONTACT_EMAIL, DEFAULT_PREFS, deriveCodeStyle, deriveRequestLanguage, isBoolean, isRequestLanguage, normalizeReaderPrefs,
  type ReaderPrefs, type SettingsTabEntry, type SettingsTabValue,
} from "@labshelf/core";
import type { ExtensionSettings, SidebarSections } from "../platform";
import { readThemePref, setThemePref } from "../platform";
import { createLocalStoragePrefs } from "../libraryUi";

/** What is read once per state: the two storage.local objects. The localStorage values are read as they are asked for. */
export interface SettingsSnapshot {
  settings: ExtensionSettings;
  reader: ReaderPrefs;
}

/** The writes a binding can ask for; each runs after the writes before it. */
export interface SettingsWrites {
  settings(patch: Partial<ExtensionSettings>): Promise<void>;
  reader(patch: Partial<ReaderPrefs>): Promise<void>;
}

export interface SettingsBinding {
  read(snapshot: SettingsSnapshot): SettingsTabEntry;
  /** Undefined writes the default back. */
  write(value: SettingsTabValue | undefined, writes: SettingsWrites, snapshot: SettingsSnapshot): Promise<void>;
}

const INLINE_SHOWN_KEY = "labshelf.inlinePreview.shown";
const READER_DEFAULTS = normalizeReaderPrefs(null);
const CODE_DEFAULTS = deriveCodeStyle({});

const entry = (value: SettingsTabValue, fallback: SettingsTabValue): SettingsTabEntry => ({ value, isDefault: JSON.stringify(value) === JSON.stringify(fallback) });

function readerBinding(field: keyof ReaderPrefs): SettingsBinding {
  return {
    read: (snapshot) => entry(snapshot.reader[field], READER_DEFAULTS[field]),
    write: (value, writes) => writes.reader({ [field]: value ?? READER_DEFAULTS[field] }),
  };
}

function settingsBinding<K extends "contactEmail" | "requesterName" | "requesterAffiliation" | "autoCompile" | "haltOnError" | "requestLanguage">(
  key: K, fallback: () => ExtensionSettings[K], accept: (value: unknown) => value is ExtensionSettings[K],
): SettingsBinding {
  return {
    read: (snapshot) => entry(snapshot.settings[key], fallback()),
    write: (value, writes) => writes.settings({ [key]: value !== undefined && accept(value) ? value : fallback() }),
  };
}

const isText = (value: unknown): value is string => typeof value === "string";
const isSchedule = (value: unknown): value is ExtensionSettings["autoCompile"] => value === "typing" || value === "save" || value === "off";

/** A switch over the library page's preferences in localStorage. */
function pagePrefsSwitch(read: () => boolean, write: (on: boolean) => void): SettingsBinding {
  return { read: () => entry(read(), true), write: async (value) => { write(value !== false); } };
}

function libraryBindings(): Record<string, SettingsBinding> {
  const prefs = createLocalStoragePrefs();
  return {
    "appearance.codeFont": { read: () => entry(prefs.codeStyle().codeFont, CODE_DEFAULTS.codeFont), write: async (value) => { prefs.saveCodeStyle({ codeFont: deriveCodeStyle({ codeFont: value }).codeFont }); } },
    "appearance.codeTheme": { read: () => entry(prefs.codeStyle().codeTheme, CODE_DEFAULTS.codeTheme), write: async (value) => { prefs.saveCodeStyle({ codeTheme: deriveCodeStyle({ codeTheme: value }).codeTheme }); } },
    "writing.mathPreview": pagePrefsSwitch(() => prefs.mathPreview(), (on) => prefs.saveMathPreview(on)),
    "writing.spelling": pagePrefsSwitch(() => prefs.spelling(), (on) => prefs.saveSpelling(on)),
    "library.defaultSort": { read: () => entry(prefs.load().sortKey, DEFAULT_PREFS.sortKey), write: async (value) => { prefs.save({ ...prefs.load(), sortKey: (value ?? DEFAULT_PREFS.sortKey) as typeof DEFAULT_PREFS.sortKey }); } },
    "library.sortDirection": {
      read: () => entry(prefs.load().sortDir === -1 ? "desc" : "asc", "asc"),
      write: async (value) => { prefs.save({ sortDir: value === "desc" ? -1 : 1 }); },
    },
    "library.columns": {
      read: () => entry(prefs.load().columns, DEFAULT_PREFS.columns),
      write: async (value) => { prefs.save({ columns: (Array.isArray(value) ? value : DEFAULT_PREFS.columns) as typeof DEFAULT_PREFS.columns }); },
    },
  };
}

const SIDEBAR_SECTIONS = ["library", "projects"] as const;

function sidebarBinding(): SettingsBinding {
  return {
    read: (snapshot) => entry(SIDEBAR_SECTIONS.filter((section) => snapshot.settings.sidebarSections[section]), [...SIDEBAR_SECTIONS]),
    write: async (value, writes) => {
      const chosen = Array.isArray(value) ? value : [...SIDEBAR_SECTIONS];
      const next: SidebarSections = { library: chosen.includes("library"), projects: chosen.includes("projects") };
      // One section always stays on; a choice of none is refused and the state shows the stored one again.
      if (next.library || next.projects) await writes.settings({ sidebarSections: next });
    },
  };
}

function readInlineShown(): boolean {
  try { return localStorage.getItem(INLINE_SHOWN_KEY) !== "false"; } catch { return true; }
}

/** Every Settings item the browser stores, by catalog id. */
export function createSettingsBindings(): Record<string, SettingsBinding> {
  const requestLanguage = (): ExtensionSettings["requestLanguage"] => deriveRequestLanguage(globalThis.navigator?.language);
  return {
    "appearance.theme": { read: () => entry(readThemePref(), "auto"), write: async (value) => { setThemePref(value === "light" || value === "dark" ? value : "auto"); } },
    ...libraryBindings(),
    "writing.inlinePreview": {
      read: () => entry(readInlineShown(), true),
      write: async (value) => { try { localStorage.setItem(INLINE_SHOWN_KEY, String(value !== false)); } catch { /* private window */ } },
    },
    "writing.autoCompile": settingsBinding("autoCompile", () => "typing", isSchedule),
    "writing.haltOnError": settingsBinding("haltOnError", () => false, isBoolean),
    "reader.defaultZoom": readerBinding("defaultZoom"),
    "reader.restorePosition": readerBinding("restorePosition"),
    "reader.toolbarAutoHide": readerBinding("toolbarAutoHide"),
    "reader.vimKeys": readerBinding("vimKeys"),
    "reader.hoverPreviews": readerBinding("hoverPreviews"),
    "reader.hoverDelayMs": readerBinding("hoverDelayMs"),
    "reader.citationStyle": readerBinding("citationStyle"),
    "library.sidebarSections": sidebarBinding(),
    "papers.contactEmail": settingsBinding("contactEmail", () => DEFAULT_CONTACT_EMAIL, (value): value is string => isText(value) && value.trim() !== ""),
    "papers.requesterName": settingsBinding("requesterName", () => "", isText),
    "papers.requesterAffiliation": settingsBinding("requesterAffiliation", () => "", isText),
    "papers.requestLanguage": settingsBinding("requestLanguage", requestLanguage, isRequestLanguage),
  };
}
