/** Records cached by a version with another record shape are read from the files before anything is shown. */
import { IdbFileSystem } from "../../src/storage/idb";
import { clearFakeDb, fakeRows, putFile } from "../support/fakeIdb";

jest.mock("webextension-polyfill", () => ({ storage: { local: { get: async () => ({}), set: async () => undefined } } }));
jest.mock("idb", () => ({ openDB: async () => require("../support/fakeIdb").fakeDb }));
let fileSystem: unknown;
jest.mock("../../src/storage/libraryFileSystem", () => ({ createLibraryFileSystem: () => fileSystem }));

type Records = typeof import("../../src/storage/records");
const freshModule = (): Records => {
  let records: Records | undefined;
  jest.isolateModules(() => { records = require("../../src/storage/records") as Records; });
  return records!;
};

const old = (id: string) => ({ paperId: id, record: { id, title: "Tool" }, folderPath: `papers/${id}`, outdated: true });

beforeEach(() => {
  clearFakeDb();
  fileSystem = new IdbFileSystem();
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});

it("gives an item of another kind its kind on the first read, of the list or of one item", async () => {
  for (const read of [async (records: Records) => (await records.listCachedPaperRecords())[0], (records: Records) => records.readCachedPaperRecord("tool")]) {
    clearFakeDb();
    putFile("papers/tool/metadata.yaml", "title: Tool\nkind: repo\n");
    fakeRows.metadata.set("tool", old("tool"));
    expect(await read(freshModule())).toMatchObject({ id: "tool", kind: "repo" });
    expect(fakeRows.metadata.get("tool")).not.toHaveProperty("outdated");
  }
});

it("keeps the old records when the library cannot be reached", async () => {
  fileSystem = { listDir: async () => { throw new Error("offline"); }, stat: async () => undefined, readText: async () => "" };
  fakeRows.metadata.set("tool", old("tool"));
  expect(await freshModule().listCachedPaperRecords()).toEqual([{ id: "tool", title: "Tool" }]);
});
