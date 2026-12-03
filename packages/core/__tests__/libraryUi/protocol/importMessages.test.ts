import { parseUiMessage } from "../../../src/libraryUi/protocol";

describe("4.1b parseUiMessage with the library import and export messages", () => {
  it("4.1b accepts importLibrary, importLibraryConfirm, exportLibrary and cancelLibraryTask", () => {
    const messages = [
      { type: "importLibrary" },
      { type: "importLibraryConfirm", requestId: "r1", confirmed: true },
      { type: "importLibraryConfirm", requestId: "r1", confirmed: false },
      { type: "exportLibrary", embedHighlights: true },
      { type: "exportLibrary", embedHighlights: false },
      { type: "exportLibrary", folder: "papers/Thesis", embedHighlights: true },
      { type: "cancelLibraryTask", requestId: "r1" },
    ];
    for (const m of messages) expect(parseUiMessage(m)).toEqual(m);
  });

  it("4.1b rejects importLibraryConfirm without a request id or a boolean answer", () => {
    const bad = [
      { type: "importLibraryConfirm", confirmed: true },
      { type: "importLibraryConfirm", requestId: "", confirmed: true },
      { type: "importLibraryConfirm", requestId: 7, confirmed: true },
      { type: "importLibraryConfirm", requestId: "r1" },
      { type: "importLibraryConfirm", requestId: "r1", confirmed: "yes" },
    ];
    for (const m of bad) expect(parseUiMessage(m)).toBeNull();
  });

  it("4.1b rejects exportLibrary without a boolean embedHighlights", () => {
    const bad = [
      { type: "exportLibrary" },
      { type: "exportLibrary", embedHighlights: "yes" },
      { type: "exportLibrary", folder: "papers/A" },
    ];
    for (const m of bad) expect(parseUiMessage(m)).toBeNull();
  });

  it("4.1b rejects an exportLibrary folder that is not a path inside papers", () => {
    const bad = [
      { type: "exportLibrary", folder: 7, embedHighlights: true },
      { type: "exportLibrary", folder: "/etc", embedHighlights: true },
      { type: "exportLibrary", folder: "papers/../x", embedHighlights: true },
    ];
    for (const m of bad) expect(parseUiMessage(m)).toBeNull();
  });

  it("4.1b rejects cancelLibraryTask without a request id", () => {
    const bad = [{ type: "cancelLibraryTask" }, { type: "cancelLibraryTask", requestId: "" }, { type: "cancelLibraryTask", requestId: 3 }];
    for (const m of bad) expect(parseUiMessage(m)).toBeNull();
  });
});
