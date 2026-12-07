// Pins how the library picks its location (a Helper folder, a picked folder, the trial store or none), keeps that choice and routes every call to one source.
import type { LibraryFileSystem } from "@labshelf/core";
import { createLibraryLocations, NoLibraryLocation, type HelperDir, type PickedDir } from "../../src/storage/libraryFileSystem";
import { createMirrorFileSystem } from "../../src/remoteLibrary/mirrorFileSystem";
import type { RemoteLibraryClient } from "../../src/remoteLibrary/mirrorClient";

const silentLogger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const textFs = (text: string, entries: string[] = []): LibraryFileSystem =>
  ({ readText: jest.fn(async () => text), listDir: jest.fn(async () => entries) }) as unknown as LibraryFileSystem;

function setup() {
  const state: { helper?: HelperDir | "unavailable"; folder?: PickedDir; failure?: Error; announce: () => void; trialEntries: string[] } = {
    announce: () => undefined, trialEntries: [],
  };
  const trialFs = { readText: jest.fn(async () => "from trial"), listDir: jest.fn(async () => state.trialEntries) } as unknown as LibraryFileSystem;
  const rebuild = jest.fn(async (_fs: LibraryFileSystem) => undefined);
  const logger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };
  const helperFolder = jest.fn(async () => state.helper);
  const sources = createLibraryLocations({
    helperFolder,
    pickedFolder: async () => {
      if (state.failure) throw state.failure;
      return state.folder;
    },
    onPickedFolderAnnounced: (listener) => { state.announce = listener; },
    logger: { ...silentLogger, ...logger },
    trialFs,
    rebuild,
  });
  return { state, trialFs, rebuild, logger, helperFolder, ...sources };
}

function helperDir(name = "Papers"): HelperDir & { emit: (paths: string[]) => void } {
  const listeners = new Set<(paths: string[]) => void>();
  const fs = Object.assign(textFs("from helper"), {
    onChanged: (listener: (paths: string[]) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  });
  return { folderId: "f1", name, fs, emit: (paths) => listeners.forEach((listener) => listener(paths)) };
}

describe("library location probe", () => {
  it("prefers a remembered Helper folder over a picked folder and the trial store", async () => {
    const { fileSystem, folderFileSystem, getLibrarySource, state, trialFs } = setup();
    state.helper = helperDir();
    state.folder = { name: "Picked", fs: textFs("from picked") };
    state.trialEntries = ["papers"];
    await expect(getLibrarySource()).resolves.toEqual({ kind: "folder", via: "helper", folderId: "f1", name: "Papers" });
    await expect(fileSystem.readText("a.txt")).resolves.toBe("from helper");
    await expect(folderFileSystem.readText("a.txt")).resolves.toBe("from helper");
    expect(trialFs.readText).not.toHaveBeenCalled();
  });

  it("uses the picked folder when no Helper folder answers", async () => {
    const { fileSystem, getLibrarySource, state, rebuild } = setup();
    state.helper = "unavailable";
    state.folder = { name: "Picked", fs: textFs("from picked") };
    await expect(getLibrarySource()).resolves.toEqual({ kind: "folder", via: "picked", name: "Picked" });
    await expect(fileSystem.readText("a.txt")).resolves.toBe("from picked");
    await settle();
    expect(rebuild).toHaveBeenCalledWith(state.folder.fs);
  });

  it("uses the trial store when it has files and no folder is found", async () => {
    const { fileSystem, getLibrarySource, state, browserFileSystem, trialFs } = setup();
    state.trialEntries = ["papers"];
    await expect(getLibrarySource()).resolves.toEqual({ kind: "trial" });
    await expect(fileSystem.readText("a.txt")).resolves.toBe("from trial");
    expect(browserFileSystem).toBe(trialFs);
  });

  it("returns none when nothing is chosen, naming an unavailable Helper", async () => {
    const empty = setup();
    await expect(empty.getLibrarySource()).resolves.toEqual({ kind: "none", reason: "not-chosen" });
    const helperDown = setup();
    helperDown.state.helper = "unavailable";
    await expect(helperDown.getLibrarySource()).resolves.toEqual({ kind: "none", reason: "helper-unavailable" });
  });

  it("starts the trial on request even while the store is empty", async () => {
    const { getLibrarySource, startTrial } = setup();
    await expect(getLibrarySource()).resolves.toMatchObject({ kind: "none" });
    await expect(startTrial()).resolves.toEqual({ kind: "trial" });
    await expect(getLibrarySource()).resolves.toEqual({ kind: "trial" });
  });

  it("probes once and keeps a folder choice", async () => {
    const { getLibrarySource, recheckLibrarySource, state, helperFolder } = setup();
    state.helper = helperDir();
    await getLibrarySource();
    await getLibrarySource();
    await recheckLibrarySource();
    expect(helperFolder).toHaveBeenCalledTimes(1);
  });

  it("probes again on recheck after a non-folder choice", async () => {
    const { getLibrarySource, recheckLibrarySource, state } = setup();
    await expect(getLibrarySource()).resolves.toMatchObject({ kind: "none" });
    state.helper = helperDir();
    await expect(recheckLibrarySource()).resolves.toMatchObject({ kind: "folder", via: "helper" });
  });

  it("probes again once a non-folder choice is a minute old", async () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(1_000);
    const { getLibrarySource, state } = setup();
    await expect(getLibrarySource()).resolves.toMatchObject({ kind: "none" });
    state.folder = { name: "Picked", fs: textFs("from picked") };
    await expect(getLibrarySource()).resolves.toMatchObject({ kind: "none" });
    now.mockReturnValue(62_000);
    await expect(getLibrarySource()).resolves.toMatchObject({ kind: "folder", via: "picked" });
    now.mockRestore();
  });

  it("forwards the Helper folder's change events to subscribers", async () => {
    const { getLibrarySource, onLibraryFilesChanged, state } = setup();
    const dir = helperDir();
    state.helper = dir;
    const heard = jest.fn();
    onLibraryFilesChanged(heard);
    await getLibrarySource();
    dir.emit(["papers/a/data.json"]);
    expect(heard).toHaveBeenCalledWith(["papers/a/data.json"]);
  });

  it("switches to a folder picked in another context, leaving the trial store", async () => {
    const { fileSystem, getLibrarySource, state, trialFs } = setup();
    state.trialEntries = ["papers"];
    await expect(getLibrarySource()).resolves.toEqual({ kind: "trial" });
    state.folder = { name: "Picked", fs: textFs("from picked") };
    state.announce();
    await settle();
    await expect(getLibrarySource()).resolves.toEqual({ kind: "folder", via: "picked", name: "Picked" });
    await expect(fileSystem.readText("a.txt")).resolves.toBe("from picked");
    expect(trialFs.readText).not.toHaveBeenCalled();
  });

  it("leaves a Helper folder for a folder picked in this context", async () => {
    const { getLibrarySource, switchToPickedFolder, state } = setup();
    state.helper = helperDir();
    await expect(getLibrarySource()).resolves.toMatchObject({ via: "helper" });
    state.helper = undefined;
    state.folder = { name: "Picked", fs: textFs("from picked") };
    await expect(switchToPickedFolder()).resolves.toEqual({ kind: "folder", via: "picked", name: "Picked" });
  });

  it("logs a failed read of the stored folder and goes on probing", async () => {
    const { getLibrarySource, logger, state } = setup();
    state.failure = new Error("IndexedDB is closed");
    state.trialEntries = ["papers"];
    await expect(getLibrarySource()).resolves.toEqual({ kind: "trial" });
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), state.failure, expect.objectContaining({ op: "loadPickedFolder" }));
  });

  describe("paper cache rebuild", () => {
    it("rebuilds once when the probe selects a folder, never for the trial store", async () => {
      const folder = setup();
      folder.state.helper = helperDir();
      await folder.getLibrarySource();
      await folder.recheckLibrarySource();
      await settle();
      expect(folder.rebuild).toHaveBeenCalledTimes(1);
      const trial = setup();
      trial.state.trialEntries = ["papers"];
      await trial.getLibrarySource();
      await settle();
      expect(trial.rebuild).not.toHaveBeenCalled();
    });

    it("notifies subscribers once the rebuild finishes, not after a failure", async () => {
      const ok = setup();
      ok.state.helper = helperDir();
      const heard = jest.fn();
      ok.onFolderRecordsRebuilt(heard);
      await ok.getLibrarySource();
      await settle();
      expect(heard).toHaveBeenCalledTimes(1);
      const failing = setup();
      failing.state.helper = helperDir();
      failing.rebuild.mockRejectedValueOnce(new Error("scan failed"));
      const missed = jest.fn();
      failing.onFolderRecordsRebuilt(missed);
      await failing.getLibrarySource();
      await settle();
      expect(missed).not.toHaveBeenCalled();
      expect(failing.logger.error).toHaveBeenCalledTimes(1);
    });
  });
});

describe("Mirror location", () => {
  const rows = [
    { path: "papers/a/data.json", kind: "paper", hash: "h-data", size: 2, updated: 1 },
    { path: "projects/p/main.tex", kind: "source", hash: "h-main", size: 5, updated: 1 },
  ];
  function mirrorClient(): RemoteLibraryClient & { write: jest.Mock } {
    const hashes = new Map(rows.map((row) => [row.path, row.hash]));
    return {
      index: jest.fn(async () => rows),
      file: jest.fn(async () => "hello"),
      bytes: jest.fn(async () => new Uint8Array()),
      hashOf: (path: string) => hashes.get(path) ?? "",
      write: jest.fn(async () => ({ ok: true as const, hash: "h-next" })),
      remove: jest.fn(async () => ({ ok: true as const, hash: "" })),
    };
  }

  it("9.1b lists the Mirror library once chosen and sends an edit as a Mirror edit with the base hash", async () => {
    const { fileSystem, getLibrarySource, openMirror, rebuild, trialFs } = setup();
    const client = mirrorClient();
    const mirrorFs = await createMirrorFileSystem(await client.index(), client, 0);
    await expect(openMirror({ workerUrl: "https://relay.example.workers.dev", fs: mirrorFs })).resolves.toEqual({ kind: "mirror", workerUrl: "https://relay.example.workers.dev" });
    await expect(getLibrarySource()).resolves.toEqual({ kind: "mirror", workerUrl: "https://relay.example.workers.dev" });
    await expect(fileSystem.listDir("")).resolves.toEqual(["papers", "projects"]);
    await settle();
    expect(rebuild).toHaveBeenCalledWith(mirrorFs);
    await fileSystem.readText("projects/p/main.tex");
    await fileSystem.writeText("projects/p/main.tex", "hello, world");
    expect(client.write).toHaveBeenCalledWith("projects/p/main.tex", "hello, world", "h-main");
    expect(trialFs.listDir).not.toHaveBeenCalled();
  });

  it("9.1b keeps the Mirror choice until a folder is chosen", async () => {
    const { getLibrarySource, openMirror, switchToPickedFolder, state } = setup();
    await openMirror({ workerUrl: "https://w", fs: textFs("from mirror") });
    state.folder = { name: "Picked", fs: textFs("from picked") };
    await expect(getLibrarySource()).resolves.toMatchObject({ kind: "mirror" });
    await expect(switchToPickedFolder()).resolves.toMatchObject({ kind: "folder", via: "picked" });
  });

  it("9.1b refuses writes while no location is chosen and still reads the empty trial store", async () => {
    const { fileSystem, trialFs } = setup();
    (trialFs as unknown as { writeText: jest.Mock }).writeText = jest.fn(async () => undefined);
    await expect(fileSystem.writeText("papers/a/data.json", "{}")).rejects.toBeInstanceOf(NoLibraryLocation);
    expect((trialFs as unknown as { writeText: jest.Mock }).writeText).not.toHaveBeenCalled();
    await expect(fileSystem.readText("a.txt")).resolves.toBe("from trial");
  });
});
