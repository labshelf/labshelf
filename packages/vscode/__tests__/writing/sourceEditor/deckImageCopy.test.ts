// copyImageIntoFolder: a file from outside a deck lands in its folder under a safe, free name; the same bytes are reused.
import * as vscode from "vscode";

import { copyImageIntoFolder } from "../../../src/writing/sourceEditor/deckImageCopy";

function fakeFiles(initial: Record<string, number[]>) {
  const store = new Map<string, Uint8Array>(Object.entries(initial).map(([path, bytes]) => [path, new Uint8Array(bytes)]));
  const created: string[] = [];
  const writes: string[] = [];
  return {
    store, created, writes,
    readFile: async (uri: vscode.Uri) => { const bytes = store.get(uri.path); if (!bytes) throw new Error("FileNotFound"); return bytes; },
    writeFile: async (uri: vscode.Uri, bytes: Uint8Array) => { writes.push(uri.path); store.set(uri.path, bytes); },
    createDirectory: async (uri: vscode.Uri) => { created.push(uri.path); },
  };
}

const figures = vscode.Uri.file("/proj/talk/figures");
const copy = (files: ReturnType<typeof fakeFiles>, source: string) => copyImageIntoFolder(vscode.Uri.file(source), figures, files as never);

describe("copyImageIntoFolder", () => {
  it("B16.1 creates the folder and writes the bytes under the file's safe name", async () => {
    const files = fakeFiles({ "/home/me/Pictures/my plot.PNG": [1, 2, 3] });
    expect(await copy(files, "/home/me/Pictures/my plot.PNG")).toBe("my-plot.png");
    expect(files.created).toEqual(["/proj/talk/figures"]);
    expect([...files.store.get("/proj/talk/figures/my-plot.png")!]).toEqual([1, 2, 3]);
  });

  it("B16.1 a different file of that name is kept and the copy is numbered", async () => {
    const files = fakeFiles({ "/out/x.png": [9], "/proj/talk/figures/x.png": [1], "/proj/talk/figures/x-2.png": [2] });
    expect(await copy(files, "/out/x.png")).toBe("x-3.png");
    expect([...files.store.get("/proj/talk/figures/x.png")!]).toEqual([1]);
    expect(files.writes).toEqual(["/proj/talk/figures/x-3.png"]);
  });

  it("B16.1 the same bytes already in the folder are reused and nothing is written", async () => {
    const files = fakeFiles({ "/out/x.png": [9], "/proj/talk/figures/x.png": [9] });
    expect(await copy(files, "/out/x.png")).toBe("x.png");
    expect(files.writes).toEqual([]);
    expect(files.created).toEqual([]);
  });
});
