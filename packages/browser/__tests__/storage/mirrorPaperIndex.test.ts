// A Mirror that copies a computer's library lists its papers from index/papers.json; a cloud-primary one scans metadata.yaml as a folder does.
import type { ILogger, LocalStat } from "@labshelf/core";
import { listCachedPaperRecords, readMirrorPaperIndex, refreshPaperRecords } from "../../src/storage/records";

jest.mock("webextension-polyfill", () => ({}));
jest.mock("idb", () => ({ openDB: async () => require("../support/fakeIdb").fakeDb }));
jest.mock("../../src/storage/libraryFileSystem", () => ({}));

const logger = { log: async () => undefined, error: async () => undefined } as unknown as ILogger;
const fileStat: LocalStat = { isFile: true, isDirectory: false, mtimeMs: 0, size: 1 };
const INDEX = JSON.stringify({
  version: 1, folders: ["a"],
  papers: [
    { id: "p1", folder: "a", record: { id: "p1", path: "papers/a/p1", title: "One" } },
    { id: "bad", folder: "", record: { title: "no id" } },
  ],
});

function mirrorFs(cloudPrimary: boolean, files: Record<string, string>) {
  return {
    cloudPrimary,
    listDir: async (dir: string) => [...new Set(Object.keys(files).filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1).split("/")[0]!))],
    stat: async (path: string) => (path in files ? fileStat : undefined),
    readText: async (path: string) => { if (!(path in files)) { throw new Error(`missing ${path}`); } return files[path]!; },
  };
}

describe("the paper list of a Mirror", () => {
  it("reads the records of a computer's Mirror from its paper index, leaving out unreadable ones", async () => {
    expect((await readMirrorPaperIndex(mirrorFs(false, { "index/papers.json": INDEX }))).map((record) => record.id)).toEqual(["p1"]);
    await refreshPaperRecords(mirrorFs(false, { "index/papers.json": INDEX }), logger);
    expect((await listCachedPaperRecords()).map((record) => record.id)).toEqual(["p1"]);
  });

  it("lists no papers for a computer's Mirror without an index, and scans a cloud-primary Mirror's folders instead of the index", async () => {
    await refreshPaperRecords(mirrorFs(false, {}), logger);
    expect(await listCachedPaperRecords()).toEqual([]);
    await refreshPaperRecords(mirrorFs(true, { "index/papers.json": INDEX }), logger);
    expect(await listCachedPaperRecords()).toEqual([]);
  });
});
