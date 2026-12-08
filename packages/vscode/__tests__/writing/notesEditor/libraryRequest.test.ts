// A DOI or arXiv id pasted into the notes editor: the page's library request is checked, and the host answers the cite key of the paper found or imported.
import type { PaperRecord } from "@labshelf/core";
import { answerLibraryRequest } from "../../../src/writing/notesEditor/provider";
import { parseLibraryRequest } from "../../../src/writing/notesEditor/protocol";

const paper = { id: "smith2020", citeKey: "smith2020", title: "A paper", doi: "10.1000/xyz123" } as unknown as PaperRecord;
const added = { id: "new2021", citeKey: "new2021", title: "New", arxivId: "2101.00001" } as unknown as PaperRecord;

describe("parseLibraryRequest", () => {
  it("takes a find or import request with a numeric id and a short input", () => {
    expect(parseLibraryRequest({ type: "library", id: 3, method: "find", input: "10.1000/xyz123" })).toEqual({ type: "library", id: 3, method: "find", input: "10.1000/xyz123" });
    expect(parseLibraryRequest({ type: "library", id: 4, method: "import", input: "arXiv:2101.00001", extra: 1 })).toEqual({ type: "library", id: 4, method: "import", input: "arXiv:2101.00001" });
  });

  it("refuses another type, an unknown method, a bad id or input", () => {
    expect(parseLibraryRequest({ type: "save", id: 1, method: "find", input: "x" })).toBeUndefined();
    expect(parseLibraryRequest({ type: "library", id: 1, method: "delete", input: "x" })).toBeUndefined();
    expect(parseLibraryRequest({ type: "library", id: "1", method: "find", input: "x" })).toBeUndefined();
    expect(parseLibraryRequest({ type: "library", id: 1.5, method: "find", input: "x" })).toBeUndefined();
    expect(parseLibraryRequest({ type: "library", id: 1, method: "find", input: "" })).toBeUndefined();
    expect(parseLibraryRequest({ type: "library", id: 1, method: "find", input: "x".repeat(501) })).toBeUndefined();
    expect(parseLibraryRequest(null)).toBeUndefined();
  });
});

describe("answerLibraryRequest", () => {
  const library = { listPapers: async () => [paper], importByIdentifier: jest.fn(async () => added) };

  it("answers the cite key of the library paper a DOI names", async () => {
    await expect(answerLibraryRequest(library, { type: "library", id: 1, method: "find", input: "https://doi.org/10.1000/XYZ123" }))
      .resolves.toEqual({ type: "libraryReply", id: 1, ok: true, citeKey: "smith2020" });
  });

  it("answers no cite key when the library lacks the paper", async () => {
    await expect(answerLibraryRequest(library, { type: "library", id: 2, method: "find", input: "10.1000/other" })).resolves.toEqual({ type: "libraryReply", id: 2, ok: true });
  });

  it("imports the paper and answers its cite key", async () => {
    await expect(answerLibraryRequest(library, { type: "library", id: 3, method: "import", input: "arXiv:2101.00001" }))
      .resolves.toEqual({ type: "libraryReply", id: 3, ok: true, citeKey: "new2021" });
    expect(library.importByIdentifier).toHaveBeenCalledWith("arXiv:2101.00001");
  });

  it("answers the failure without a library or when the import fails", async () => {
    await expect(answerLibraryRequest(undefined, { type: "library", id: 4, method: "find", input: "10.1000/xyz123" })).resolves.toMatchObject({ ok: false });
    const failing = { ...library, importByIdentifier: async () => { throw new Error("offline"); } };
    await expect(answerLibraryRequest(failing, { type: "library", id: 5, method: "import", input: "10.1000/x" })).resolves.toEqual({ type: "libraryReply", id: 5, ok: false, error: "offline" });
  });
});
