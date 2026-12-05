// The AI category of Settings in VS Code: builds its snapshot (connections, keys, notices, pix2tex, the Similar papers index, the last tests)
// and runs its operations over the AI settings store, the Similar papers service, pix2tex and the machine's key records.
import {
  deriveAiKeyNotices, hideAiKeyNotice, recordAiKeyAdded, testAiConnection, testEmbedding, testGlossaryAi, testPix2texReply, testReadImagesAi,
  type AiFetch, type AiIndexInfo, type AiKeyRecords, type AiSettings, type AiSettingsOp, type AiSettingsSnapshot, type AiTestTarget, type Pix2texState,
  type SettingsTabStatus,
} from "@labshelf/core";
import type { AiSettingsStore } from "./aiSettingsStore.js";
import type { AiServiceHolder } from "./aiServiceHolder.js";

const TESTING: SettingsTabStatus = { text: "Testing…", tone: "idle" };

/** What only the desktop has: the machine's key records file and pix2tex. */
export interface AiSettingsDesktop {
  records?: { read(): Promise<AiKeyRecords>; write(records: AiKeyRecords): Promise<void> };
  /** Undefined until pix2tex can be built (no library open yet) or where it cannot run. */
  pix2tex?(): {
    status(): Promise<Extract<Pix2texState, "installed" | "missing" | "unsupported">>;
    read(png: Uint8Array): Promise<string | undefined>;
    install(onProgress: (message: string, fraction?: number) => void): Promise<boolean>;
  } | undefined;
}

export interface AiSettingsHostDeps {
  store: AiSettingsStore;
  service: AiServiceHolder;
  desktop(): AiSettingsDesktop | undefined;
  /** labshelf.ai.enabled, and its write. */
  indexEnabled(): boolean;
  setIndexEnabled(enabled: boolean): Promise<void>;
  /** Bytes of the open library's index database with its write-ahead log; undefined without a library. */
  indexBytes(): Promise<number | undefined>;
  fetch: AiFetch;
  /** Today as `YYYY-MM-DD`, the date a key record carries. */
  today(): string;
  /** Reports a failed operation to the user. */
  showError(message: string): void;
}

export interface AiSettingsHost {
  /** The last snapshot built; undefined until the first build ends. */
  snapshot(): AiSettingsSnapshot | undefined;
  /** Builds the snapshot again and tells the listeners. */
  refresh(): Promise<void>;
  run(op: AiSettingsOp): Promise<void>;
  onDidChange(listener: () => void): () => void;
  dispose(): void;
}

export function createAiSettingsHost(deps: AiSettingsHostDeps): AiSettingsHost {
  const listeners = new Set<() => void>();
  const models: Record<string, string[]> = {};
  const tests: Record<string, SettingsTabStatus> = {};
  let installing = false;
  let last: AiSettingsSnapshot | undefined;
  const records = (): AiSettingsDesktop["records"] => deps.desktop()?.records;
  const pix2tex = () => deps.desktop()?.pix2tex?.();

  const pix2texState = async (): Promise<AiSettingsSnapshot["pix2tex"]> => {
    if (installing) return { state: "installing" };
    const host = pix2tex();
    if (!host) return undefined;
    const status = await host.status().catch(() => "missing" as const);
    const tested = tests["readImages.pix2tex"];
    if (status !== "installed" || !tested || tested.tone === "idle") return { state: status };
    return tested.tone === "ok" ? { state: "working" } : { state: "failed", detail: tested.text };
  };

  const indexInfo = async (): Promise<AiIndexInfo | undefined> => {
    const service = deps.service.current();
    if (!service) return undefined;
    const stats = await service.stats();
    return { papers: stats.papers, model: stats.model, bytes: (await deps.indexBytes()) ?? 0 };
  };

  const build = async (): Promise<AiSettingsSnapshot> => {
    const { settings, keys } = await deps.store.view();
    const keyed = new Set(settings.connections.filter((c) => keys.includes(c.id)).map((c) => c.provider));
    const fallback = deps.service.fallback();
    const [file, pix, info] = await Promise.all([
      records()?.read().catch(() => undefined), pix2texState(), indexInfo().catch(() => undefined),
    ]);
    return {
      settings, keys, notices: file ? deriveAiKeyNotices(file, "vscode", keyed) : [], available: true,
      functions: { readImages: true, similar: true, glossary: true },
      ...(pix ? { pix2tex: pix } : {}),
      index: { enabled: deps.indexEnabled(), ...(info ? { info } : {}), rebuilding: deps.service.rebuilding() },
      models: { ...models },
      tests: { ...(fallback ? { similar: fallback } : {}), ...tests },
    };
  };

  const refresh = async (): Promise<void> => {
    last = await build();
    for (const listener of [...listeners]) listener();
  };

  const runTest = async (target: AiTestTarget): Promise<SettingsTabStatus> => {
    const settings = await deps.store.read();
    if (target === "readImages.ai") return testReadImagesAi(settings, deps.store.credentials, deps.fetch);
    if (target === "similar") return testEmbedding(settings, deps.store.credentials, deps.fetch);
    if (target === "glossary") return testGlossaryAi(settings, deps.store.credentials, deps.fetch);
    if (target === "readImages.pix2tex") {
      const host = pix2tex();
      return host ? testPix2texReply((png) => host.read(png)) : { text: "pix2tex is not available before a library is open", tone: "error" };
    }
    const id = target.slice("connection:".length);
    const connection = settings.connections.find((c) => c.id === id);
    if (!connection) return { text: "This connection no longer exists", tone: "error" };
    const result = await testAiConnection(connection, await deps.store.credentials.get(id), deps.fetch);
    if (result.models.length > 0) models[id] = result.models;
    return result.status;
  };

  const writeSettings = (change: (settings: AiSettings) => AiSettings) => async (): Promise<void> => {
    await deps.store.write(change(await deps.store.read()));
  };

  const saveConnection = async (op: Extract<AiSettingsOp, { op: "saveConnection" }>): Promise<void> => {
    await writeSettings((settings) => {
      const exists = settings.connections.some((c) => c.id === op.connection.id);
      const connections = exists ? settings.connections.map((c) => (c.id === op.connection.id ? op.connection : c)) : [...settings.connections, op.connection];
      return { ...settings, connections };
    })();
    if (op.key === undefined) return;
    const key = op.key.trim();
    if (key === "") { await deps.store.credentials.delete(op.connection.id); return; }
    await deps.store.credentials.set(op.connection.id, key);
    const file = records();
    // The record names the provider, this app and the date; never the key or any part of it.
    if (file) await file.write(recordAiKeyAdded(await file.read(), op.connection.provider, "vscode", deps.today()));
  };

  const removeConnection = async (id: string): Promise<void> => {
    const unpick = <T extends { connectionId?: string; model?: string }>(pick: T): T => {
      if (pick.connectionId !== id) return pick;
      const { connectionId: _id, model: _model, ...rest } = pick;
      return rest as T;
    };
    await writeSettings((settings) => ({
      ...settings, connections: settings.connections.filter((c) => c.id !== id), readImages: unpick(settings.readImages), similar: unpick(settings.similar),
      glossary: unpick(settings.glossary),
    }))();
    await deps.store.credentials.delete(id);
    delete models[id];
    delete tests[`connection:${id}`];
  };

  const apply = async (op: AiSettingsOp): Promise<void> => {
    switch (op.op) {
      case "saveConnection": return saveConnection(op);
      case "removeConnection": return removeConnection(op.id);
      case "setSettings": return deps.store.write(op.settings);
      case "test": {
        tests[op.target] = TESTING;
        await refresh();
        tests[op.target] = await runTest(op.target).catch((error: unknown) => ({ text: `Did not work · ${error instanceof Error ? error.message : String(error)}`, tone: "error" as const }));
        return;
      }
      case "installPix2tex": {
        const host = pix2tex();
        if (!host || installing) return;
        installing = true;
        await refresh();
        try { await host.install(() => undefined); } finally { installing = false; }
        return;
      }
      case "dismissNotice": {
        const file = records();
        if (file) await file.write(hideAiKeyNotice(await file.read(), op.provider, "vscode"));
        return;
      }
      case "setIndexEnabled": return deps.setIndexEnabled(op.enabled);
      case "rebuildIndex": return deps.service.rebuild();
    }
  };

  const stops = [deps.store.onDidChange(() => void refresh()), deps.service.onDidChange(() => void refresh())];
  void refresh();
  return {
    snapshot: () => last,
    refresh,
    run: async (op) => {
      try {
        await apply(op);
      } catch (error) {
        deps.showError(`The AI settings could not be changed: ${error instanceof Error ? error.message : String(error)}`);
      }
      await refresh();
    },
    onDidChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    dispose: () => { listeners.clear(); stops.forEach((stop) => stop.dispose()); },
  };
}
