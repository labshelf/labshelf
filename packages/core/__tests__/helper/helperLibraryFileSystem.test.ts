import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { watchLibrary } from "../../src/bridge/node/hostSession";
import { createHelperLibraryFileSystem } from "../../src/helper/helperLibraryFileSystem";
import { createFolderRegistry } from "../../src/helper/node/folderRegistry";
import { createFsHandlers } from "../../src/helper/node/fsHandlers";
import { createSiteHelperClient, type SiteHelperClient } from "../../src/helper/siteHelperClient";
import { createFakeSiteHelper } from "../support/fakeSiteHelper";
import { fakeLogger } from "../support/fakeLogger";

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

let dir: string;
let root: string;
let client: SiteHelperClient;
let folderId: string;

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "helper-lfs-")));
  root = path.join(dir, "library");
  await fs.mkdir(root);
  await fs.mkdir(path.join(dir, "trash"));
  const handlers = createFsHandlers({
    registry: createFolderRegistry(path.join(dir, "data", "site-folders.json")), pickFolder: async () => root, watch: watchLibrary, logger: fakeLogger(),
    trash: async (target) => { await fs.rename(target, path.join(dir, "trash", path.basename(target))); },
  });
  const helper = createFakeSiteHelper({ port: 27183, handlers });
  let secret: string | undefined;
  client = createSiteHelperClient({
    openSocket: helper.openSocket, ports: [27183], label: "test", logger: fakeLogger(),
    secrets: { read: async () => secret, write: async (value) => { secret = value; }, clear: async () => { secret = undefined; } },
  });
  expect(await client.pair()).toBe("ready");
  folderId = await client.request({ type: "libraryFolderAdd" }, (m) => (m.type === "libraryFolderAdded" ? { done: m.folder!.id } : undefined));
});
afterEach(async () => {
  client.close();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("3.2b HelperLibraryFileSystem keeps the BridgeFileSystem semantics", () => {
  it("lists a missing folder as []", async () => {
    const files = createHelperLibraryFileSystem(client, folderId);
    expect(await files.listDir("missing")).toEqual([]);
  });

  it("writes, reads, stats and lists", async () => {
    const files = createHelperLibraryFileSystem(client, folderId);
    await files.writeText("notes/a.txt", "hello");
    expect(await files.readText("notes/a.txt")).toBe("hello");
    expect(dec(await files.readFile("notes/a.txt"))).toBe("hello");
    expect(await fs.readFile(path.join(root, "notes/a.txt"), "utf8")).toBe("hello");
    expect(await files.listDir("notes")).toEqual(["a.txt"]);
    expect(await files.stat("notes/a.txt")).toMatchObject({ isFile: true, isDirectory: false, size: 5 });
    expect(await files.stat("nope")).toBeUndefined();
    expect(await files.exists("notes")).toBe(true);
    await files.writeFile("empty.bin", new Uint8Array(0));
    expect(await files.readFile("empty.bin")).toEqual(new Uint8Array(0));
    await expect(files.readFile("nope")).rejects.toThrow();
  });

  it("refuses a rename onto an existing destination", async () => {
    const files = createHelperLibraryFileSystem(client, folderId);
    await files.writeFile("a.txt", enc("a"));
    await files.writeFile("b.txt", enc("b"));
    await expect(files.rename("a.txt", "b.txt")).rejects.toThrow();
    expect(await files.readText("b.txt")).toBe("b");
    await files.rename("a.txt", "moved/c.txt");
    expect(await files.readText("moved/c.txt")).toBe("a");
  });

  it("removes a tree, succeeds on a missing path, makes folders, deletes and trashes", async () => {
    const files = createHelperLibraryFileSystem(client, folderId);
    await files.removeTree("never");
    await files.mkdir("empty/sub");
    expect((await files.stat("empty/sub"))?.isDirectory).toBe(true);
    await files.ensureDir("other");
    await files.removeTree("empty");
    expect(await files.exists("empty")).toBe(false);
    await files.writeFile("d.txt", enc("d"));
    await files.deleteFile("d.txt");
    expect(await files.exists("d.txt")).toBe(false);
    await files.writeFile("t.txt", enc("t"));
    await files.trash("t.txt");
    expect(await files.exists("t.txt")).toBe(false);
    expect(await fs.readFile(path.join(dir, "trash", "t.txt"), "utf8")).toBe("t");
  });

  it("forwards fsChanged as onChanged until unsubscribed", async () => {
    const files = createHelperLibraryFileSystem(client, folderId);
    const seen: string[] = [];
    const stop = files.onChanged((paths) => seen.push(...paths));
    const end = Date.now() + 5000;
    while (Date.now() < end && !seen.includes("x.txt")) {
      await fs.writeFile(path.join(root, "x.txt"), String(Date.now()));
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    expect(seen).toContain("x.txt");
    stop();
    await new Promise((resolve) => setTimeout(resolve, 400));
    const count = seen.length;
    await fs.writeFile(path.join(root, "y.txt"), "y");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(seen.length).toBe(count);
  });
});
