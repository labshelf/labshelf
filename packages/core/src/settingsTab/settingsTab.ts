// Describes the Settings tab: what a host reports for the catalog's items, the port the view acts through, and the messages that carry the port across a webview.
import type { MessageEnd } from "../libraryUi/protocol/index.js";
import { resolveSettingsCategory, type SettingsCategoryId } from "./catalog.js";
import type { AiSettingsOp, AiSettingsSnapshot } from "./aiSettingsTab.js";

export type SettingsTabValue = boolean | number | string | string[];

export type SettingsTabTone = "ok" | "error" | "idle";

/** A line under a setting, e.g. where a program was found; the tone also shows as a dot, and the words carry the state on their own. */
export interface SettingsTabStatus {
  text: string;
  tone: SettingsTabTone;
}

/** What a host reports for one setting of the catalog it provides. */
export interface SettingsTabEntry {
  /** A secret's value is never sent: it reads "" and `isSet` tells whether one is stored. */
  value: SettingsTabValue;
  /** False when the user changed it; the row then offers Reset. */
  isDefault: boolean;
  isSet?: boolean;
  status?: SettingsTabStatus;
}

export interface SettingsTabState {
  /** The catalog's settings this host provides, by id; the others are not shown. */
  values: Record<string, SettingsTabEntry>;
  /** The catalog's actions this host can run. */
  actions: string[];
  /** The catalog's panels this host mounts; the view shows one only when it was given a mounter for it. */
  panels: string[];
  /** Lines under actions or panels, by id, e.g. when the poster ruler was calibrated. */
  notes?: Record<string, SettingsTabStatus>;
  /** A category the host asks the view to show; `seq` changes with every ask, so asking for the shown one again still scrolls it back up. */
  focus?: { category: SettingsCategoryId; seq: number };
  /** The AI category's connections and function cards; absent where the host has no AI features (the terminal). */
  ai?: AiSettingsSnapshot;
}

/** What the Settings view reads and runs; each host implements it over its own stores. */
export interface SettingsTabPort {
  /** Calls `listener` with the state once it is read, then after each change; returns what stops it. */
  watch(listener: (state: SettingsTabState) => void): () => void;
  /** Undefined goes back to the default. */
  set(id: string, value: SettingsTabValue | undefined): Promise<void>;
  /** Stores a secret; undefined removes it. The value goes one way only: the state never carries it back. */
  setSecret(id: string, value: string | undefined): Promise<void>;
  runAction(id: string): Promise<void>;
  /** Asks the host to pick a path for a path setting, e.g. with the system's file dialog; the host stores what is picked. */
  browse(id: string): Promise<void>;
  /** Runs an operation of the AI cards; the state the host reports afterwards shows its outcome. */
  ai?(op: AiSettingsOp): Promise<void>;
}

/** The note under the poster ruler's Reset: when this device was calibrated, or that it was not. */
export function describeCalibration(measuredAt: string | undefined): SettingsTabStatus {
  if (!measuredAt) return { text: "Not calibrated on this device", tone: "idle" };
  const date = new Date(measuredAt);
  return { text: `Calibrated on ${Number.isNaN(date.getTime()) ? measuredAt : date.toLocaleDateString()}`, tone: "ok" };
}

// ---- Webview messages
export type SettingsTabToHost =
  | { type: "settingsTab.ready" }
  | { type: "settingsTab.set"; id: string; value?: SettingsTabValue }
  | { type: "settingsTab.secret"; id: string; value?: string }
  | { type: "settingsTab.action"; id: string }
  | { type: "settingsTab.browse"; id: string }
  | { type: "settingsTab.ai"; op: AiSettingsOp };

export type HostToSettingsTab = { type: "settingsTab.state"; state: SettingsTabState };

/** Answers a Settings view across a message channel; returns what stops answering. Messages of other views on the same channel are left alone. */
export function serveSettingsTab(end: MessageEnd<HostToSettingsTab, SettingsTabToHost>, port: SettingsTabPort): () => void {
  let stopWatch: (() => void) | undefined;
  const stop = end.subscribe((message) => {
    switch (message.type) {
      case "settingsTab.ready":
        stopWatch?.();
        stopWatch = port.watch((state) => end.post({ type: "settingsTab.state", state }));
        return;
      case "settingsTab.set": void port.set(message.id, message.value); return;
      case "settingsTab.secret": void port.setSecret(message.id, message.value); return;
      case "settingsTab.action": void port.runAction(message.id); return;
      case "settingsTab.browse": void port.browse(message.id); return;
      case "settingsTab.ai": void port.ai?.(message.op); return;
    }
  });
  return () => { stop(); stopWatch?.(); };
}

/** The view side of `serveSettingsTab`: actions resolve once sent, and the state the host posts afterwards updates the view. */
export function createSettingsTabClient(end: MessageEnd<SettingsTabToHost, HostToSettingsTab>): SettingsTabPort {
  return {
    watch(listener) {
      const stop = end.subscribe((message) => { if (message.type === "settingsTab.state") listener(message.state); });
      end.post({ type: "settingsTab.ready" });
      return stop;
    },
    set: async (id, value) => { end.post(value === undefined ? { type: "settingsTab.set", id } : { type: "settingsTab.set", id, value }); },
    setSecret: async (id, value) => { end.post(value === undefined ? { type: "settingsTab.secret", id } : { type: "settingsTab.secret", id, value }); },
    runAction: async (id) => { end.post({ type: "settingsTab.action", id }); },
    browse: async (id) => { end.post({ type: "settingsTab.browse", id }); },
    ai: async (op) => { end.post({ type: "settingsTab.ai", op }); },
  };
}

/** A focus ask that only the next state carries: a host bumps it each time it is asked to show a category; an old category id lands on the one that holds its settings now. */
export function createSettingsFocus(): { ask(category: unknown): void; current(): SettingsTabState["focus"] } {
  let focus: SettingsTabState["focus"];
  return {
    ask(asked) { const category = resolveSettingsCategory(asked); if (category) focus = { category, seq: (focus?.seq ?? 0) + 1 }; },
    current: () => focus,
  };
}
