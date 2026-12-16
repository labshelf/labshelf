// `labshelf add-source`: what each kind takes, what is printed and the exit codes. Nothing here reaches the network.
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { parseArgs } from "../../src/cli/args";
import { runAddSource, type AddSourceDeps } from "../../src/cli/addSourceCommand";
import { UsageError } from "../../src/cli/usage";
import { openLibrary, type AppContext } from "../../src/compositionRoot";
import { cleanupTempDirs, createTempLibrary, makeTempDir } from "../fixtures/library";

let ctx: AppContext;
let files: string;

beforeEach(async () => {
  const library = await createTempLibrary();
  await fs.mkdir(path.join(library.root, "papers", "Data"), { recursive: true });
  ctx = await openLibrary(library.root, { config: {}, thumbnailWorkerUrl: new URL("file:///unused.mjs") });
  files = await makeTempDir("labshelf-add-source-");
});
afterEach(async () => { await ctx.dispose(); await cleanupTempDirs(); });

async function run(argv: string[], deps: Partial<AddSourceDeps> = {}): Promise<{ code: number; out: string; err: string }> {
  const lines = { out: [] as string[], err: [] as string[] };
  const refuse = async (): Promise<never> => { throw new Error("the network was reached"); };
  const code = await runAddSource(ctx, parseArgs(["add-source", ...argv]), {
    out: (text) => void lines.out.push(text), err: (text) => void lines.err.push(text), columns: 80,
  }, { addRepo: refuse, addWeb: refuse, ...deps });
  return { code, out: lines.out.join("\n"), err: lines.err.join("\n") };
}

describe("labshelf add-source", () => {
  it("adds a dataset into a folder with its title and description, and knows it the second time", async () => {
    await fs.writeFile(path.join(files, "runs.csv"), "seed,score\n1,2\n");
    const argv = ["dataset", path.join(files, "runs.csv"), "--title", "Benchmark runs of the spin solver", "--description", "Ten seeds", "--folder", "Data"];
    const first = await run(argv);
    expect(first).toMatchObject({ code: 0, err: "" });
    expect(first.out).toMatch(/^added {2}\S+ {2}Benchmark runs of the spin solver$/);
    const [entry] = [...ctx.store.snapshot.papers.values()];
    expect(entry).toMatchObject({ collection: "Data", record: { kind: "dataset", description: "Ten seeds", descriptionBy: "user" } });
    expect(await run(argv)).toMatchObject({ code: 0, out: `exists ${entry!.record.id}` });
  });

  it("adds a folder as a dataset, a transcript, a talk and a book", async () => {
    await fs.writeFile(path.join(files, "a.csv"), "x\n");
    await fs.writeFile(path.join(files, "chat.md"), "User: hi\n");
    expect((await run(["dataset", files, "--title", "Folder"])).code).toBe(0);
    expect((await run(["transcript", path.join(files, "chat.md")])).code).toBe(0);
    expect((await run(["talk", "https://example.test/talk", "--title", "A talk"])).code).toBe(0);
    expect((await run(["book", "--title", "A book"])).code).toBe(0);
    expect([...ctx.store.snapshot.papers.values()].map((entry) => entry.record.kind).sort()).toEqual(["book", "dataset", "talk", "transcript"]);
  });

  it("passes the address, the ref and the title on, and explains a failure with exit code 1", async () => {
    const addRepo = jest.fn<ReturnType<AddSourceDeps["addRepo"]>, Parameters<AddSourceDeps["addRepo"]>>(async () => ({ status: "failed", code: "ref-not-found", error: "raw" }));
    expect(await run(["repo", "https://example.test/a/b", "--ref", "v1"], { addRepo })).toEqual({ code: 1, out: "", err: "failed: The repository has no branch, tag or commit with that name." });
    expect(addRepo.mock.calls[0]![1]).toMatchObject({ origin: "https://example.test/a/b", ref: "v1" });
    const addWeb = jest.fn<ReturnType<AddSourceDeps["addWeb"]>, Parameters<AddSourceDeps["addWeb"]>>(async () => ({ status: "failed", code: "cancelled", error: "Cancelled" }));
    expect((await run(["web", "https://example.test", "--title", "T"], { addWeb })).code).toBe(130);
    expect(addWeb.mock.calls[0]![1]).toMatchObject({ url: "https://example.test", title: "T" });
  });

  it("refuses a wrong call before anything is written", async () => {
    const wrong = [
      [], ["video", "x"], ["toString", "x"], ["repo"], ["repo", "https://a.test/x", "--title", "T"], ["web", "a", "b"], ["web", "https://a.test", "--ref", "main"], ["dataset", "--title", "T"],
      ["dataset", path.join(files, "absent.csv"), "--title", "T"], ["dataset", files], ["dataset", files, files, "--title", "T"], ["talk"], ["book"], ["talk", "--title"], ["talk", "--title", "T", "--folder", "Nowhere"],
    ];
    for (const argv of wrong) { await expect(run(argv)).rejects.toBeInstanceOf(UsageError); }
    expect(ctx.store.snapshot.papers.size).toBe(0);
  });
});
