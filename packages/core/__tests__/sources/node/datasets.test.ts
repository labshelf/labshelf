/** Datasets: the manifest, which files are copied, what is safe inside the library, and the check against the disk. */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { createLibraryLayout, deriveSourceIdentity, parseConflictName, parsePaperMetadata, type DatasetSource } from "@labshelf/core";

import { scanConflictCopies } from "../../../src/library/conflicts/node/index";
import { countPaperFolders } from "../../../src/library/node/index";
import { addDataset, verifyDataset } from "../../../src/sources/node/index";
import { listAll, makeSourcesHarness, type SourcesHarness } from "./sourcesHarness";

let h: SourcesHarness;
beforeEach(async () => { h = await makeSourcesHarness({ limits: { storedFileBytes: 64 } }); });
afterEach(() => fs.rm(h.root, { recursive: true, force: true }));

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

describe("which datasets are the same", () => {
  it("is decided by the contents of the files, not by the title", async () => {
    // The host's lookup by source identity.
    const find: typeof h.env.deps.findPaper = (query) => h.records.find((record) => deriveSourceIdentity(record) === deriveSourceIdentity(query))?.id;
    const env = { ...h.env, deps: { ...h.env.deps, findPaper: find } };
    const [a, b, c] = [await h.write("raw/a.txt", "one"), await h.write("raw/b.txt", "two"), await h.write("other/renamed.txt", "one")];
    const first = await h.add(addDataset(env, { files: [a, b], title: "Measurements" }));
    await h.add(addDataset(env, { files: [a], title: "Measurements" }));
    expect(await addDataset(env, { files: [b, c], title: "Another name" })).toEqual({ status: "duplicate", existingId: first.id });
  });
});

describe("a picked folder", () => {
  it("is refused when it holds the library or lies inside it, also through a link", async () => {
    await h.write("library/papers/x/data/a.txt", "one");
    const link = path.join(h.root, "link");
    await fs.symlink(h.env.libraryRoot, link);
    for (const folder of [path.dirname(h.env.libraryRoot), h.env.libraryRoot, h.env.ctx.papersRoot, link]) {
      const outcome = await addDataset(h.env, { folder, title: "All of it" });
      expect(outcome).toMatchObject({ status: "failed", code: "invalid", error: expect.stringContaining("your LabShelf library") });
    }
  });
});

describe("addDataset", () => {
  it("records each file of a folder with its hash and columns, and copies only the small ones", async () => {
    const small = "\uFEFF\"last, first\",\"a \"\"b\"\"\",n\r\n\"x\",y,1\r\n";
    const big = `id\tname, full\n${"1\tz\n".repeat(50)}`;
    await h.write("raw/sub/small.csv", small);
    const bigFile = await h.write("raw/big.tsv", big);
    await h.write("raw/.hidden", "no");

    const outcome = await addDataset(h.env, { folder: path.join(h.root, "raw"), title: "Field measurements" });
    if (outcome.status !== "added") { throw new Error("not added"); }
    const { record, notices } = outcome;

    expect((await h.readMeta(record))["sourceIdentity"]).toEqual({ files: [
      { path: "data/big.tsv", bytes: Buffer.byteLength(big), sha256: sha(big), columns: ["id", "name, full"], stored: false },
      { path: "data/sub/small.csv", bytes: Buffer.byteLength(small), sha256: sha(small), columns: ["last, first", "a \"b\"", "n"], stored: true },
    ] });
    expect(await listAll(path.join(record.path, "data"))).toEqual(["sub", "sub/small.csv"]);
    expect(notices.join(" ")).toContain(".hidden");
    for (const file of ["metadata.yaml", "bib.bib"]) { expect(await fs.readFile(path.join(record.path, file), "utf8")).not.toContain(path.join(h.root, "raw")); }
    expect(await fs.readFile(path.join(h.root, "state", "labshelf", "libraries", (await fs.readdir(path.join(h.root, "state", "labshelf", "libraries")))[0]!, "dataset-files.json"), "utf8")).toContain(bigFile);
    expect((await listAll(createLibraryLayout(h.env.libraryRoot, path.join).tmpDir())).filter((name) => name.startsWith("dataset-"))).toEqual([]);
  });

  it("never stores a file under a name the library reads", async () => {
    await h.write("raw/metadata.yaml", "title: Not an item\n");
    await h.write("raw/inner/Metadata.YAML", "title: Not an item\n");
    await h.write("raw/inner/paper.pdf", "%PDF-");
    await h.write("raw/notes.qmd", "mine");
    const record = await h.add(addDataset(h.env, { folder: path.join(h.root, "raw"), title: "Awkward names" }));

    expect((record.source as DatasetSource).files.map((file) => file.path)).toEqual(["data/inner/Metadata 2.YAML", "data/inner/paper 2.pdf", "data/metadata 2.yaml", "data/notes 2.qmd"]);
    expect(await countPaperFolders(h.env.ctx.papersRoot)).toBe(1);
    expect(await scanConflictCopies(h.env.libraryRoot, h.env.ctx.logger)).toEqual([]);
    expect(parseConflictName("metadata 2.yaml")).toBeNull();
    expect(parsePaperMetadata(await fs.readFile(path.join(record.path, "metadata.yaml"), "utf8"))).toMatchObject({ title: "Awkward names", kind: "dataset" });
  });

  it("keeps two picked files of the same name apart", async () => {
    const files = [await h.write("a/x.csv", "a,b\n1,2\n"), await h.write("b/X.csv", "1,2\n3,4\n")];
    const record = await h.add(addDataset(h.env, { files, title: "Two files" }));

    expect((record.source as DatasetSource).files).toMatchObject([{ path: "data/x.csv", columns: ["a", "b"] }, { path: "data/X 2.csv" }]);
    expect((record.source as DatasetSource).files[1]).not.toHaveProperty("columns");
  });

  it("leaves nothing behind when a file is missing or the add is aborted", async () => {
    const file = await h.write("a.txt", "1");
    expect(await addDataset(h.env, { files: [file, path.join(h.root, "gone.txt")], title: "Broken" })).toMatchObject({ status: "failed" });
    expect(await addDataset(h.env, { files: [file], title: "Stopped", signal: AbortSignal.abort() })).toMatchObject({ status: "failed", code: "cancelled" });
    expect(await fs.readdir(h.env.ctx.papersRoot)).toEqual([]);
  });
});

describe("verifyDataset", () => {
  it("tells ok, changed and missing files apart, in the library and outside it", async () => {
    const big = await h.write("big.bin", "b".repeat(100));
    const other = await h.write("other.bin", "c".repeat(100));
    const files = [await h.write("ok.txt", "ok"), await h.write("edited.txt", "old"), await h.write("gone.txt", "gone"), big, other];
    const record = await h.add(addDataset(h.env, { files, title: "To verify" }));
    await fs.writeFile(path.join(record.path, "data", "edited.txt"), "new");
    await fs.rm(path.join(record.path, "data", "gone.txt"));
    await fs.rm(other);

    expect((await verifyDataset(h.env, record)).map((check) => [check.path, check.status])).toEqual([
      ["data/ok.txt", "ok"], ["data/edited.txt", "changed"], ["data/gone.txt", "missing"], ["data/big.bin", "ok"], ["data/other.bin", "missing"],
    ]);

    await fs.rm(path.join(h.root, "state"), { recursive: true });
    expect((await verifyDataset(h.env, record))[3]).toEqual({ path: "data/big.bin", status: "missing" });
  });
});
