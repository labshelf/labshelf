import { listLibraryFolders } from "../../../../src/library/node/location";

describe("listLibraryFolders", () => {
  it("lists each sync folder's LabShelf folder, then the local one, with its group and name", () => {
    expect(listLibraryFolders([{ tool: "dropbox", path: "/home/me/Dropbox" }], "/home/me")).toEqual([
      { path: "/home/me/Dropbox/LabShelf", label: "~/Dropbox/LabShelf", detail: "synced by Dropbox", group: "synced", name: "Dropbox" },
      { path: "/home/me/LabShelf", label: "~/LabShelf", detail: "only on this computer", group: "local", name: "Home folder" },
    ]);
  });

  it("lists only the local home folder when no sync folder is detected", () => {
    expect(listLibraryFolders([], "/home/me")).toEqual([
      { path: "/home/me/LabShelf", label: "~/LabShelf", detail: "only on this computer", group: "local", name: "Home folder" },
    ]);
  });
});
