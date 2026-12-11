// A cloud-primary Mirror as the page's file system: rename, trash and removeTree in one edit batch each, empty folders kept by a hidden
// marker row, bytes that round-trip, and the client's edit batch on the wire.
import { base64ToBytes } from "@labshelf/core";
import { createMirrorFileSystem, KEEP_MARKER } from "../../src/remoteLibrary/mirrorFileSystem";
import { openRemoteLibrary, type BatchAnswer, type BatchOp, type EditAnswer, type RemoteLibraryClient } from "../../src/remoteLibrary/mirrorClient";

/** A Mirror in memory that applies edits and batches the way the Worker does, all or nothing with base checks. */
function fakeMirror(initial: Record<string, string | Uint8Array> = {}) {
  const rows = new Map<string, Uint8Array>();
  const hashes = new Map<string, string>();
  let n = 0;
  const put = (path: string, data: string | Uint8Array): string => {
    rows.set(path, typeof data === "string" ? new TextEncoder().encode(data) : data.slice());
    const hash = `h${++n}`;
    hashes.set(path, hash);
    return hash;
  };
  for (const [path, data] of Object.entries(initial)) { put(path, data); }
  const batches: BatchOp[][] = [];
  const known = new Map(hashes);
  const client: Pick<RemoteLibraryClient, "file" | "bytes" | "hashOf" | "write" | "remove" | "editBatch"> = {
    file: async (path) => new TextDecoder().decode(rows.get(path)),
    bytes: async (path) => rows.get(path)!.slice(),
    hashOf: (path) => known.get(path) ?? "",
    write: async (path, data, base): Promise<EditAnswer> => {
      if ((hashes.get(path) ?? "") !== base) { return { ok: false, conflict: true, hash: hashes.get(path) ?? "" }; }
      const hash = put(path, data);
      known.set(path, hash);
      return { ok: true, hash };
    },
    remove: async (path, base): Promise<EditAnswer> => {
      if ((hashes.get(path) ?? "") !== base) { return { ok: false, conflict: true, hash: hashes.get(path) ?? "" }; }
      rows.delete(path); hashes.delete(path); known.set(path, "");
      return { ok: true, hash: "" };
    },
    editBatch: async (ops): Promise<BatchAnswer> => {
      batches.push([...ops]);
      for (const op of ops) {
        if ((hashes.get(op.path) ?? "") !== op.base) { return { ok: false, conflict: true, path: op.path, hash: hashes.get(op.path) ?? "" }; }
      }
      const results: { op: BatchOp["op"]; path: string; hash: string; to?: string }[] = [];
      for (const op of ops) {
        if (op.op === "put") { const hash = put(op.path, op.data); known.set(op.path, hash); results.push({ op: "put", path: op.path, hash }); }
        if (op.op === "delete") { rows.delete(op.path); hashes.delete(op.path); known.set(op.path, ""); results.push({ op: "delete", path: op.path, hash: "" }); }
        if (op.op === "move") {
          const hash = hashes.get(op.path)!;
          rows.set(op.to, rows.get(op.path)!); hashes.set(op.to, hash); rows.delete(op.path); hashes.delete(op.path);
          known.set(op.path, ""); known.set(op.to, hash);
          results.push({ op: "move", path: op.path, to: op.to, hash });
        }
      }
      return { ok: true, results };
    },
  };
  const index = () => [...rows.keys()].map((path) => ({ path, kind: path.endsWith(".pdf") ? "pdf" : "source", size: rows.get(path)!.length, updated: 1 }));
  return { client, rows, batches, index };
}

const open = async (mirror: ReturnType<typeof fakeMirror>, cloudPrimary = true) =>
  createMirrorFileSystem(mirror.index(), { ...mirror.client, cloudPrimary }, 5);

describe("a cloud-primary Mirror file system", () => {
  it("renames a folder with every row under it in one batch, and the folder it leaves stays as a marker", async () => {
    const mirror = fakeMirror({ "papers/a/p1/metadata.yaml": "id: p1", "papers/a/p1/paper.pdf": new Uint8Array([1, 2]), "papers/b/x.md": "x" });
    const fs = await open(mirror);
    await fs.rename("papers/a/p1", "papers/b/p1");
    expect(mirror.batches).toHaveLength(1);
    expect([...mirror.rows.keys()].sort()).toEqual(["papers/a/.labshelf-keep", "papers/b/p1/metadata.yaml", "papers/b/p1/paper.pdf", "papers/b/x.md"]);
    expect(await fs.readText("papers/b/p1/metadata.yaml")).toBe("id: p1");
    expect(await fs.exists("papers/a/p1")).toBe(false);
    expect(await fs.listDir("papers/a")).toEqual([]);
    expect(await fs.exists("papers/a")).toBe(true);
  });

  it("refuses a rename onto an existing path, but allows a change of letter case", async () => {
    const mirror = fakeMirror({ "projects/a/main.qmd": "a", "projects/b/main.qmd": "b" });
    const fs = await open(mirror);
    await expect(fs.rename("projects/a", "projects/b")).rejects.toThrow(/exists/);
    expect(mirror.batches).toHaveLength(0);
    await fs.rename("projects/a", "projects/A");
    expect(mirror.rows.has("projects/A/main.qmd")).toBe(true);
  });

  it("trashes and removes a folder tree, every row in one batch; a missing target is already removed", async () => {
    const mirror = fakeMirror({ "spaces/s/space.json": "{}", "spaces/s/notes/n.qmd": "n", "spaces/t/space.json": "{}" });
    const fs = await open(mirror);
    await fs.trash("spaces/s");
    expect(mirror.batches[0]?.map((op) => op.op)).toEqual(["delete", "delete"]);
    expect([...mirror.rows.keys()]).toEqual(["spaces/t/space.json"]);
    expect(await fs.listDir("spaces")).toEqual(["t"]);
    await fs.removeTree("spaces/t");
    await fs.removeTree("spaces/gone");
    // The emptied parent stays, as a folder on disk does.
    expect([...mirror.rows.keys()]).toEqual([`spaces/${KEEP_MARKER}`]);
    expect(await fs.listDir("spaces")).toEqual([]);
    expect(mirror.batches).toHaveLength(2);
  });

  it("keeps an empty folder as a hidden marker, dropped once the folder gets content", async () => {
    const mirror = fakeMirror();
    const fs = await open(mirror);
    await fs.mkdir("papers/new");
    await fs.flush();
    expect(mirror.rows.has(`papers/new/${KEEP_MARKER}`)).toBe(true);
    expect(await fs.listDir("papers/new")).toEqual([]);
    expect(await fs.stat(`papers/new/${KEEP_MARKER}`)).toBeUndefined();
    const reopened = await open(mirror);
    expect(await reopened.listDir("papers")).toEqual(["new"]);
    await reopened.writeText("papers/new/notes.qmd", "hi");
    expect([...mirror.rows.keys()]).toEqual(["papers/new/notes.qmd"]);
  });

  it("sends no marker for a folder a file is written into right away", async () => {
    const mirror = fakeMirror();
    const fs = await open(mirror);
    await fs.ensureDir("papers/p");
    await fs.writeText("papers/p/metadata.yaml", "id: p");
    await fs.flush();
    expect([...mirror.rows.keys()]).toEqual(["papers/p/metadata.yaml"]);
  });

  it("round-trips a PDF's bytes", async () => {
    const mirror = fakeMirror();
    const fs = await open(mirror);
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 255, 128, 10]);
    await fs.writeFile("papers/p/paper.pdf", pdf);
    expect(Array.from(mirror.rows.get("papers/p/paper.pdf")!)).toEqual(Array.from(pdf));
    const reopened = await open(mirror);
    expect(Array.from(await reopened.readFile("papers/p/paper.pdf"))).toEqual(Array.from(pdf));
  });

  it("a copy of a computer's library still refuses moves and folder deletes", async () => {
    const mirror = fakeMirror({ "projects/a/main.qmd": "a" });
    const fs = await open(mirror, false);
    expect(fs.cloudPrimary).toBe(false);
    await expect(fs.rename("projects/a", "projects/b")).rejects.toThrow(/not available/);
    await expect(fs.removeTree("projects/a")).rejects.toThrow(/not available/);
    expect(mirror.batches).toHaveLength(0);
  });
});

describe("the client's edit batch", () => {
  const RELAY = "https://labshelf-relay-abc.owner.workers.dev";
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("reads cloudPrimary from the session, sends puts as base64 and keeps the hashes the batch answers", async () => {
    let sent: unknown;
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/directory/self") { return json({ relayUrl: RELAY }); }
      if (url.pathname === "/mirror/session") { return json({ v: 3, session: "s", expires: 1, cloudPrimary: true }); }
      sent = JSON.parse(String(init?.body));
      return json({ v: 3, results: [{ op: "put", path: "a.pdf", hash: "h1" }, { op: "move", path: "b.md", to: "c.md", hash: "h2" }] });
    }) as typeof globalThis.fetch;
    const state = await openRemoteLibrary("token", { fetch });
    if (state.kind !== "ready") { throw new Error(state.kind); }
    expect(state.cloudPrimary).toBe(true);
    const answer = await state.client.editBatch([{ op: "put", path: "a.pdf", base: "", data: new Uint8Array([0, 255]) }, { op: "move", path: "b.md", base: "h0", to: "c.md" }]);
    expect(answer.ok).toBe(true);
    const ops = (sent as { ops: { data?: string }[] }).ops;
    expect(Array.from(base64ToBytes(ops[0]!.data!))).toEqual([0, 255]);
    expect(ops[1]).toEqual({ op: "move", path: "b.md", base: "h0", to: "c.md" });
    expect(state.client.hashOf("a.pdf")).toBe("h1");
    expect(state.client.hashOf("c.md")).toBe("h2");
    expect(state.client.hashOf("b.md")).toBe("");
  });

  it("answers a conflict and throws a forbidden batch", async () => {
    const answers = [json({ v: 3, error: "conflict", path: "a.md", hash: "x" }, 409), json({ v: 3, error: "forbidden" }, 403)];
    const fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/directory/self") { return json({ relayUrl: RELAY }); }
      if (url.pathname === "/mirror/session") { return json({ v: 3, session: "s", expires: 1 }); }
      return answers.shift()!;
    }) as typeof globalThis.fetch;
    const state = await openRemoteLibrary("token", { fetch });
    if (state.kind !== "ready") { throw new Error(state.kind); }
    expect(state.cloudPrimary).toBe(false);
    await expect(state.client.editBatch([{ op: "delete", path: "a.md", base: "h" }])).resolves.toEqual({ ok: false, conflict: true, path: "a.md", hash: "x" });
    await expect(state.client.editBatch([{ op: "delete", path: "a.md", base: "h" }])).rejects.toThrow(/computer/);
  });
});
