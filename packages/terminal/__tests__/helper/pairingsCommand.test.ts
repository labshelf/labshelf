// Pins the Helper's site management flags: --pairings, --revoke, --folders and --forget-folder over a real pairing store and folder registry in a scratch folder.
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { createFolderRegistry, createSitePairingStore } from "@labshelf/core/helper/node";
import { PAIRINGS_COMMAND_FLAGS, runPairingsCommand } from "../../src/helper/pairingsCommand";
import { makeTempDir } from "../fixtures/library";

const ORIGIN = "https://labshelf.example";

async function setup() {
  const dir = await makeTempDir();
  const pairing = createSitePairingStore(path.join(dir, "site-pairings.json"));
  const folders = createFolderRegistry(path.join(dir, "site-folders.json"));
  const out: string[] = [];
  const err: string[] = [];
  const run = (...argv: string[]): Promise<number> => runPairingsCommand(argv, { pairing, folders, out: (line) => out.push(line), err: (line) => err.push(line) });
  return { dir, pairing, folders, out, err, run };
}

describe("runPairingsCommand", () => {
  it("names the four flags it handles", () => {
    expect(PAIRINGS_COMMAND_FLAGS).toEqual(["--pairings", "--revoke", "--folders", "--forget-folder"]);
  });

  it("4.2a --pairings prints one line per pairing with label, origin, created and last seen, and never a secret or hash", async () => {
    const { dir, pairing, out, run } = await setup();
    const first = await pairing.add(ORIGIN, "Chrome on laptop");
    await pairing.add("https://other.example", "Firefox");

    expect(await run("--pairings")).toBe(0);

    expect(out).toHaveLength(2);
    const [listed] = await pairing.list();
    expect(out[0]).toContain(first.pairingId);
    expect(out[0]).toContain("Chrome on laptop");
    expect(out[0]).toContain(ORIGIN);
    expect(out[0]).toContain(listed!.createdAt);
    expect(out[0]).toContain(listed!.lastSeenAt);
    const stored = JSON.parse(await fs.readFile(path.join(dir, "site-pairings.json"), "utf8")) as { pairings: { secretHash: string }[] };
    const text = out.join("\n");
    expect(text).not.toContain(first.secret);
    for (const { secretHash } of stored.pairings) expect(text).not.toContain(secretHash);
  });

  it("4.2a --pairings says so when nothing is paired", async () => {
    const { out, run } = await setup();
    expect(await run("--pairings")).toBe(0);
    expect(out).toEqual(["No paired sites."]);
  });

  it("4.2a --revoke <id> removes that pairing only, and its siteAuth check fails afterwards", async () => {
    const { pairing, out, run } = await setup();
    const gone = await pairing.add(ORIGIN, "Chrome");
    const kept = await pairing.add(ORIGIN, "Firefox");
    expect(await pairing.verify(gone.pairingId, gone.secret, ORIGIN)).toBe(true);

    expect(await run("--revoke", gone.pairingId)).toBe(0);

    expect(await pairing.verify(gone.pairingId, gone.secret, ORIGIN)).toBe(false);
    expect(await pairing.verify(kept.pairingId, kept.secret, ORIGIN)).toBe(true);
    expect(out.join("\n")).toContain(gone.pairingId);
  });

  it("4.2a --revoke all removes every pairing", async () => {
    const { pairing, run } = await setup();
    const a = await pairing.add(ORIGIN, "Chrome");
    const b = await pairing.add(ORIGIN, "Firefox");

    expect(await run("--revoke", "all")).toBe(0);

    expect(await pairing.list()).toEqual([]);
    expect(await pairing.verify(a.pairingId, a.secret, ORIGIN)).toBe(false);
    expect(await pairing.verify(b.pairingId, b.secret, ORIGIN)).toBe(false);
  });

  it("4.2a --revoke fails with exit 1 for an unknown id or a missing argument and changes nothing", async () => {
    const { pairing, err, run } = await setup();
    await pairing.add(ORIGIN, "Chrome");

    expect(await run("--revoke", "nope")).toBe(1);
    expect(await run("--revoke")).toBe(1);

    expect(err).toHaveLength(2);
    expect(await pairing.list()).toHaveLength(1);
  });

  it("4.2b --folders prints id, name and path of every registered folder", async () => {
    const { dir, folders, out, run } = await setup();
    const library = path.join(dir, "My Library");
    const added = await folders.add(library);

    expect(await run("--folders")).toBe(0);

    expect(out).toHaveLength(1);
    expect(out[0]).toContain(added.id);
    expect(out[0]).toContain("My Library");
    expect(out[0]).toContain(library);
  });

  it("4.2b --folders says so when none is registered", async () => {
    const { out, run } = await setup();
    expect(await run("--folders")).toBe(0);
    expect(out).toEqual(["No registered folders."]);
  });

  it("4.2b --forget-folder removes the mapping, so a later fs request with that id finds no folder (unknownFolder)", async () => {
    const { dir, folders, run } = await setup();
    const forgotten = await folders.add(path.join(dir, "a"));
    const kept = await folders.add(path.join(dir, "b"));

    expect(await run("--forget-folder", forgotten.id)).toBe(0);

    expect(await folders.resolve(forgotten.id)).toBeUndefined();
    expect(await folders.resolve(kept.id)).toBe(path.join(dir, "b"));
    expect(await folders.list()).toEqual([kept]);
  });

  it("4.2b --forget-folder fails with exit 1 for an unknown id or a missing argument", async () => {
    const { dir, folders, err, run } = await setup();
    await folders.add(path.join(dir, "a"));

    expect(await run("--forget-folder", "nope")).toBe(1);
    expect(await run("--forget-folder")).toBe(1);

    expect(err).toHaveLength(2);
    expect(await folders.list()).toHaveLength(1);
  });
});
