// Turns a tools backend (the Node service in VS Code, the Helper's later) into the ToolsPort the Settings cards watch: it keeps the last state,
// marks a running action and its outcome per tool, and reads everything again after each change.
import type { ToolAction, ToolActivity, ToolCache, ToolId, ToolLibraryList, ToolPreference, ToolsPort, ToolsState, ToolStatus } from "./toolsModel.js";

/** What a host runs the tools through; `run` reports progress and resolves with how it ended. */
export interface ToolsBackend {
  toolsDir: string;
  status(): Promise<ToolStatus[]>;
  caches(): Promise<ToolCache[]>;
  setPreference(id: ToolId, preference: ToolPreference): Promise<void>;
  run(id: ToolId, action: ToolAction, onProgress: (message: string, fraction?: number) => void): Promise<{ ok: boolean; text: string }>;
  clearCache(id: string): Promise<void>;
  /** The libraries of the tool's copy in use; absent for a host without them. */
  libraries?(id: ToolId): Promise<ToolLibraryList>;
  changeLibrary?(id: ToolId, change: "install" | "remove", name: string, onProgress: (message: string, fraction?: number) => void): Promise<{ ok: boolean; text: string }>;
  /** Called by refresh, e.g. to read versions again. */
  forget?(): void;
}

export function createToolsPortHost(backend: ToolsBackend): ToolsPort & { dispose(): void } {
  const listeners = new Set<(state: ToolsState) => void>();
  let state: ToolsState = { tools: [], caches: [], toolsDir: backend.toolsDir, activity: {} };
  let read: Promise<void> | undefined;
  const emit = (): void => { for (const listener of listeners) listener(state); };
  const setActivity = (key: ToolId | "cache", activity: ToolActivity): void => {
    state = { ...state, activity: { ...state.activity, [key]: activity } };
    emit();
  };
  const reload = (): Promise<void> => {
    read ??= Promise.all([backend.status(), backend.caches()]).then(([tools, caches]) => {
      state = { ...state, tools, caches };
      emit();
    }).finally(() => { read = undefined; });
    return read;
  };

  return {
    watch(listener) {
      listeners.add(listener);
      if (state.tools.length > 0) listener(state);
      void reload();
      return () => { listeners.delete(listener); };
    },
    async refresh() {
      backend.forget?.();
      await reload();
    },
    async setPreference(id, preference) {
      await backend.setPreference(id, preference);
      await reload();
    },
    async run(id, action) {
      if (state.activity[id]?.state === "running") return;
      setActivity(id, { state: "running", action });
      const outcome = await backend.run(id, action, (message, fraction) => {
        setActivity(id, { state: "running", action, message, ...(fraction === undefined ? {} : { fraction }) });
      });
      setActivity(id, { state: "done", action, ...outcome });
      await reload();
    },
    async clearCache(id) {
      if (state.activity.cache?.state === "running") return;
      setActivity("cache", { state: "running", action: "remove" });
      try {
        await backend.clearCache(id);
        setActivity("cache", { state: "done", action: "remove", ok: true, text: id === "all" ? "Cleared every cache." : "Cleared." });
      } catch (error) {
        setActivity("cache", { state: "done", action: "remove", ok: false, text: error instanceof Error ? error.message : String(error) });
      }
      await reload();
    },
    async listLibraries(id) {
      const libraries = await (backend.libraries ? backend.libraries(id) : Promise.reject(new Error("This host cannot list libraries.")))
        .catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
      state = { ...state, libraries: { ...state.libraries, [id]: libraries } };
      emit();
    },
    async changeLibrary(id, change, name) {
      if (state.activity[id]?.state === "running") return;
      const action = change === "install" ? "installLibrary" : "removeLibrary";
      if (!backend.changeLibrary) { setActivity(id, { state: "done", action, ok: false, text: "This host cannot change libraries." }); return; }
      setActivity(id, { state: "running", action, message: `${change === "install" ? "Installing" : "Removing"} ${name}` });
      const outcome = await backend.changeLibrary(id, change, name, (message, fraction) => {
        setActivity(id, { state: "running", action, message, ...(fraction === undefined ? {} : { fraction }) });
      });
      setActivity(id, { state: "done", action, ...outcome });
      await this.listLibraries(id);
    },
    dispose: () => listeners.clear(),
  };
}
