/** Verifies the paper glossary store (glossary.json in the paper folder): reading, serial updates, read-only files, and how the file is shared and resolved. */
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { createPaperGlossaryStore } from "../../src/glossary/paperGlossaryStore";
import type { GlossaryFileDeps } from "../../src/glossary/paperGlossaryStore";
import type { Glossary, GlossaryTerm } from "../../src/glossary/entry";
import { deriveSharedPaths, isSafeSharePath, SHARED_TOOL_FILES } from "../../src/collab/sharedFiles";
import { deriveConflictResolutions } from "../../src/library/conflicts/conflictCopy";
import { scanConflictCopies } from "../../src/library/conflicts/node/index";
import { GLOSSARY_FILE, PAPER_GLOSSARY_FILE } from "../../src/library/layout";
import { fakeLogger } from "../support/fakeLogger";
import { cleanupTempDirs, makeTempDir } from "../support/tempDirs";

afterEach(cleanupTempDirs);

const PAPER_PATH = path.join("/library", "papers", "ml", "smith2020x", "glossary.json");

interface Fake {
  deps: GlossaryFileDeps & { pathOf(paperId: string): Promise<string | undefined> };
  files: Map<string, string>;
  writes: Array<{ path: string; text: string }>;
}

/** An in-memory file store; `delayRead` makes every read finish after a macrotask so overlapping updates would interleave. */
function fake(initial: Record<string, string> = {}, options: { delayRead?: boolean; folders?: Record<string, string | undefined> } = {}): Fake {
  const files = new Map(Object.entries(initial));
  const writes: Fake["writes"] = [];
  const folders = options.folders ?? { smith2020x: PAPER_PATH };
  return {
    files,
    writes,
    deps: {
      async readText(file) {
        const text = files.get(file);
        if (options.delayRead) { await new Promise((resolve) => setTimeout(resolve, 5)); }
        return text;
      },
      async writeText(file, text) {
        writes.push({ path: file, text });
        files.set(file, text);
      },
      async pathOf(paperId) { return folders[paperId]; },
    },
  };
}

function term(id: string, name = id): GlossaryTerm {
  return { id, term: name, definition: `${name} defined`, extra: {} };
}

function withTerm(added: GlossaryTerm): (glossary: Glossary) => Glossary {
  return (glossary) => ({ ...glossary, terms: [...glossary.terms, added] });
}

function termIds(text: string | undefined): string[] {
  return (JSON.parse(text ?? "{}").terms as Array<{ id: string }>).map((entry) => entry.id);
}

describe("createPaperGlossaryStore", () => {
  it("1.2a reads a missing file as an empty glossary that can be written", async () => {
    const { deps } = fake();
    const result = await createPaperGlossaryStore(deps).read("smith2020x");
    expect(result.glossary.terms).toEqual([]);
    expect(result.readOnlyReason).toBeUndefined();
  });

  it("1.2a update writes version 1 and the terms at the path pathOf gives", async () => {
    const { deps, files, writes } = fake();
    const store = createPaperGlossaryStore(deps);
    const result = await store.update("smith2020x", withTerm(term("t1", "learning rate")));
    expect(result.terms.map((entry) => entry.id)).toEqual(["t1"]);
    expect(writes.map((write) => write.path)).toEqual([PAPER_PATH]);
    const written = JSON.parse(files.get(PAPER_PATH) ?? "");
    expect(written.version).toBe(1);
    expect(written.terms).toEqual([expect.objectContaining({ id: "t1", term: "learning rate", definition: "learning rate defined" })]);
  });

  it("1.2a read returns what update wrote", async () => {
    const { deps } = fake();
    const store = createPaperGlossaryStore(deps);
    await store.update("smith2020x", withTerm(term("t1")));
    const result = await store.read("smith2020x");
    expect(result.glossary.terms.map((entry) => entry.id)).toEqual(["t1"]);
    expect(result.readOnlyReason).toBeUndefined();
  });

  it("1.2a a paper without a folder reads as an empty glossary", async () => {
    const { deps } = fake({}, { folders: { smith2020x: undefined } });
    const result = await createPaperGlossaryStore(deps).read("smith2020x");
    expect(result.glossary.terms).toEqual([]);
  });

  it("1.2a a paper without a folder rejects update and writes nothing", async () => {
    const { deps, writes } = fake({}, { folders: {} });
    await expect(createPaperGlossaryStore(deps).update("ghost", withTerm(term("t1")))).rejects.toThrow();
    expect(writes).toEqual([]);
  });

  it.each([
    ["is not valid JSON", "{ not json"],
    ["is not an object", "[1, 2]"],
    ["has a newer version", JSON.stringify({ version: 2, terms: [] })],
  ])("1.2b a file that %s reads empty and read-only with a reason", async (_name, text) => {
    const { deps } = fake({ [PAPER_PATH]: text });
    const result = await createPaperGlossaryStore(deps).read("smith2020x");
    expect(result.glossary.terms).toEqual([]);
    expect(typeof result.readOnlyReason).toBe("string");
    expect(result.readOnlyReason).not.toBe("");
  });

  it.each([
    ["is not valid JSON", "{ not json"],
    ["is not an object", "[1, 2]"],
    ["has a newer version", JSON.stringify({ version: 2, terms: [{ id: "x", term: "x", definition: "" }] })],
  ])("1.2b update rejects and leaves the file alone when it %s", async (_name, text) => {
    const { deps, files, writes } = fake({ [PAPER_PATH]: text });
    await expect(createPaperGlossaryStore(deps).update("smith2020x", withTerm(term("t1")))).rejects.toThrow();
    expect(writes).toEqual([]);
    expect(files.get(PAPER_PATH)).toBe(text);
  });

  it("1.2c two concurrent updates on one key both apply, in call order", async () => {
    const { deps, files } = fake({}, { delayRead: true });
    const store = createPaperGlossaryStore(deps);
    await Promise.all([
      store.update("smith2020x", withTerm(term("first"))),
      store.update("smith2020x", withTerm(term("second"))),
    ]);
    expect(termIds(files.get(PAPER_PATH))).toEqual(["first", "second"]);
  });

  it("1.2c the change of a queued update sees the file the earlier update wrote", async () => {
    const { deps } = fake({}, { delayRead: true });
    const store = createPaperGlossaryStore(deps);
    const seen: number[] = [];
    await Promise.all([
      store.update("smith2020x", withTerm(term("a"))),
      store.update("smith2020x", (glossary) => { seen.push(glossary.terms.length); return withTerm(term("b"))(glossary); }),
      store.update("smith2020x", (glossary) => { seen.push(glossary.terms.length); return withTerm(term("c"))(glossary); }),
    ]);
    expect(seen).toEqual([1, 2]);
  });

  it("1.2c an update that changes nothing writes nothing", async () => {
    const { deps, writes } = fake();
    const store = createPaperGlossaryStore(deps);
    await store.update("smith2020x", withTerm(term("t1")));
    expect(writes).toHaveLength(1);
    const result = await store.update("smith2020x", (glossary) => glossary);
    expect(result.terms.map((entry) => entry.id)).toEqual(["t1"]);
    expect(writes).toHaveLength(1);
  });
});

describe("paper glossary file in the library", () => {
  it("1.2a names the paper file glossary.json, like the Space file", () => {
    expect(PAPER_GLOSSARY_FILE).toBe("glossary.json");
    expect(GLOSSARY_FILE).toBe("glossary.json");
  });

  it("1.2e SHARED_TOOL_FILES contains .labshelf/glossary.json and the earlier shared files", () => {
    expect(SHARED_TOOL_FILES).toContain(".labshelf/glossary.json");
    for (const kept of [".labshelf/checklist.json", ".labshelf/citations.json", ".labshelf/outputs.json", ".labshelf/chat.qmd"]) {
      expect(SHARED_TOOL_FILES).toContain(kept);
    }
  });

  it("1.2e a share holds .labshelf/glossary.json and treats its path as safe", () => {
    expect(deriveSharedPaths(["main.qmd", ".labshelf/glossary.json", ".labshelf/other.json"])).toEqual(["main.qmd", ".labshelf/glossary.json"]);
    expect(isSafeSharePath(".labshelf/glossary.json")).toBe(true);
  });

  it("1.2e a conflict copy of a paper folder's glossary.json is offered keep mine and keep the other only", async () => {
    const root = await makeTempDir();
    const paper = path.join(root, "papers", "ml", "smith2020x");
    await fs.mkdir(paper, { recursive: true });
    await fs.writeFile(path.join(paper, "metadata.yaml"), "title: x\n");
    await fs.writeFile(path.join(paper, "glossary.json"), "{}");
    await fs.writeFile(path.join(paper, "glossary.sync-conflict-20240301-123456-ABCDEFG.json"), "{}");

    const copies = await scanConflictCopies(root, fakeLogger());
    expect(copies).toEqual([{
      owner: { kind: "paper", id: "smith2020x" },
      original: path.join(paper, "glossary.json"),
      copy: path.join(paper, "glossary.sync-conflict-20240301-123456-ABCDEFG.json"),
      tool: "syncthing",
    }]);
    expect(deriveConflictResolutions(copies[0]!)).toEqual(["keepMine", "keepOther"]);
  });

  it("1.2e other paper files keep the keep both choice", () => {
    const copy = { owner: { kind: "paper" as const, id: "smith2020x" }, original: path.join("/p", "figure.png"), copy: path.join("/p", "figure.conflict1.png"), tool: "rclone" as const };
    expect(deriveConflictResolutions(copy)).toEqual(["keepMine", "keepOther", "keepBoth"]);
  });
});
