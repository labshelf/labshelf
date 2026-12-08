// Pins the trial store: OPFS-like folder files, the paper, project and byte limits with TrialLimit, edits and deletes always allowed.
import { createTrialFileSystem, openTrialRoot, TrialLimit } from "../../src/storage/trialFileSystem";
import { FakeDir } from "../support/fakeDirectoryHandle";

const text = (value: string): Uint8Array => new TextEncoder().encode(value);

function setup(limits?: { papers: number; projects: number; bytes: number }) {
  const root = new FakeDir("opfs");
  const fs = createTrialFileSystem({ root: root as unknown as FileSystemDirectoryHandle, ...(limits ? { limits } : {}) });
  return { root, fs };
}

describe("trial store", () => {
  it("7.1b refuses the fifth paper with TrialLimit and keeps the four", async () => {
    const { fs } = setup();
    for (const id of ["a", "b", "c", "d"]) await fs.writeText(`papers/${id}/metadata.yaml`, `id: ${id}`);
    await expect(fs.writeText("papers/e/metadata.yaml", "id: e")).rejects.toBeInstanceOf(TrialLimit);
    await expect(fs.ensureDir("papers/e")).rejects.toMatchObject({ name: "TrialLimit", limit: "papers" });
    expect((await fs.listDir("papers")).sort()).toEqual(["a", "b", "c", "d"]);
    await expect(fs.usage()).resolves.toMatchObject({ papers: 4, projects: 0 });
  });

  it("7.1b refuses the fourth project", async () => {
    const { fs } = setup();
    for (const id of ["p1", "p2", "p3"]) await fs.mkdir(`projects/${id}`);
    await expect(fs.writeText("projects/p4/main.tex", "x")).rejects.toMatchObject({ name: "TrialLimit", limit: "projects" });
    await fs.writeText("projects/p1/main.tex", "inside an existing project");
  });

  it("7.1b refuses a write past the byte limit", async () => {
    const { fs } = setup({ papers: 4, projects: 3, bytes: 100 });
    await fs.writeFile("papers/a/paper.pdf", new Uint8Array(80));
    await expect(fs.writeFile("papers/a/extra.bin", new Uint8Array(30))).rejects.toMatchObject({ name: "TrialLimit", limit: "bytes" });
    await fs.writeFile("papers/a/small.bin", new Uint8Array(20));
    await expect(fs.usage()).resolves.toMatchObject({ bytes: 100 });
  });

  it("7.1b defaults to 50 MB", async () => {
    const { fs } = setup();
    await fs.writeFile("papers/a/paper.pdf", new Uint8Array(50 * 1024 * 1024 - 10));
    await expect(fs.writeFile("papers/b/paper.pdf", new Uint8Array(11))).rejects.toMatchObject({ limit: "bytes" });
  });

  it("7.1b allows edits and deletes at the limit, and frees room after a delete", async () => {
    const { fs } = setup({ papers: 1, projects: 1, bytes: 10 });
    await fs.writeFile("papers/a/notes.qmd", text("0123456789"));
    await fs.writeFile("papers/a/notes.qmd", text("edited text"));
    await expect(fs.readText("papers/a/notes.qmd")).resolves.toBe("edited text");
    await fs.rename("papers/a/notes.qmd", "papers/a/renamed.qmd");
    await fs.deleteFile("papers/a/renamed.qmd");
    await fs.writeFile("papers/b/notes.qmd", text("new"));
    await fs.removeTree("papers/b");
    await expect(fs.usage()).resolves.toMatchObject({ papers: 0, bytes: 0 });
  });

  it("7.1b removes the folders a delete empties, as after a move", async () => {
    const { fs, root } = setup();
    await fs.writeText("papers/a/metadata.yaml", "id: a");
    await fs.writeText(".research/papers/a/data.json", "{}");
    await fs.deleteFile("papers/a/metadata.yaml");
    await fs.deleteFile(".research/papers/a/data.json");
    expect(root.children.size).toBe(0);
  });

  it("clear empties the store", async () => {
    const { fs, root } = setup();
    await fs.writeText("papers/a/metadata.yaml", "id: a");
    await fs.writeText("library.json", "{}");
    await fs.clear();
    expect(root.dump()).toEqual([]);
    await expect(fs.usage()).resolves.toMatchObject({ papers: 0, projects: 0, bytes: 0 });
  });

  it("asks once for persistent storage when the trial starts", async () => {
    const persist = jest.fn(async () => true);
    Object.defineProperty(globalThis.navigator, "storage", { value: { persist }, configurable: true });
    try {
      const { fs } = setup();
      await fs.writeText("papers/a/metadata.yaml", "id: a");
      await fs.writeText("papers/a/notes.qmd", "x");
      expect(persist).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(globalThis.navigator, "storage");
    }
  });
});

it("falls back to the IndexedDB store when getDirectory is refused (Firefox private windows)", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const refused = Object.assign(new Error("Security error when calling GetDirectory"), { name: "SecurityError" });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { storage: { getDirectory: () => Promise.reject(refused) } } });
  try {
    await expect(openTrialRoot()).resolves.toBe("idb");
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
  }
});
