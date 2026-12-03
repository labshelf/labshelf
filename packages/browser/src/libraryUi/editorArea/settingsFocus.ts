// Carries a category to the Settings tab of the library page, e.g. Account from the sidebar's person button, whether the tab is open yet or not.
import type { SettingsCategoryId } from "@labshelf/core";

interface Focusable { focus(category: unknown): void }

let shown: Focusable | undefined;
let pending: SettingsCategoryId | undefined;

/** Shows `category` in the Settings tab, now or once it mounts; the caller opens the tab. */
export function requestSettingsCategory(category: SettingsCategoryId): void {
  if (shown) shown.focus(category); else pending = category;
}

/** The mounted tab takes the asks, starting with one that waited for it; returns what detaches it. */
export function attachSettingsFocus(port: Focusable): () => void {
  shown = port;
  if (pending) { port.focus(pending); pending = undefined; }
  return () => { if (shown === port) shown = undefined; };
}
