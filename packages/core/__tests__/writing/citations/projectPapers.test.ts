/** Verifies the ids of a project's papers: cited first, then listed, then those of its linked library folders. */
import type { PaperRecord } from "../../../src/model/index";
import { listProjectPaperIds } from "../../../src/writing/citations/projectPapers";
import { memoryCatalog, writeTree } from "../../support/memoryProjectCatalog";

const DIR = "/project";
const paper = (id: string, path = `papers/${id}`): PaperRecord => ({ id: `id-${id}`, citeKey: id, title: id, path, status: "unread" });
const library = [paper("A"), paper("B"), paper("C"), paper("D", "papers/ml/deep/D"), paper("E", "papers/other/E")];

async function setup(main: string) {
  const context = memoryCatalog();
  await writeTree(context.fs, DIR, { "main.tex": main });
  return context;
}

describe("listProjectPaperIds", () => {
  it("returns the cited papers, then the listed and folder papers not cited", async () => {
    const context = await setup("\\cite{A,B} \\cite{A}");
    const settings = { id: "p", format: "latex" as const, papers: [{ key: "B" }, { key: "C" }], libraryFolders: ["ml"] };
    expect(await listProjectPaperIds(context, { folder: DIR, settings }, library)).toEqual({
      cited: ["id-A", "id-B"], others: ["id-C", "id-D"],
    });
  });

  it("skips cited keys without a library paper and lists a paper once", async () => {
    const context = await setup("\\cite{A,unknown}");
    const settings = { id: "p", format: "latex" as const, papers: [{ key: "C" }, { key: "nope" }, { key: "C" }], libraryFolders: ["ml", "ml/deep"] };
    expect(await listProjectPaperIds(context, { folder: DIR, settings }, library)).toEqual({ cited: ["id-A"], others: ["id-C", "id-D"] });
  });
});
