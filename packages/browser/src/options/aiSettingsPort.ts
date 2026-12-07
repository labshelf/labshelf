// The AI category of the browser's Settings: the connections and function settings in storage.local, the keys by connection id, the notices of
// keys added in another app (records read through LabShelf Helper), pix2tex through the helper, and the Test results kept in memory.
// Without a ready helper the browser offers no AI feature, and the snapshot says so. A save or test asks for the provider's origin before it.
import {
  AI_DEFAULT_VISION_MODELS, AI_PRESET_BASE_URLS, connectionBaseUrl, deriveAiKeyNotices, formatError, hideAiKeyNotice, recordAiKeyAdded, resolveAiUse, resolveAiUseWithKeys,
  testAiConnection, testGlossaryAi, testPix2texReply, testReadImagesAi,
  type AiConnection, type AiFetch, type AiProviderKind, type AiSettings, type AiSettingsOp, type AiSettingsSnapshot, type ILogger, type Pix2texState,
  type SettingsTabStatus,
} from "@labshelf/core";
import { helperCanOcr, type HelperState, type ILatexHelper } from "@labshelf/core/helper";
import {
  bx, createAiCredentialStore, isFixedApiUrl, readAiKeyRecords, readAiSettings, todayIso, updateAiKeyRecords, writeAiSettings,
} from "../platform";
import { runsOnSite } from "../platform/extensionPort";
import { readAiKeys } from "../platform/settings";

const MODULE = "options.ai";
const TESTING: SettingsTabStatus = { text: "Testing…", tone: "idle" };
// INVARIANT: the global fetch is called as a bare function; as a method of another object it throws Illegal invocation.
const aiFetch: AiFetch = (url, init) => fetch(url, init);
const NEEDS_ACCESS = "LabShelf needs access to ";

/** The origin a base URL is reached at, e.g. `http://localhost:11434`; undefined when it is no web address. */
function originOf(baseUrl: string): string | undefined {
  try {
    const url = new URL(baseUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/** The origins of the AI presets: the only providers the site's CSP lets the page reach. */
const PRESET_ORIGINS: ReadonlySet<string> = new Set(Object.values(AI_PRESET_BASE_URLS).map((url) => new URL(url).origin));
const CUSTOM_ON_SITE: SettingsTabStatus = { text: "Custom endpoints need the LabShelf extension or the Helper on labshelf.org.", tone: "error" };

/** Whether `connection` is one the website cannot reach: a base URL (custom connection) whose origin is no AI preset's, which the CSP blocks. */
function blockedOnSite(connection: AiConnection): boolean {
  if (!runsOnSite()) return false;
  const origin = originOf(connectionBaseUrl(connection));
  return origin !== undefined && !PRESET_ORIGINS.has(origin);
}

const needsAccess = (origin: string): SettingsTabStatus => ({ text: `${NEEDS_ACCESS}${origin} to reach this provider.`, tone: "error" });

/** The connection a test target reaches: the named one, or the one a feature would use (resolveAiUse) with the keys `hasKey` reports. */
function testedConnection(settings: AiSettings, target: string, hasKey: (connectionId: string) => boolean): AiConnection | undefined {
  if (target.startsWith("connection:")) return settings.connections.find((c) => c.id === target.slice("connection:".length));
  const pick = target === "readImages.ai" ? settings.readImages : target === "glossary" ? settings.glossary : undefined;
  const use = pick ? resolveAiUse(settings, pick, hasKey, AI_DEFAULT_VISION_MODELS) : undefined;
  return typeof use === "object" ? use.connection : undefined;
}

/** A provider's origin and the browser's answer to the request for it. */
interface AskedAccess {
  origin: string;
  granted: Promise<boolean>;
}

export interface BrowserAiSettingsOptions {
  logger: ILogger;
  /** The page's LabShelf Helper; without it (or while it is not ready) the AI cards say AI needs the Helper. */
  helper?: () => ILatexHelper;
  /** Asks the page to read and show the state again, e.g. once a test started. */
  changed(): void;
}

export interface BrowserAiSettings {
  snapshot(): Promise<AiSettingsSnapshot>;
  /**
   * Asks for the origin of the provider `op` saves or tests and keeps the answer for run(op), so that run asks nothing again.
   * TRAP: call it inside the click, before anything that can wait (a write queue), as the browser grants an origin only from
   * the user gesture of the click.
   */
  prepare(op: AiSettingsOp): void;
  /** Runs `op`; without prepare(op) before, it asks for the provider's origin first itself. */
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
  // The settings and keyed connections of the last snapshot, which the view shows, so a click finds the provider it reaches without a read.
  let shown: { settings: AiSettings; keyed: ReadonlySet<string> } | undefined;
  // The answer prepare(op) got at the click, by op, until run(op) takes it.
  const prepared = new WeakMap<AiSettingsOp, AskedAccess | undefined>();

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

  /**
   * Asks for the origin of the provider `op` saves or tests; undefined when it reaches none, or none the last snapshot names.
   * TRAP: prepare (or run, for an op not prepared) calls it before any await, as the browser grants an origin only from the
   * user gesture of the click.
   */
  const askFirst = (op: AiSettingsOp): AskedAccess | undefined => {
    const view = shown;
    // Removing a key reaches no provider, so it asks for nothing.
    const connection = op.op === "saveConnection" ? (op.key === "" ? undefined : op.connection)
      : op.op === "test" && view ? testedConnection(view.settings, op.target, (id) => view.keyed.has(id)) : undefined;
    if (!connection) return undefined;
    const baseUrl = connectionBaseUrl(connection);
    const origin = originOf(baseUrl);
    return origin === undefined ? undefined : { origin, granted: requestProviderAccess(baseUrl) };
  };
  /** The needs-access status when the browser refuses the connection's origin; the answer `asked` at the click is reused, not asked again. */
  const deniedAccess = async (connection: AiConnection, asked: AskedAccess | undefined): Promise<SettingsTabStatus | undefined> => {
    const baseUrl = connectionBaseUrl(connection);
    const origin = originOf(baseUrl);
    // A base URL that is no web address is left to the test, which reports it.
    if (origin === undefined) return undefined;
    if (blockedOnSite(connection)) return CUSTOM_ON_SITE;
    const granted = asked?.origin === origin ? asked.granted : requestProviderAccess(baseUrl);
    return (await granted) ? undefined : needsAccess(origin);
  };

  const testTarget = async (target: string, asked: AskedAccess | undefined): Promise<SettingsTabStatus> => {
    const settings = await readAiSettings();
    if (target.startsWith("connection:")) {
      const id = target.slice("connection:".length);
      const connection = settings.connections.find((c) => c.id === id);
      if (!connection) return { text: "This connection no longer exists", tone: "error" };
      const denied = await deniedAccess(connection, asked);
      if (denied) return denied;
      const result = await testAiConnection(connection, await credentials.get(id), aiFetch);
      if (result.status.tone === "ok") models[id] = result.models;
      return result.status;
    }
    if (target === "readImages.ai" || target === "glossary") {
      const use = await resolveAiUseWithKeys(settings, target === "glossary" ? settings.glossary : settings.readImages, credentials, AI_DEFAULT_VISION_MODELS);
      const denied = typeof use === "object" ? await deniedAccess(use.connection, asked) : undefined;
      if (denied) return denied;
      return target === "glossary" ? testGlossaryAi(settings, credentials, aiFetch) : testReadImagesAi(settings, credentials, aiFetch);
    }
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
      shown = { settings, keyed: new Set(keyed.map((c) => c.id)) };
      return {
        settings,
        keys: keyed.map((c) => c.id),
        notices: records ? deriveAiKeyNotices(records, "browser", new Set(keyed.map((c) => c.provider))) : [],
        available: ready !== undefined,
        functions: { readImages: true, similar: false, glossary: true },
        ...(canOcr ? { pix2tex: { state: pix2tex ?? "installed" } } : {}),
        models: { ...models },
        // On the site a custom endpoint says what it needs without a test, as the CSP would make the test fail.
        tests: { ...tests, ...Object.fromEntries(settings.connections.filter(blockedOnSite).map((c) => [`connection:${c.id}`, CUSTOM_ON_SITE])) },
      };
    },
    prepare(op) {
      prepared.set(op, askFirst(op));
    },
    async run(op) {
      const asked = prepared.has(op) ? prepared.get(op) : askFirst(op);
      prepared.delete(op);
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
          if (!asked) return;
          // The connection is kept either way; its row says what is missing until a save or test is granted the origin.
          const target = `connection:${op.connection.id}`;
          const denied = await deniedAccess(op.connection, asked);
          if (denied) tests[target] = denied;
          else if (tests[target]?.text.startsWith(NEEDS_ACCESS) || tests[target] === CUSTOM_ON_SITE) delete tests[target];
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
          tests[op.target] = await testTarget(op.target, asked).catch((error: unknown): SettingsTabStatus => ({ text: `Did not work · ${formatError(error)}`, tone: "error" }));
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

/**
 * @public aiSettingsPort.test.ts calls it directly; the save and test paths of createBrowserAiSettings call it here.
 * Asks the browser for the origin of an AI provider's base URL ("<origin>/*"); a host the manifest grants at install resolves true without a
 * request. A refusal, a failed request or a base URL that is no address resolves false, never a throw.
 * TRAP: call it before any await after the click, as requestSiteAccess; it never checks contains first, since a request for a granted origin
 * resolves true without a prompt and an await before it would lose the user gesture.
 */
export function requestProviderAccess(baseUrl: string): Promise<boolean> {
  // The website reaches any provider with a plain fetch, so there is nothing to ask the browser for.
  if (runsOnSite()) return Promise.resolve(true);
  try {
    if (isFixedApiUrl(baseUrl)) return Promise.resolve(true);
    return bx.permissions.request({ origins: [`${new URL(baseUrl).origin}/*`] }).then((granted) => granted === true, () => false);
  } catch {
    return Promise.resolve(false);
  }
}
