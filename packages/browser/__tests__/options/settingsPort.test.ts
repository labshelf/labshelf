/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Tests the browser's Settings port: it reads each store, writes and resets through the right one, keeps one sidebar section on, never sends an AI key back, and runs quick writes one after another.
const store: Record<string, unknown> = {};
const changeListeners = new Set<(changes: Record<string, unknown>, area: string) => void>();
jest.mock("webextension-polyfill", () => ({
  storage: {
    local: {
      get: async (key: string) => ({ [key]: store[key] }),
      set: async (items: Record<string, unknown>) => { Object.assign(store, JSON.parse(JSON.stringify(items))); },
      remove: async (key: string) => { delete store[key]; },
    },
    onChanged: { addListener: (l: never) => changeListeners.add(l), removeListener: (l: never) => changeListeners.delete(l) },
  },
}));

import type { SettingsTabState } from "@labshelf/core";
import { createBrowserSettingsPort } from "../../src/options/settingsPort";

const logger = { log: async () => undefined, error: async () => undefined };

/** The port and the state after the writes so far settle. */
async function open() {
  const port = createBrowserSettingsPort({ logger, panels: ["log"] });
  let latest: SettingsTabState | undefined;
  port.watch((state) => { latest = state; });
  const state = async (): Promise<SettingsTabState> => { await new Promise((resolve) => setTimeout(resolve, 0)); return latest!; };
  return { port, state };
}

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
  localStorage.clear();
});

describe("browser Settings port", () => {
  it("reads defaults from empty storage and lists its actions and panels", async () => {
    const { state } = await open();
    const current = await state();
    expect(current.values["reader.vimKeys"]).toEqual({ value: false, isDefault: true });
    expect(current.values["appearance.theme"]).toEqual({ value: "auto", isDefault: true });
    expect(current.values["library.sidebarSections"]).toEqual({ value: ["library", "projects"], isDefault: true });
    expect(current.values["ai.anthropicKey"]).toEqual({ value: "", isDefault: true, isSet: false });
    expect(current.values["reader.openBeside"]).toBeUndefined();
    expect(current.actions).toEqual(["decks.resetCalibration"]);
    expect(current.panels).toEqual(["log"]);
  });

  it("writes a reader preference and a page preference, then resets them to their defaults", async () => {
    const { port, state } = await open();
    await port.set("reader.hoverDelayMs", 600);
    await port.set("writing.mathPreview", false);
    expect((await state()).values["reader.hoverDelayMs"]).toEqual({ value: 600, isDefault: false });
    expect((await state()).values["writing.mathPreview"]).toEqual({ value: false, isDefault: false });
    await port.set("reader.hoverDelayMs", undefined);
    await port.set("writing.mathPreview", undefined);
    expect((await state()).values["reader.hoverDelayMs"]?.isDefault).toBe(true);
    expect((await state()).values["writing.mathPreview"]).toEqual({ value: true, isDefault: true });
  });

  it("keeps one sidebar section on, refusing a choice of none", async () => {
    const { port, state } = await open();
    await port.set("library.sidebarSections", ["projects"]);
    await port.set("library.sidebarSections", []);
    expect((await state()).values["library.sidebarSections"]?.value).toEqual(["projects"]);
  });

  it("stores an AI key but only says that one is set, and removes it", async () => {
    const { port, state } = await open();
    await port.setSecret("ai.openaiKey", "sk-test");
    const saved = await state();
    expect(saved.values["ai.openaiKey"]).toEqual({ value: "", isDefault: true, isSet: true });
    expect(JSON.stringify(saved)).not.toContain("sk-test");
    await port.setSecret("ai.openaiKey", undefined);
    expect((await state()).values["ai.openaiKey"]?.isSet).toBe(false);
  });

  it("runs quick writes to the settings object one after another, so none is lost", async () => {
    const { port, state } = await open();
    await Promise.all([
      port.set("papers.requesterName", "Ada"),
      port.set("papers.requesterAffiliation", "UCL"),
      port.set("writing.haltOnError", true),
      port.saveSettings({ proxies: [{ name: "Uni", template: ".ezproxy.uni.edu", enabled: true }] }),
    ]);
    const values = (await state()).values;
    expect([values["papers.requesterName"]?.value, values["papers.requesterAffiliation"]?.value, values["writing.haltOnError"]?.value]).toEqual(["Ada", "UCL", true]);
    expect((store["labshelf.settings"] as { proxies: unknown[] }).proxies).toHaveLength(1);
  });

  it("says when the poster ruler was calibrated and forgets it on reset", async () => {
    store["labshelf.decks.calibration"] = { pxPerMm: 3.8, measuredAt: "2026-05-01T10:00:00.000Z" };
    const { port, state } = await open();
    expect((await state()).notes?.["decks.resetCalibration"]?.tone).toBe("ok");
    await port.runAction("decks.resetCalibration");
    expect((await state()).notes?.["decks.resetCalibration"]).toEqual({ text: "Not calibrated on this device", tone: "idle" });
  });

  it("carries a category ask in the next state", async () => {
    const { port, state } = await open();
    port.focus("account");
    expect((await state()).focus).toEqual({ category: "account", seq: 1 });
    port.focus("nowhere");
    expect((await state()).focus).toEqual({ category: "account", seq: 1 });
  });
});
