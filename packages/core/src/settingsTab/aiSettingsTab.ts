// What the AI category of Settings shows and asks of a host: the app's connections, which have a key, the notices of keys added in another app,
// the state of each function's methods and the results of the last tests; and the operations its cards run.
import type { AiConnection, AiKeyNotice, AiProviderKind, AiSettings } from "../ai/aiSettings.js";
import type { SettingsTabStatus } from "./settingsTab.js";

/** pix2tex on this machine, as the Read images card shows it. `failed` means installed but its last test did not read the sample. */
export type Pix2texState = "working" | "installed" | "failed" | "missing" | "unsupported" | "installing";

/** The Similar papers index, as its card shows it. */
export interface AiIndexInfo {
  /** Papers with at least one indexed chunk. */
  papers: number;
  /** Size of the index database on disk. */
  bytes: number;
  /** The embedding model the index was built with, e.g. `labshelf/hash-bow-384`. */
  model: string;
}

export interface AiSettingsSnapshot {
  settings: AiSettings;
  /** Connection ids whose key is stored in this app. */
  keys: string[];
  notices: AiKeyNotice[];
  /** False in the browser without LabShelf Helper: AI features need a desktop side, and the cards say so instead of their controls. */
  available: boolean;
  /** Which function cards this host offers; the Glossary card shows only where `glossary` is true. */
  functions: { readImages: boolean; similar: boolean; glossary?: boolean };
  /** pix2tex on this machine; absent where the host cannot run it. */
  pix2tex?: { state: Pix2texState; detail?: string };
  /** The Similar papers switch and index; absent where the host has no Related list. */
  index?: { enabled: boolean; info?: AiIndexInfo; rebuilding?: boolean };
  /** Model ids per connection from its last successful Test connection, for the model pickers. */
  models: Record<string, string[]>;
  /**
   * The result of the last test by target: `connection:<id>`, `readImages.ai`, `readImages.pix2tex`, `similar`, `glossary`. A test that is running reads
   * `{ text: "Testing…", tone: "idle" }`.
   */
  tests: Record<string, SettingsTabStatus>;
}

export type AiTestTarget = `connection:${string}` | "readImages.ai" | "readImages.pix2tex" | "similar" | "glossary";

/** An operation of the AI cards. Settings changes carry the whole new settings, so the host stores them as they are. */
export type AiSettingsOp =
  /** Adds or changes a connection; `key` stores a new key (an empty string removes it), absent keeps the stored one. */
  | { op: "saveConnection"; connection: AiConnection; key?: string }
  | { op: "removeConnection"; id: string }
  | { op: "setSettings"; settings: AiSettings }
  | { op: "test"; target: AiTestTarget }
  | { op: "installPix2tex" }
  | { op: "dismissNotice"; provider: AiProviderKind }
  | { op: "setIndexEnabled"; enabled: boolean }
  | { op: "rebuildIndex" };
