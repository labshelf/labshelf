import { strToU8, zipSync } from "fflate";
import { createZipSource } from "../../../src/migration/source/zipSource.js";

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const names = async (source: ReturnType<typeof createZipSource>, dir: string): Promise<string[]> => (await source.list(dir)).map((entry) => `${entry.kind}:${entry.name}`).sort();

function zip(files: Record<string, string>): Uint8Array {
  const input: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(files)) input[path] = strToU8(content);
  return zipSync(input);
}

describe("createZipSource", () => {
  const multi = () => createZipSource(zip({ "a.bib": "@misc{a}", "files/1/x.pdf": "PDF-1", "files/2/y.pdf": "PDF-22", "notes/readme.txt": "hi" }), "My Export.zip");

  it("2.1a names the source after the zip file without .zip", () => {
    expect(multi().name).toBe("My Export");
  });

  it("2.1a lists files and derived directories of the root", async () => {
    expect(await names(multi(), "")).toEqual(["directory:files", "directory:notes", "file:a.bib"]);
  });

  it("2.1a lists a nested directory derived from file paths", async () => {
    expect(await names(multi(), "files")).toEqual(["directory:1", "directory:2"]);
    expect(await names(multi(), "files/1")).toEqual(["file:x.pdf"]);
  });

  it("2.1a reads the bytes of a file", async () => {
    expect(text(await multi().read("files/2/y.pdf"))).toBe("PDF-22");
  });

  it("2.1a stats a file with its size and a directory as directory", async () => {
    const source = multi();
    expect(await source.stat("files/2/y.pdf")).toMatchObject({ kind: "file", size: 6 });
    expect(await source.stat("files")).toMatchObject({ kind: "directory" });
    expect((await source.stat("")) ?? {}).toMatchObject({ kind: "directory" });
  });

  it("2.1a stat returns undefined for a missing path", async () => {
    expect(await multi().stat("nope.txt")).toBeUndefined();
  });

  it("2.1a read of a missing file throws an error naming the path", async () => {
    await expect(multi().read("files/9/missing.pdf")).rejects.toThrow("files/9/missing.pdf");
  });

  it("2.1a resolves .. segments inside the root", async () => {
    expect(text(await multi().read("files/1/../2/y.pdf"))).toBe("PDF-22");
  });

  it("2.1a rejects a path leaving the root", async () => {
    await expect(multi().read("../secret.txt")).rejects.toThrow("Outside the import folder");
    await expect(multi().read("files/../../secret.txt")).rejects.toThrow("Outside the import folder");
  });

  it("2.1a strips a single top folder so it becomes the root", async () => {
    const source = createZipSource(zip({ "Exported Items/Exported Items.bib": "@misc{a}", "Exported Items/files/1/x.pdf": "PDF" }), "export.zip");
    expect(await names(source, "")).toEqual(["directory:files", "file:Exported Items.bib"]);
    expect(text(await source.read("files/1/x.pdf"))).toBe("PDF");
  });

  it("2.1a keeps the top folders when there are two of them", async () => {
    const source = createZipSource(zip({ "one/a.bib": "@misc{a}", "two/b.bib": "@misc{b}" }), "export.zip");
    expect(await names(source, "")).toEqual(["directory:one", "directory:two"]);
  });

  it("2.1a ignores __MACOSX entries and .DS_Store files", async () => {
    const source = createZipSource(zip({ "__MACOSX/Lib/._a.bib": "junk", "Lib/a.bib": "@misc{a}", "Lib/.DS_Store": "junk" }), "lib.zip");
    // __MACOSX does not count as a second top folder, so Lib is stripped.
    expect(await names(source, "")).toEqual(["file:a.bib"]);
    expect(await source.stat(".DS_Store")).toBeUndefined();
  });

  it("2.1a throws 'Not a zip file' on other bytes", () => {
    expect(() => createZipSource(strToU8("this is plainly not a zip archive, just text"), "x.zip")).toThrow("Not a zip file");
  });
});
