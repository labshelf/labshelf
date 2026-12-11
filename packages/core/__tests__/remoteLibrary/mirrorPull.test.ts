/** Pins how a computer adopts a cloud-primary library: the pull into the folder, the turn-on order, the guards and the first run. */
import { deriveTextSha256Hex } from "../../src/hash/index";
import { pullCloudLibrary, type MirrorPullFiles } from "../../src/remoteLibrary/mirrorPull";
import type { MirrorIndexRow, MirrorRelay, MirrorSettings, MirrorStatus } from "../../src/remoteLibrary/mirrorRelay";
import { createMirrorRunner } from "../../src/remoteLibrary/mirrorRunner";
import type { MirrorState, MirrorStateStore } from "../../src/remoteLibrary/mirrorState";
import { CLOUD_ONLY_MESSAGE, createRemoteAccess } from "../../src/remoteLibrary/remoteAccess";

const encoder = new TextEncoder();
const STATUS: MirrorStatus = {
  generation: "g1", store: "do", used: 0, limit: 5_000_000_000, includePdfs: false, rows: 0, edits: 0, cloudPrimary: true,
  r2: { bound: false, month: "2026-12", operations: 0 },
};

async function row(path: string, text: string, kind: MirrorIndexRow["kind"] = "notes"): Promise<MirrorIndexRow & { bytes: Uint8Array }> {
  const bytes = encoder.encode(text);
  return { path, kind, hash: await deriveTextSha256Hex(bytes), size: bytes.byteLength, bytes };
}

function world(cloud: (MirrorIndexRow & { bytes: Uint8Array })[], local: Record<string, string> = {}, options: { unreadable?: string; held?: boolean } = {}) {
  const calls: string[] = [];
  const disk = new Map(Object.entries(local).map(([path, text]) => [path, encoder.encode(text)]));
  const dirs: string[] = [];
  const settings: MirrorSettings[] = [];
  let status: MirrorStatus = { ...STATUS };
  const putRows: { put: string[]; remove: string[] }[] = [];
  const relay: MirrorRelay = {
    putOwner: async () => { calls.push("putOwner"); },
    lease: async (action) => { calls.push(`lease.${action}`); return options.held ?? true; },
    putRows: async (put, remove) => { calls.push("putRows"); putRows.push({ put: put.map((item) => item.path), remove }); },
    putFile: async () => { calls.push("putFile"); },
    status: async () => { calls.push("status"); return status; },
    setSettings: async (value) => { calls.push("setSettings"); settings.push(value); status = { ...status, ...value } as MirrorStatus; return status; },
    edits: async () => [],
    ackEdits: async () => undefined,
    readFile: async (path) => {
      if (path === options.unreadable) { throw new Error("relay down"); }
      return cloud.find((item) => item.path === path)!.bytes;
    },
    index: async () => { calls.push("index"); return cloud.map(({ bytes: _bytes, ...rest }) => rest); },
    clear: async () => { calls.push("relay.clear"); },
  };
  let table: MirrorState | undefined;
  const state: MirrorStateStore = {
    read: async () => table && structuredClone(table),
    write: async (value) => { table = structuredClone(value); },
    clear: async () => { calls.push("state.clear"); table = undefined; },
  };
  const files: MirrorPullFiles = {
    readBytes: async (path) => disk.get(path),
    writeBytes: async (path, bytes) => { disk.set(path, bytes); },
    remove: async (path) => { disk.delete(path); },
    makeDir: async (path) => { dirs.push(path); },
  };
  return { calls, disk, dirs, settings, relay, state, files, putRows, table: () => table };
}

describe("pullCloudLibrary", () => {
  it("writes missing rows, leaves equal ones, keeps a differing local file beside a conflict copy and makes marker folders", async () => {
    const meta = await row("papers/ml/p1/metadata.yaml", "title: A\n", "papers");
    const notes = await row("papers/ml/p1/notes.qmd", "cloud notes");
    const home = await row("home.json", "{}", "home");
    const keep = await row("papers/empty/.labshelf-keep", "", "notes");
    const run = world([meta, notes, home, keep], { "home.json": "{}", "papers/ml/p1/notes.qmd": "local notes" });
    const result = await pullCloudLibrary(run);
    expect(result).toMatchObject({ written: 1, unchanged: 1, folders: 1 });
    expect(result.conflicts).toHaveLength(1);
    expect(new TextDecoder().decode(run.disk.get("papers/ml/p1/metadata.yaml"))).toBe("title: A\n");
    expect(new TextDecoder().decode(run.disk.get("papers/ml/p1/notes.qmd"))).toBe("local notes");
    expect(new TextDecoder().decode(run.disk.get(result.conflicts[0]!))).toBe("cloud notes");
    expect(run.dirs).toEqual(["papers/empty"]);
    expect(run.disk.has("papers/empty/.labshelf-keep")).toBe(false);
    expect(Object.keys(run.table()!.rows).sort()).toEqual([home.path, keep.path, meta.path, notes.path].sort());
    expect(run.table()!.rows[notes.path]).toEqual({ hash: notes.hash, size: notes.size, kind: "notes" });
    expect(run.settings).toEqual([{ cloudPrimary: false }]);
    expect(run.calls.at(-1)).toBe("lease.release");
    expect(run.calls).not.toContain("relay.clear");
  });

  it("leaves cloudPrimary on and an unread row out of the table when a row cannot be read", async () => {
    const meta = await row("papers/ml/p1/metadata.yaml", "title: A\n", "papers");
    const pdf = await row("papers/ml/p1/paper.pdf", "%PDF", "pdf");
    const run = world([meta, pdf], {}, { unreadable: pdf.path });
    await expect(pullCloudLibrary(run)).rejects.toThrow(/could not copy 1 file/);
    expect(run.settings).toEqual([]);
    expect(Object.keys(run.table()!.rows)).toEqual([meta.path]);
  });

  it("refuses a path outside the library", async () => {
    const run = world([await row("../evil", "x", "source")]);
    await expect(pullCloudLibrary(run)).rejects.toThrow(/could not copy/);
    expect(run.disk.size).toBe(0);
  });

  it("does nothing without the writer lease", async () => {
    const run = world([await row("home.json", "{}", "home")], {}, { held: false });
    await expect(pullCloudLibrary(run)).rejects.toThrow(/Another device/);
    expect(run.calls).not.toContain("index");
  });

  it("lets the first run delete only rows that are on disk", async () => {
    const meta = await row("papers/ml/p1/metadata.yaml", "title: A\n", "papers");
    const pdf = await row("papers/ml/p1/paper.pdf", "%PDF", "pdf");
    const run = world([meta, pdf], {}, { unreadable: pdf.path });
    await pullCloudLibrary(run).catch(() => undefined);
    // The computer's selection mirrors neither file, so the run deletes every table row it does not select.
    const runner = createMirrorRunner({ relay: run.relay, state: run.state, files: run.files, select: async () => ({ files: [], skipped: [] }) });
    await runner.run();
    const removed = run.putRows.flatMap((batch) => batch.remove);
    expect(removed).toEqual([meta.path]);
    expect(run.disk.has(meta.path)).toBe(true);
  });
});

describe("createRemoteAccess with a cloud-primary Mirror", () => {
  function access(run: ReturnType<typeof world>, pull?: () => Promise<void>) {
    return createRemoteAccess({
      readEmail: async () => "owner@lab.org",
      relay: run.relay,
      directory: { relayUrl: "https://relay", self: async () => "https://relay", register: async () => { run.calls.push("register"); } },
      runner: { run: async () => { run.calls.push("run"); return { status: "synced", uploaded: 0, deleted: 0, skipped: [] }; } },
      state: run.state,
      selection: async () => { throw new Error("unused"); },
      ...(pull ? { pull } : {}),
    });
  }

  it("turnOn pulls the library before the first run", async () => {
    const run = world([]);
    const result = await access(run, async () => { run.calls.push("pull"); }).turnOn();
    expect(result).toEqual({ ok: true });
    expect(run.calls.filter((call) => ["putOwner", "pull", "run"].includes(call))).toEqual(["putOwner", "pull", "run"]);
  });

  it("turnOn does not run when the pull fails", async () => {
    const run = world([]);
    const result = await access(run, async () => { throw new Error("LabShelf could not copy 1 file"); }).turnOn();
    expect(result).toEqual({ ok: false, reason: "failed", message: "LabShelf could not copy 1 file" });
    expect(run.calls).not.toContain("run");
  });

  it("turnOn refuses a cloud-primary Mirror without a pull", async () => {
    const run = world([]);
    expect((await access(run).turnOn()).ok).toBe(false);
    expect(run.calls).not.toContain("run");
  });

  it("turnOff and a store move refuse while the Mirror holds the only copy", async () => {
    const run = world([]);
    expect(await access(run).turnOff()).toEqual({ ok: false, reason: "failed", message: CLOUD_ONLY_MESSAGE });
    expect(await access(run).moveStore("r2")).toEqual({ ok: false, reason: "failed", message: CLOUD_ONLY_MESSAGE });
    expect(run.calls).not.toContain("relay.clear");
    expect(run.calls).not.toContain("setSettings");
    expect(run.calls).not.toContain("state.clear");
  });
});
