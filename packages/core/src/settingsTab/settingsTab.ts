// Describes the Settings tab: the sections and fields it shows, the port it acts through, and the messages that carry the port across a webview.
import type { MessageEnd } from "../libraryUi/protocol/index.js";

export type SettingsTabValue = boolean | number | string | string[];

/** How a field is edited: a switch, a number, free text, one of a few values, or a list of words. */
export type SettingsTabFieldKind = "boolean" | "number" | "text" | "pick" | "list";

export interface SettingsTabOption {
  value: string;
  /** Shown under the picker while this option is chosen. */
  description?: string;
}

export interface SettingsTabField {
  /** The setting's full key, e.g. `labshelf.reader.vimKeys`. */
  key: string;
  label: string;
  /** Plain text where `code` spans read as inline code. */
  description: string;
  kind: SettingsTabFieldKind;
  value: SettingsTabValue;
  /** False when the user changed it; the field then offers Reset. */
  isDefault: boolean;
  min?: number;
  max?: number;
  options?: SettingsTabOption[];
}

export interface SettingsTabSection {
  id: string;
  title: string;
  fields: SettingsTabField[];
}

export interface SettingsTabState {
  /** The open library's folder; undefined with no library open. */
  libraryPath: string | undefined;
  sections: SettingsTabSection[];
}

/** What the Settings view reads and runs; the host implements it over its own configuration. */
export interface SettingsTabPort {
  /** Calls `listener` with the state once it is read, then after each change; returns what stops it. */
  watch(listener: (state: SettingsTabState) => void): () => void;
  /** Undefined goes back to the default. */
  set(key: string, value: SettingsTabValue | undefined): Promise<void>;
  changeLibrary(): Promise<void>;
  /** Opens the same settings in the editor's own settings page. */
  openInEditor(): Promise<void>;
}

// ---- Webview messages
export type SettingsTabToHost =
  | { type: "settingsTab.ready" }
  | { type: "settingsTab.set"; key: string; value?: SettingsTabValue }
  | { type: "settingsTab.changeLibrary" }
  | { type: "settingsTab.openInEditor" };

export type HostToSettingsTab = { type: "settingsTab.state"; state: SettingsTabState };

/** Answers a Settings view across a message channel; returns what stops answering. */
export function serveSettingsTab(end: MessageEnd<HostToSettingsTab, SettingsTabToHost>, port: SettingsTabPort): () => void {
  let stopWatch: (() => void) | undefined;
  const stop = end.subscribe((message) => {
    switch (message.type) {
      case "settingsTab.ready":
        stopWatch?.();
        stopWatch = port.watch((state) => end.post({ type: "settingsTab.state", state }));
        return;
      case "settingsTab.set": void port.set(message.key, message.value); return;
      case "settingsTab.changeLibrary": void port.changeLibrary(); return;
      case "settingsTab.openInEditor": void port.openInEditor(); return;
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
    set: async (key, value) => { end.post(value === undefined ? { type: "settingsTab.set", key } : { type: "settingsTab.set", key, value }); },
    changeLibrary: async () => { end.post({ type: "settingsTab.changeLibrary" }); },
    openInEditor: async () => { end.post({ type: "settingsTab.openInEditor" }); },
  };
}
