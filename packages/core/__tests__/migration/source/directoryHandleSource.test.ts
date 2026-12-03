import { createDirectoryHandleSource, type DirectoryHandleLike } from "../../../src/migration/source/directoryHandleSource.js";

type Tree = { [name: string]: Tree | string };

function fakeDirectory(name: string, tree: Tree): DirectoryHandleLike {
  const notFound = (what: string): Error => Object.assign(new Error(`NotFoundError: ${what}`), { name: "NotFoundError" });
  return {
    kind: "directory",
    name,
    async *entries() {
      for (const [entryName, value] of Object.entries(tree)) yield [entryName, { kind: typeof value === "string" ? "file" : "directory" }] as [string, { kind: "file" | "directory" }];
    },
    async getDirectoryHandle(child: string) {
      const value = tree[child];
      if (value === undefined || typeof value === "string") throw notFound(child);
      return fakeDirectory(child, value);
    },
    async getFileHandle(child: string) {
      const value = tree[child];
      if (typeof value !== "string") throw notFound(child);
      const bytes = new TextEncoder().encode(value);
      return { async getFile() { return { size: bytes.length, async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer; } }; } };
    },
  };
}

const TREE: Tree = { "lib.bib": "@misc{a}", files: { "1": { "x.pdf": "PDF-1" }, "readme.txt": "hello" } };
const source = () => createDirectoryHandleSource(fakeDirectory("Picked Folder", TREE));
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const names = async (dir: string): Promise<string[]> => (await source().list(dir)).map((entry) => `${entry.kind}:${entry.name}`).sort();

describe("createDirectoryHandleSource", () => {
  it("2.1b names the source after the handle", () => {
    expect(source().name).toBe("Picked Folder");
  });

  it("2.1b lists the root and nested directories", async () => {
    expect(await names("")).toEqual(["directory:files", "file:lib.bib"]);
    expect(await names("files")).toEqual(["directory:1", "file:readme.txt"]);
    expect(await names("files/1")).toEqual(["file:x.pdf"]);
  });

  it("2.1b reads a file at the root and a nested one", async () => {
    expect(text(await source().read("lib.bib"))).toBe("@misc{a}");
    expect(text(await source().read("files/1/x.pdf"))).toBe("PDF-1");
  });

  it("2.1b stats files with their size and directories as directory", async () => {
    expect(await source().stat("files/1/x.pdf")).toMatchObject({ kind: "file", size: 5 });
    expect(await source().stat("files/1")).toMatchObject({ kind: "directory" });
    expect(await source().stat("lib.bib")).toMatchObject({ kind: "file", size: 8 });
  });

  it("2.1b stat returns undefined for a missing path", async () => {
    expect(await source().stat("files/2/nope.pdf")).toBeUndefined();
    expect(await source().stat("nothing")).toBeUndefined();
  });

  it("2.1b read of a missing file throws an error naming the path", async () => {
    await expect(source().read("files/1/missing.pdf")).rejects.toThrow("files/1/missing.pdf");
  });

  it("2.1b resolves .. segments and rejects paths leaving the root", async () => {
    expect(text(await source().read("files/1/../readme.txt"))).toBe("hello");
    await expect(source().read("../outside.txt")).rejects.toThrow("Outside the import folder");
  });
});
