/** Pins the site pairing store: only the secret's SHA-256 is kept, in an owner-only JSON file that survives a restart. */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createSitePairingStore } from "../../../src/helper/node/sitePairing";

const ORIGIN = "https://labshelf.org";
let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "site-pairing-"));
  file = path.join(dir, "data", "site-pairings.json");
});
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

describe("createSitePairingStore", () => {
  it("2.1b stores only the secret's hash, in a 0o600 file", async () => {
    const store = createSitePairingStore(file);
    const { pairingId, secret } = await store.add(ORIGIN, "Firefox");
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const text = await fs.readFile(file, "utf8");
    expect(text).not.toContain(secret);
    const saved = JSON.parse(text) as { version: number; pairings: Array<Record<string, unknown>> };
    expect(saved.version).toBe(1);
    expect(saved.pairings).toEqual([expect.objectContaining({
      id: pairingId, origin: ORIGIN, label: "Firefox", secretHash: createHash("sha256").update(secret).digest("hex"),
    })]);
    if (process.platform !== "win32") { expect((await fs.stat(file)).mode & 0o777).toBe(0o600); }
  });

  it("2.1c verifies the secret after a restart and refuses any other secret, id or origin", async () => {
    const { pairingId, secret } = await createSitePairingStore(file).add(ORIGIN, "Chrome");
    const store = createSitePairingStore(file);
    expect(await store.verify(pairingId, secret, ORIGIN)).toBe(true);
    expect(await store.verify(pairingId, "B".repeat(43), ORIGIN)).toBe(false);
    expect(await store.verify("unknown", secret, ORIGIN)).toBe(false);
    expect(await store.verify(pairingId, secret, "http://localhost:4321")).toBe(false);
  });

  it("A2 keeps one helper id across restarts and lists pairings without their hash", async () => {
    const first = createSitePairingStore(file);
    const id = await first.helperId();
    await first.add(ORIGIN, "Chrome");
    expect(await createSitePairingStore(file).helperId()).toBe(id);
    const list = await createSitePairingStore(file).list();
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty("secretHash");
    expect(list[0]).toMatchObject({ origin: ORIGIN, label: "Chrome" });
  });

  it("A2 revokes a pairing: remove makes its secret fail", async () => {
    const store = createSitePairingStore(file);
    const kept = await store.add(ORIGIN, "Chrome");
    const gone = await store.add(ORIGIN, "Firefox");
    expect(await store.remove(gone.pairingId)).toBe(true);
    expect(await store.verify(gone.pairingId, gone.secret, ORIGIN)).toBe(false);
    expect(await store.verify(kept.pairingId, kept.secret, ORIGIN)).toBe(true);
    expect((await store.list()).map((p) => p.label)).toEqual(["Chrome"]);
  });

  it("A2 keeps every pairing when adds run at once", async () => {
    const store = createSitePairingStore(file);
    await Promise.all([store.add(ORIGIN, "a"), store.add(ORIGIN, "b"), store.add(ORIGIN, "c")]);
    expect((await createSitePairingStore(file).list()).map((p) => p.label).sort()).toEqual(["a", "b", "c"]);
  });
});
