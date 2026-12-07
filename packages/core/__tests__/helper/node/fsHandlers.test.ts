import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { watchLibrary } from "../../../src/bridge/node/hostSession";
import { PROTOCOL_VERSION, type ToHelperMessage, type ToPageMessage } from "../../../src/helper/helperMessages";
import { createFolderRegistry } from "../../../src/helper/node/folderRegistry";
import { createFsHandlers, trackWatches } from "../../../src/helper/node/fsHandlers";
import type { HelperHandlers } from "../../../src/helper/node/helperHandlers";
import { parseHelperMessage } from "../../../src/helper/parseHelperMessage";

const SILENT = { log: async () => undefined, error: async () => undefined };
const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes);

let dir: string;
let root: string;
let picked: string | undefined;
let handlers: HelperHandlers;
let n = 0;
/** Moves a trashed path into the test's own folder, never the user's trash. */
const trashInto = async (target: string): Promise<void> => {
  await fs.mkdir(path.join(dir, "trash"), { recursive: true });
  await fs.rename(target, path.join(dir, "trash", path.basename(target)));
};

type Reply = { message: ToPageMessage; payload?: Uint8Array };

/** Parses `raw` as the socket would, then runs its handler; returns every reply it sent. */
async function call(raw: Record<string, unknown>, payload?: Uint8Array, sink: Reply[] = []): Promise<Reply[]> {
  const parsed = parseHelperMessage({ v: PROTOCOL_VERSION, id: `m${++n}`, ...raw }, "toHelper");
  if (!parsed.ok) return [{ message: { v: PROTOCOL_VERSION, id: "x", type: "error", code: parsed.code, message: parsed.reason } }];
  const message: ToHelperMessage = parsed.message;
  const handler = handlers[message.type];
  if (!handler) throw new Error(`no handler for ${message.type}`);
  await handler(message, (reply, bytes) => { sink.push(bytes ? { message: reply, payload: bytes } : { message: reply }); }, payload);
  return sink;
}
const one = async (raw: Record<string, unknown>, payload?: Uint8Array): Promise<Reply> => (await call(raw, payload))[0]!;
const errorCode = (reply: Reply): string | undefined => (reply.message.type === "error" ? reply.message.code : undefined);

async function addFolder(): Promise<string> {
  picked = root;
  const reply = (await one({ type: "libraryFolderAdd" })).message;
  if (reply.type !== "libraryFolderAdded" || !reply.folder) throw new Error("not added");
  return reply.folder.id;
}

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "fs-handlers-")));
  root = path.join(dir, "library");
  await fs.mkdir(root);
  picked = undefined;
  handlers = createFsHandlers({ registry: createFolderRegistry(path.join(dir, "data", "site-folders.json")), pickFolder: async () => picked, watch: watchLibrary, logger: SILENT, trash: trashInto });
});
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

describe("3.1a folders", () => {
  it("adds through pickFolder, lists by id and name, removes", async () => {
    expect((await one({ type: "libraryFolderAdd" })).message).toEqual({ v: PROTOCOL_VERSION, id: expect.any(String), type: "libraryFolderAdded" });
    const id = await addFolder();
    expect((await one({ type: "libraryFolders" })).message).toMatchObject({ type: "libraryFolderList", folders: [{ id, name: "library" }] });
    expect((await one({ type: "libraryFolderRemove", folderId: id })).message.type).toBe("fsDone");
    expect((await one({ type: "libraryFolders" })).message).toMatchObject({ folders: [] });
    expect(errorCode(await one({ type: "fsListDir", folderId: id, path: "" }))).toBe("unknownFolder");
  });
});

describe("3.1b fs ops (A3)", () => {
  it("writes, reads, lists, stats, renames and deletes with the port's semantics", async () => {
    const id = await addFolder();
    expect((await one({ type: "fsWriteFile", folderId: id, path: "notes/a.txt", bytes: 5 }, enc("hello"))).message.type).toBe("fsDone");
    expect(await fs.readFile(path.join(root, "notes/a.txt"), "utf8")).toBe("hello");
    const read = await one({ type: "fsReadFile", folderId: id, path: "notes/a.txt" });
    expect(read.message).toMatchObject({ type: "fsBytes", bytes: 5 });
    expect(dec(read.payload)).toBe("hello");
    expect((await one({ type: "fsListDir", folderId: id, path: "notes" })).message).toMatchObject({ type: "fsNames", names: ["a.txt"] });
    expect((await one({ type: "fsListDir", folderId: id, path: "missing" })).message).toMatchObject({ type: "fsNames", names: [] });
    expect((await one({ type: "fsStat", folderId: id, path: "notes/a.txt" })).message).toMatchObject({ type: "fsStatResult", stat: { isFile: true, isDirectory: false, size: 5 } });
    expect((await one({ type: "fsStat", folderId: id, path: "nope" })).message).toMatchObject({ stat: null });
    expect(errorCode(await one({ type: "fsReadFile", folderId: id, path: "nope" }))).toBe("notFound");

    await one({ type: "fsWriteFile", folderId: id, path: "b.txt", bytes: 1 }, enc("b"));
    expect(errorCode(await one({ type: "fsRename", folderId: id, from: "notes/a.txt", to: "b.txt" }))).toBe("exists");
    expect((await one({ type: "fsRename", folderId: id, from: "notes/a.txt", to: "moved/c.txt" })).message.type).toBe("fsDone");
    expect(await fs.readFile(path.join(root, "moved/c.txt"), "utf8")).toBe("hello");
    expect(errorCode(await one({ type: "fsRename", folderId: id, from: "gone", to: "x" }))).toBe("notFound");

    expect((await one({ type: "fsMkdir", folderId: id, path: "empty/sub" })).message.type).toBe("fsDone");
    expect((await fs.stat(path.join(root, "empty/sub"))).isDirectory()).toBe(true);
    expect((await one({ type: "fsDeleteFile", folderId: id, path: "b.txt" })).message.type).toBe("fsDone");
    expect((await one({ type: "fsRemoveTree", folderId: id, path: "empty" })).message.type).toBe("fsDone");
    expect((await one({ type: "fsRemoveTree", folderId: id, path: "moved/c.txt" })).message.type).toBe("fsDone");
    expect((await one({ type: "fsRemoveTree", folderId: id, path: "never" })).message.type).toBe("fsDone");
    expect((await fs.readdir(root)).filter((name) => !name.startsWith("."))).toEqual(["moved", "notes"]);
  });

  it("writes atomically through a temp file and refuses a payload that differs from bytes", async () => {
    const id = await addFolder();
    await fs.writeFile(path.join(root, "a.txt"), "old");
    expect(errorCode(await one({ type: "fsWriteFile", folderId: id, path: "a.txt", bytes: 9 }, enc("new")))).toBe("invalid-field");
    expect(await fs.readFile(path.join(root, "a.txt"), "utf8")).toBe("old");
    await one({ type: "fsWriteFile", folderId: id, path: "a.txt", bytes: 3 }, enc("new"));
    expect(await fs.readFile(path.join(root, "a.txt"), "utf8")).toBe("new");
    expect((await fs.readdir(root)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("trashes a file so it is gone from the folder", async () => {
    const id = await addFolder();
    await fs.writeFile(path.join(root, "t.txt"), "t");
    expect((await one({ type: "fsTrash", folderId: id, path: "t.txt" })).message.type).toBe("fsDone");
    expect(await fs.stat(path.join(root, "t.txt")).catch(() => undefined)).toBeUndefined();
    expect(await fs.readFile(path.join(dir, "trash", "t.txt"), "utf8")).toBe("t");
  });
});

describe("3.1c confinement (A3)", () => {
  it("refuses escapes, symlinks out of the root and unknown ids", async () => {
    const id = await addFolder();
    await fs.writeFile(path.join(dir, "secret.txt"), "secret");
    await fs.symlink(dir, path.join(root, "out"));
    for (const p of ["../secret.txt", "/etc/passwd", "C:/Windows", "a\\..\\..\\b"]) {
      expect(errorCode(await one({ type: "fsReadFile", folderId: id, path: p }))).toBe("path");
    }
    expect(errorCode(await one({ type: "fsReadFile", folderId: id, path: "out/secret.txt" }))).toBe("path");
    expect(errorCode(await one({ type: "fsWriteFile", folderId: id, path: "out/x.txt", bytes: 1 }, enc("x")))).toBe("path");
    expect(errorCode(await one({ type: "fsRename", folderId: id, from: "out/secret.txt", to: "s.txt" }))).toBe("path");
    expect(errorCode(await one({ type: "fsReadFile", folderId: "Z".repeat(22), path: "a" }))).toBe("unknownFolder");
    expect(await fs.readFile(path.join(dir, "secret.txt"), "utf8")).toBe("secret");
  });

  it("answers only folder and fs messages, none that runs a command", () => {
    for (const type of Object.keys(handlers)) expect(type).toMatch(/^(libraryFolder|fs|siteReady)/);
  });
});

describe("3.1d watch", () => {
  const changes = (sink: Reply[]) => sink.filter((r) => r.message.type === "fsChanged").map((r) => r.message);
  const until = async (check: () => boolean, ms = 3000): Promise<void> => {
    const end = Date.now() + ms;
    while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 25));
  };

  it("pushes batched fsChanged for outside writes until unwatch", async () => {
    const id = await addFolder();
    const sink: Reply[] = [];
    await call({ type: "fsWatch", folderId: id }, undefined, sink);
    expect(sink[0]!.message.type).toBe("fsDone");
    await new Promise((resolve) => setTimeout(resolve, 100));
    await fs.writeFile(path.join(root, "x.txt"), "x");
    await fs.writeFile(path.join(root, "y.txt"), "y");
    await until(() => changes(sink).some((m) => m.type === "fsChanged" && m.paths.includes("y.txt")));
    const events = changes(sink);
    expect(events[0]).toMatchObject({ type: "fsChanged", folderId: id });
    expect(events.flatMap((m) => (m.type === "fsChanged" ? m.paths : []))).toEqual(expect.arrayContaining(["x.txt", "y.txt"]));
    await one({ type: "fsUnwatch", folderId: id });
    const seen = changes(sink).length;
    await fs.writeFile(path.join(root, "z.txt"), "z");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(changes(sink).length).toBe(seen);
  });

  it("stops every watch of a session when its socket closes", async () => {
    const tracked = trackWatches(watchLibrary);
    handlers = createFsHandlers({ registry: createFolderRegistry(path.join(dir, "data", "site-folders.json")), pickFolder: async () => picked, watch: tracked.watch, logger: SILENT, trash: trashInto });
    const id = await addFolder();
    const sink: Reply[] = [];
    await call({ type: "fsWatch", folderId: id }, undefined, sink);
    tracked.stopAll();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await fs.writeFile(path.join(root, "late.txt"), "z");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(changes(sink)).toEqual([]);
  });
});
