// A pasted image written into figures/ beside the edited file of a browser project, under the first free name.
import type { LibraryFileSystem, ProjectEntry } from "@labshelf/core";
import { savePastedImage } from "../../src/writing/source";

function fakeFs(existing: string[] = []) {
  const written = new Map<string, Uint8Array>();
  const fs = {
    ensureDir: async () => undefined,
    listDir: async (dir: string) => [...existing, ...written.keys()].filter((path) => path.startsWith(`${dir}/`)).map((path) => path.slice(dir.length + 1)),
    writeFile: async (path: string, bytes: Uint8Array) => { written.set(path, bytes); },
  } as unknown as LibraryFileSystem;
  return { fs, written };
}

const entry = { kind: "ready", folder: "projects/p", main: "main.tex", settings: { id: "p" } } as unknown as ProjectEntry;
const bytes = new Uint8Array([1, 2, 3]);

describe("savePastedImage", () => {
  it("writes the image into figures/ beside the file and answers its project-relative path", async () => {
    const { fs, written } = fakeFs();
    await expect(savePastedImage(fs, entry, "chapters/intro.tex", "pasted-1.png", bytes)).resolves.toBe("chapters/figures/pasted-1.png");
    expect(written.get("projects/p/chapters/figures/pasted-1.png")).toBe(bytes);
  });

  it("takes the first free name when the folder already holds the image's", async () => {
    const { fs } = fakeFs(["projects/p/figures/pasted-1.png"]);
    await expect(savePastedImage(fs, entry, "main.tex", "pasted-1.png", bytes)).resolves.toBe("figures/pasted-1-2.png");
  });

  it("refuses a name that climbs out of the folder", async () => {
    const { fs, written } = fakeFs();
    await expect(savePastedImage(fs, entry, "main.tex", "../evil.png", bytes)).rejects.toThrow();
    expect(written.size).toBe(0);
  });

  it("passes on the store's refusal, so the editor's toast shows it", async () => {
    const { fs } = fakeFs();
    (fs as { writeFile: unknown }).writeFile = async () => { throw new Error("The trial library is full."); };
    await expect(savePastedImage(fs, entry, "main.tex", "pasted-1.png", bytes)).rejects.toThrow("The trial library is full.");
  });
});
