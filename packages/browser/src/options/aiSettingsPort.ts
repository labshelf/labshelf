// The AI category of the browser's Settings: the connections and function settings in storage.local, the keys by connection id, the notices of
// keys added in another app (records read through LabShelf Helper), pix2tex through the helper, and the Test results kept in memory.
// Without a ready helper the browser offers no AI feature, and the snapshot says so.
import {
  deriveAiKeyNotices, formatError, hideAiKeyNotice, recordAiKeyAdded, testAiConnection, testGlossaryAi, testPix2texReply, testReadImagesAi,
  type AiFetch, type AiProviderKind, type AiSettingsOp, type AiSettingsSnapshot, type ILogger, type Pix2texState, type SettingsTabStatus,
} from "@labshelf/core";
import { helperCanOcr, type HelperState, type ILatexHelper } from "@labshelf/core/helper";
import { createAiCredentialStore, readAiKeyRecords, readAiSettings, todayIso, updateAiKeyRecords, writeAiSettings } from "../platform";
import { readAiKeys } from "../platform/settings";

const MODULE = "options.ai";
const TESTING: SettingsTabStatus = { text: "Testing…", tone: "idle" };
// INVARIANT: the global fetch is called as a bare function; as a method of another object it throws Illegal invocation.
const aiFetch: AiFetch = (url, init) => fetch(url, init);

export interface BrowserAiSettingsOptions {
  logger: ILogger;
  /** The page's LabShelf Helper; without it (or while it is not ready) the AI cards say AI needs the Helper. */
  helper?: () => ILatexHelper;
  /** Asks the page to read and show the state again, e.g. once a test started. */
  changed(): void;
}

export interface BrowserAiSettings {
  snapshot(): Promise<AiSettingsSnapshot>;
  run(op: AiSettingsOp): Promise<void>;
}

export function createBrowserAiSettings(options: BrowserAiSettingsOptions): BrowserAiSettings {
  const { logger } = options;
  const credentials = createAiCredentialStore();
  const models: Record<string, string[]> = {};
  const tests: Record<string, SettingsTabStatus> = {};
  // pix2tex as the last test, install or ocr left it; undefined means installed and not tested.
  let pix2tex: Exclude<Pix2texState, "installed" | "unsupported"> | undefined;
  let connectTried = false;

  const helperOf = (): ILatexHelper | undefined => options.helper?.();
  /** The helper's status, connecting once when it is not known yet; a rejected connect counts as no helper. */
  const helperState = async (): Promise<HelperState | undefined> => {
    const helper = helperOf();
    if (!helper) return undefined;
    const known = helper.status();
    if (known !== undefined || connectTried) return known;
    connectTried = true;
    try {
      return await helper.connect();
    } catch (error) {
      void logger.log("WARN", MODULE, "LabShelf Helper is unreachable for AI settings", { error: formatError(error) });
      return undefined;
    }
  };
  const readyHelper = async (): Promise<ILatexHelper | undefined> => ((await helperState())?.state === "ready" ? helperOf() : undefined);

  const recordKeyAdded = async (provider: AiProviderKind): Promise<void> => {
    await updateAiKeyRecords(await readyHelper(), (records) => recordAiKeyAdded(records, provider, "browser", todayIso()));
  };

  const testTarget = async (target: string): Promise<SettingsTabStatus> => {
    const settings = await readAiSettings();
    if (target.startsWith("connection:")) {
      const id = target.slice("connection:".length);
      const connection = settings.connections.find((c) => c.id === id);
      if (!connection) return { text: "This connection no longer exists", tone: "error" };
      const result = await testAiConnection(connection, await credentials.get(id), aiFetch);
      if (result.status.tone === "ok") models[id] = result.models;
      return result.status;
    }
    if (target === "readImages.ai") return testReadImagesAi(settings, credentials, aiFetch);
    if (target === "glossary") return testGlossaryAi(settings, credentials, aiFetch);
    if (target === "readImages.pix2tex") {
      const helper = await readyHelper();
      if (!helper || !helperCanOcr(helper.status())) return { text: "pix2tex needs LabShelf Helper", tone: "error" };
      let missing = false;
      const status = await testPix2texReply(async (png) => {
        const result = await helper.ocr(png, new AbortController().signal);
        if (result.ok) return result.latex;
        if (result.reason === "missing") { missing = true; return undefined; }
        throw new Error(result.message);
      });
      pix2tex = status.tone === "ok" ? "working" : missing ? "missing" : "failed";
      if (missing) return { text: "pix2tex is not installed", tone: "error" };
      return status;
    }
    return { text: "Similar papers are not offered in the browser", tone: "error" };
  };

  return {
    async snapshot() {
      const state = await helperState();
      const ready = state?.state === "ready" ? helperOf() : undefined;
      const settings = await readAiSettings();
      const stored = await readAiKeys();
      const keyed = settings.connections.filter((c) => stored[c.id] !== undefined);
      const records = ready ? await readAiKeyRecords(ready).catch((error: unknown) => {
        void logger.log("WARN", MODULE, "The AI key records could not be read", { error: formatError(error) });
        return undefined;
      }) : undefined;
      const canOcr = helperCanOcr(state);
      return {
        settings,
        keys: keyed.map((c) => c.id),
        notices: records ? deriveAiKeyNotices(records, "browser", new Set(keyed.map((c) => c.provider))) : [],
        available: ready !== undefined,
        functions: { readImages: true, similar: false, glossary: true },
        ...(canOcr ? { pix2tex: { state: pix2tex ?? "installed" } } : {}),
        models: { ...models },
        tests: { ...tests },
      };
    },
    async run(op) {
      switch (op.op) {
        case "saveConnection": {
          const settings = await readAiSettings();
          const exists = settings.connections.some((c) => c.id === op.connection.id);
          const connections = exists ? settings.connections.map((c) => (c.id === op.connection.id ? op.connection : c)) : [...settings.connections, op.connection];
          await writeAiSettings({ ...settings, connections });
          if (op.key === "") await credentials.delete(op.connection.id);
          else if (op.key !== undefined) {
            await credentials.set(op.connection.id, op.key.trim());
            await recordKeyAdded(op.connection.provider);
          }
          return;
        }
        case "removeConnection": {
          const settings = await readAiSettings();
          const { connectionId: _images, ...readImages } = settings.readImages;
          const { connectionId: _similar, ...similar } = settings.similar;
          const { connectionId: _glossary, ...glossary } = settings.glossary;
          await writeAiSettings({
            ...settings,
            connections: settings.connections.filter((c) => c.id !== op.id),
            readImages: settings.readImages.connectionId === op.id ? readImages : settings.readImages,
            similar: settings.similar.connectionId === op.id ? similar : settings.similar,
            glossary: settings.glossary.connectionId === op.id ? glossary : settings.glossary,
          });
          await credentials.delete(op.id);
          delete models[op.id];
          delete tests[`connection:${op.id}`];
          return;
        }
        case "setSettings": await writeAiSettings(op.settings); return;
        case "test": {
          tests[op.target] = TESTING;
          options.changed();
          tests[op.target] = await testTarget(op.target).catch((error: unknown): SettingsTabStatus => ({ text: `Did not work · ${formatError(error)}`, tone: "error" }));
          return;
        }
        case "installPix2tex": {
          const helper = await readyHelper();
          if (!helper) return;
          pix2tex = "installing";
          options.changed();
          try {
            await helper.installPix2tex(() => undefined);
            pix2tex = undefined;
          } catch (error) {
            pix2tex = "missing";
            tests["readImages.pix2tex"] = { text: `Install failed · ${formatError(error)}`, tone: "error" };
          }
          return;
        }
        case "dismissNotice": {
          const provider = op.provider;
          await updateAiKeyRecords(await readyHelper(), (records) => hideAiKeyNotice(records, provider, "browser"));
          return;
        }
        // The browser has no Similar papers index.
        case "setIndexEnabled":
        case "rebuildIndex": return;
      }
    },
  };
}
