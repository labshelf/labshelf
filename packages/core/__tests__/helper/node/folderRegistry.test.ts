import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { createFolderRegistry } from "../../../src/helper/node/folderRegistry";

let dir: string;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), "folder-registry-")); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

describe("3.1a folder registry", () => {
  it("maps random ids to paths in an owner-only file", async () => {
    const file = path.join(dir, "site-folders.json");
    const registry = createFolderRegistry(file);
    const library = path.join(dir, "My Library");
    const added = await registry.add(library);
    expect(added.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(added.name).toBe("My Library");
    expect(await registry.resolve(added.id)).toBe(library);
    expect(await registry.list()).toEqual([{ id: added.id, name: "My Library" }]);
    const stored = JSON.parse(await fs.readFile(file, "utf8")) as { folders: Array<{ id: string; path: string }> };
    expect(stored.folders).toEqual([expect.objectContaining({ id: added.id, path: library })]);
    if (process.platform !== "win32") expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
  });

  it("keeps one id per path, reloads from the file and removes", async () => {
    const file = path.join(dir, "site-folders.json");
    const first = await createFolderRegistry(file).add(path.join(dir, "a"));
    const again = createFolderRegistry(file);
    expect((await again.add(path.join(dir, "a"))).id).toBe(first.id);
    expect(await again.resolve("x".repeat(22))).toBeUndefined();
    expect(await again.remove(first.id)).toBe(true);
    expect(await again.remove(first.id)).toBe(false);
    expect(await createFolderRegistry(file).list()).toEqual([]);
  });

  it("reads a missing or unreadable file as empty", async () => {
    const file = path.join(dir, "site-folders.json");
    expect(await createFolderRegistry(file).list()).toEqual([]);
    await fs.writeFile(file, "{not json");
    expect(await createFolderRegistry(file).list()).toEqual([]);
  });
});
