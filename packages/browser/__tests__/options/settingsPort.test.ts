/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Tests the browser's Settings port: it reads each store, writes and resets through the right one, keeps one sidebar section on, runs quick
// writes one after another, and reports and runs the AI category (keys by connection id never sent back, records through the Helper).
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

// What platform/extensionPort answers to runsOnSite: bx.ts reports site: false over this polyfill mock, so the site cases switch it on here.
let mockOnSite = false;
jest.mock("../../src/platform/extensionPort", () => ({
  ...jest.requireActual("../../src/platform/extensionPort"),
  runsOnSite: () => mockOnSite,
}));

import type { AiKeyRecords, SettingsTabState } from "@labshelf/core";
import type { HelperOcrResult, ILatexHelper } from "@labshelf/core/helper";
import { createBrowserSettingsPort } from "../../src/options/settingsPort";

const logger = { log: async () => undefined, error: async () => undefined };

/** The port and the state after the writes so far settle. */
async function open(helper?: ILatexHelper) {
  const port = createBrowserSettingsPort({ logger, panels: ["log"], ...(helper ? { helper: () => helper } : {}) });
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
    expect(current.values["ai.anthropicKey"]).toBeUndefined();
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

  it("says AI is unavailable without the Helper, and still lists the stored connections without their keys", async () => {
    store["labshelf.aiKeys"] = { openai: "sk-legacy" };
    const { state } = await open();
    const ai = (await state()).ai!;
    expect(ai.available).toBe(false);
    expect(ai.functions).toEqual({ readImages: true, similar: false, glossary: true });
    expect(ai.settings.connections).toEqual([{ id: "openai", provider: "openai", name: "OpenAI" }]);
    expect(ai.keys).toEqual(["openai"]);
    expect(ai.notices).toEqual([]);
    expect(ai.pix2tex).toBeUndefined();
    expect(JSON.stringify(ai)).not.toContain("sk-legacy");
  });
});

/** A ready helper with the given capabilities that keeps the key records in memory and answers ocr with `ocr`. */
function fakeHelper(capabilities: string[] = ["ocr", "aiKeyRecords"], ocr: HelperOcrResult = { ok: false, reason: "missing", message: "pix2tex is not installed." }) {
  let records: AiKeyRecords = { records: [] };
  const status = { state: "ready" as const, helperVersion: "1", host: "helper" as const, tex: { source: "none" as const, complete: false }, capabilities };
  const raw = {
    status: () => status,
    connect: jest.fn(async () => status),
    aiKeyRecordsRead: jest.fn(async () => records),
    aiKeyRecordsWrite: jest.fn(async (next: AiKeyRecords) => { records = next; return next; }),
    ocr: jest.fn(async () => ocr),
    installPix2tex: jest.fn(async () => undefined),
  };
  return { helper: raw as unknown as ILatexHelper, raw, records: () => records, setRecords: (next: AiKeyRecords) => { records = next; } };
}

describe("browser Settings port, AI category", () => {
  it("saves a connection with its key by connection id, records the key through the Helper, and never reports the key", async () => {
    const fake = fakeHelper();
    const { port, state } = await open(fake.helper);
    await port.ai!({ op: "saveConnection", connection: { id: "custom", provider: "custom", name: "Ollama", baseUrl: "http://localhost:11434/v1" }, key: "sk-local" });
    const ai = (await state()).ai!;
    expect(ai.available).toBe(true);
    expect(ai.settings.connections).toEqual([{ id: "custom", provider: "custom", name: "Ollama", baseUrl: "http://localhost:11434/v1" }]);
    expect(ai.keys).toEqual(["custom"]);
    expect(store["labshelf.aiKeys"]).toEqual({ custom: "sk-local" });
    expect(fake.records().records).toEqual([{ provider: "custom", app: "browser", addedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }]);
    expect(JSON.stringify(fake.raw.aiKeyRecordsWrite.mock.calls)).not.toContain("sk-local");
    expect(JSON.stringify(ai)).not.toContain("sk-local");
  });

  it("removes a key with an empty string, and a connection with its key and its pick", async () => {
    const { port, state } = await open(fakeHelper().helper);
    await port.ai!({ op: "saveConnection", connection: { id: "anthropic", provider: "anthropic", name: "Anthropic" }, key: "sk-ant-1" });
    await port.ai!({ op: "saveConnection", connection: { id: "anthropic", provider: "anthropic", name: "Work" }, key: "" });
    expect((await state()).ai!.keys).toEqual([]);
    expect((await state()).ai!.settings.connections[0]!.name).toBe("Work");
    await port.ai!({ op: "saveConnection", connection: { id: "anthropic", provider: "anthropic", name: "Work" }, key: "sk-ant-2" });
    const settings = (await state()).ai!.settings;
    await port.ai!({ op: "setSettings", settings: { ...settings, readImages: { ...settings.readImages, connectionId: "anthropic" } } });
    expect((await state()).ai!.settings.readImages.connectionId).toBe("anthropic");
    await port.ai!({ op: "removeConnection", id: "anthropic" });
    const ai = (await state()).ai!;
    expect(ai.settings.connections).toEqual([]);
    expect(ai.settings.readImages.connectionId).toBeUndefined();
    expect(store["labshelf.aiKeys"]).toEqual({});
  });

  it("shows a notice for a key added in VS Code and hides it with Don't use here", async () => {
    const fake = fakeHelper();
    fake.setRecords({ records: [{ provider: "anthropic", app: "vscode", addedOn: "2026-12-01" }] });
    const { port, state } = await open(fake.helper);
    expect((await state()).ai!.notices).toEqual([{ provider: "anthropic", app: "vscode", addedOn: "2026-12-01" }]);
    await port.ai!({ op: "dismissNotice", provider: "anthropic" });
    expect(fake.records().hidden).toEqual({ browser: ["anthropic"] });
    expect((await state()).ai!.notices).toEqual([]);
  });

  it("reads no notices from a Helper without the records capability", async () => {
    const fake = fakeHelper(["ocr"]);
    const { state } = await open(fake.helper);
    expect((await state()).ai!.notices).toEqual([]);
    expect(fake.raw.aiKeyRecordsRead).not.toHaveBeenCalled();
  });

  it("reports pix2tex installed until tested, missing when the Helper says so, and installs it", async () => {
    const fake = fakeHelper();
    const { port, state } = await open(fake.helper);
    expect((await state()).ai!.pix2tex).toEqual({ state: "installed" });
    await port.ai!({ op: "test", target: "readImages.pix2tex" });
    let ai = (await state()).ai!;
    expect(ai.pix2tex).toEqual({ state: "missing" });
    expect(ai.tests["readImages.pix2tex"]?.tone).toBe("error");
    await port.ai!({ op: "installPix2tex" });
    expect(fake.raw.installPix2tex).toHaveBeenCalledTimes(1);
    ai = (await state()).ai!;
    expect(ai.pix2tex).toEqual({ state: "installed" });
  });

  it("marks pix2tex failed when it answers with something else than the sample", async () => {
    const { port, state } = await open(fakeHelper(["ocr", "aiKeyRecords"], { ok: true, latex: "x" }).helper);
    await port.ai!({ op: "test", target: "readImages.pix2tex" });
    expect((await state()).ai!.pix2tex).toEqual({ state: "failed" });
  });

  it("tests the Read images AI method without a connection, and ignores the index operations", async () => {
    const { port, state } = await open(fakeHelper().helper);
    await port.ai!({ op: "test", target: "readImages.ai" });
    await port.ai!({ op: "rebuildIndex" });
    await port.ai!({ op: "setIndexEnabled", enabled: true });
    const ai = (await state()).ai!;
    expect(ai.tests["readImages.ai"]).toEqual({ text: "Add a connection first", tone: "error" });
    expect(ai.index).toBeUndefined();
  });

});

describe("browser Settings port, writes", () => {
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

// The website has no extension APIs: this file's polyfill mock has no permissions or runtime, so any call to bx.permissions or
// bx.runtime.getPlatformInfo throws, and the site paths must reach neither. The site is marked through runsOnSite (bx.site on the real page).
describe("6.2c options on the site", () => {
  beforeEach(() => { mockOnSite = true; });
  afterEach(() => { mockOnSite = false; });

  it("6.2c the Publisher sites card adds nothing and asks no permission", () => {
    const { mountSiteAccessSection } = jest.requireActual("../../src/options/siteAccessSection") as typeof import("../../src/options/siteAccessSection");
    const host = document.createElement("div");

    const dispose = mountSiteAccessSection(host);

    expect(host.childElementCount).toBe(0);
    expect(() => dispose()).not.toThrow();
  });

  it("6.2c a provider access request resolves true without bx.permissions", async () => {
    const { requestProviderAccess } = jest.requireActual("../../src/options/aiSettingsPort") as typeof import("../../src/options/aiSettingsPort");

    await expect(requestProviderAccess("https://llm.example.com/v1")).resolves.toBe(true);
  });

  it("6.2c readPlatformInfo reads navigator.userAgentData and falls back to the user agent string", () => {
    const { readPlatformInfo } = jest.requireActual("../../src/platform/platformInfo") as typeof import("../../src/platform/platformInfo");
    const nav = (userAgent: string, userAgentData?: { platform: string }) => ({ userAgent, userAgentData }) as unknown as Navigator;

    expect(readPlatformInfo(nav("x", { platform: "macOS" }))).toEqual({ os: "mac" });
    expect(readPlatformInfo(nav("x", { platform: "Windows" }))).toEqual({ os: "win" });
    expect(readPlatformInfo(nav("Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/130.0"))).toEqual({ os: "linux" });
    expect(readPlatformInfo(nav("Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:130.0) Gecko/20100101 Firefox/130.0"))).toEqual({ os: "mac" });
    expect(readPlatformInfo(nav("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/130.0"))).toEqual({ os: "win" });
    expect(readPlatformInfo(nav("something else"))).toEqual({ os: "other" });
  });
});
