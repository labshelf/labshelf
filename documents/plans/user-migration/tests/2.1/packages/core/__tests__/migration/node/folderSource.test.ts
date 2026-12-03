import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createFolderSource } from "../../../src/migration/node/folderSource.js";

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe("createFolderSource", () => {
  let base: string;
  let root: string;
  let outside: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "labshelf-folder-source-"));
    root = path.join(base, "Zotero Export");
    outside = path.join(base, "elsewhere.pdf");
    fs.mkdirSync(path.join(root, "files", "1"), { recursive: true });
    fs.writeFileSync(path.join(root, "lib.bib"), "@misc{a}");
    fs.writeFileSync(path.join(root, "files", "1", "x.pdf"), "PDF-1");
    fs.writeFileSync(outside, "ABSOLUTE");
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it("2.1c names the source after the folder", () => {
    expect(createFolderSource(root).name).toBe("Zotero Export");
  });

  it("2.1c lists the root and a nested folder with kinds", async () => {
    const source = createFolderSource(root);
    expect((await source.list("")).map((e) => `${e.kind}:${e.name}`).sort()).toEqual(["directory:files", "file:lib.bib"]);
    expect((await source.list("files/1")).map((e) => `${e.kind}:${e.name}`)).toEqual(["file:x.pdf"]);
  });

  it("2.1c reads files by relative POSIX path", async () => {
    const source = createFolderSource(root);
    expect(text(await source.read("lib.bib"))).toBe("@misc{a}");
    expect(text(await source.read("files/1/x.pdf"))).toBe("PDF-1");
  });

  it("2.1c reads a file by absolute path", async () => {
    expect(text(await createFolderSource(root).read(outside))).toBe("ABSOLUTE");
  });

  it("2.1c stats an absolute path and relative paths", async () => {
    const source = createFolderSource(root);
    expect(await source.stat(outside)).toMatchObject({ kind: "file", size: 8 });
    expect(await source.stat("files/1/x.pdf")).toMatchObject({ kind: "file", size: 5 });
    expect(await source.stat("files")).toMatchObject({ kind: "directory" });
  });

  it("2.1c stat returns undefined for a missing path", async () => {
    expect(await createFolderSource(root).stat("files/none.pdf")).toBeUndefined();
  });

  it("2.1c read of a missing file throws an error naming the path", async () => {
    await expect(createFolderSource(root).read("files/1/missing.pdf")).rejects.toThrow("files/1/missing.pdf");
  });

  it("2.1c resolves .. inside the root and rejects a relative path leaving it", async () => {
    const source = createFolderSource(root);
    expect(text(await source.read("files/1/../../lib.bib"))).toBe("@misc{a}");
    await expect(source.read("../elsewhere.pdf")).rejects.toThrow("Outside the import folder");
  });
});
