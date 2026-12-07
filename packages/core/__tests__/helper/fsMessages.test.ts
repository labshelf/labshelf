import { PROTOCOL_VERSION } from "../../src/helper/helperMessages";
import { parseHelperMessage } from "../../src/helper/parseHelperMessage";

const ENV = { v: PROTOCOL_VERSION, id: "1" };
const ID = "A".repeat(22);
const code = (raw: Record<string, unknown>, direction: "toHelper" | "toPage" = "toHelper"): string => {
  const parsed = parseHelperMessage(raw, direction);
  return parsed.ok ? "ok" : parsed.code;
};

describe("3.1c fs messages are read strictly", () => {
  it("accepts the folder and fs requests", () => {
    expect(code({ ...ENV, type: "siteReady" })).toBe("ok");
    expect(code({ ...ENV, type: "libraryFolders" })).toBe("ok");
    expect(code({ ...ENV, type: "libraryFolderAdd" })).toBe("ok");
    expect(code({ ...ENV, type: "libraryFolderRemove", folderId: ID })).toBe("ok");
    for (const type of ["fsListDir", "fsStat", "fsReadFile", "fsDeleteFile", "fsRemoveTree", "fsMkdir", "fsTrash"]) {
      expect(code({ ...ENV, type, folderId: ID, path: "papers/a.pdf" })).toBe("ok");
    }
    expect(code({ ...ENV, type: "fsListDir", folderId: ID, path: "" })).toBe("ok");
    expect(code({ ...ENV, type: "fsWriteFile", folderId: ID, path: "a.txt", bytes: 3 })).toBe("ok");
    expect(code({ ...ENV, type: "fsRename", folderId: ID, from: "a", to: "b/c" })).toBe("ok");
    expect(code({ ...ENV, type: "fsWatch", folderId: ID })).toBe("ok");
    expect(code({ ...ENV, type: "fsUnwatch", folderId: ID })).toBe("ok");
  });

  it("refuses '..', absolute paths, drive letters and backslashes with path", () => {
    for (const path of ["../x", "a/../../b", "/etc/passwd", "C:/x", "c:x", "a\\b", "a//b", "./a"]) {
      expect(code({ ...ENV, type: "fsReadFile", folderId: ID, path })).toBe("path");
    }
    expect(code({ ...ENV, type: "fsRename", folderId: ID, from: "a", to: "../b" })).toBe("path");
  });

  it("refuses unknown fields, malformed folder ids and an absolute folder", () => {
    expect(code({ ...ENV, type: "fsReadFile", folderId: ID, path: "a", root: "/" })).toBe("invalid-field");
    expect(code({ ...ENV, type: "libraryFolderAdd", path: "/Users/me" })).toBe("invalid-field");
    expect(code({ ...ENV, type: "fsReadFile", folderId: "/Users/me", path: "a" })).toBe("invalid-field");
    expect(code({ ...ENV, type: "fsReadFile", folderId: "short", path: "a" })).toBe("invalid-field");
    expect(code({ ...ENV, type: "fsWriteFile", folderId: ID, path: "a", bytes: -1 })).toBe("invalid-field");
  });

  it("reads the replies and the fsChanged event", () => {
    expect(code({ ...ENV, type: "libraryFolderList", folders: [{ id: ID, name: "Library" }] }, "toPage")).toBe("ok");
    expect(code({ ...ENV, type: "libraryFolderAdded", folder: { id: ID, name: "Library" } }, "toPage")).toBe("ok");
    expect(code({ ...ENV, type: "libraryFolderAdded" }, "toPage")).toBe("ok");
    expect(code({ ...ENV, type: "fsNames", names: ["a", "b"] }, "toPage")).toBe("ok");
    expect(code({ ...ENV, type: "fsStatResult", stat: null }, "toPage")).toBe("ok");
    expect(code({ ...ENV, type: "fsStatResult", stat: { isFile: true, isDirectory: false, mtimeMs: 1, size: 2 } }, "toPage")).toBe("ok");
    expect(code({ ...ENV, type: "fsBytes", bytes: 4 }, "toPage")).toBe("ok");
    expect(code({ ...ENV, type: "fsDone" }, "toPage")).toBe("ok");
    expect(code({ ...ENV, type: "fsChanged", folderId: ID, paths: ["a.txt"] }, "toPage")).toBe("ok");
    expect(code({ ...ENV, type: "fsChanged", folderId: ID, paths: "a" }, "toPage")).toBe("invalid-field");
    expect(code({ ...ENV, type: "libraryFolderList", folders: [{ id: ID, name: "L", path: "/x" }] }, "toPage")).toBe("invalid-field");
  });
});
