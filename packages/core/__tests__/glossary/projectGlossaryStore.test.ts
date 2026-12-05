/** Verifies the project glossary store (.labshelf/glossary.json under the project root): reading, serial updates and read-only files. */
import * as path from "node:path";

import { createProjectGlossaryStore } from "../../src/glossary/projectGlossaryStore";
import type { GlossaryFileDeps } from "../../src/glossary/paperGlossaryStore";
import type { Glossary, GlossaryTerm } from "../../src/glossary/entry";

const ROOT = path.join("/work", "thesis");
const FILE = path.join(ROOT, ".labshelf", "glossary.json");

function fake(initial: Record<string, string> = {}, delayRead = false): { deps: GlossaryFileDeps; files: Map<string, string>; writes: string[] } {
  const files = new Map(Object.entries(initial));
  const writes: string[] = [];
  return {
    files,
    writes,
    deps: {
      async readText(file) {
        const text = files.get(file);
        if (delayRead) { await new Promise((resolve) => setTimeout(resolve, 5)); }
        return text;
      },
      async writeText(file, text) { writes.push(file); files.set(file, text); },
    },
  };
}

function term(id: string): GlossaryTerm {
  return { id, term: id, definition: `${id} defined`, extra: {} };
}

function withTerm(added: GlossaryTerm): (glossary: Glossary) => Glossary {
  return (glossary) => ({ ...glossary, terms: [...glossary.terms, added] });
}

describe("createProjectGlossaryStore", () => {
  it("1.2d reads a missing file under the project root as an empty writable glossary", async () => {
    const { deps } = fake();
    const result = await createProjectGlossaryStore(deps).read(ROOT);
    expect(result.glossary.terms).toEqual([]);
    expect(result.readOnlyReason).toBeUndefined();
  });

  it("1.2d reads the terms of <root>/.labshelf/glossary.json", async () => {
    const text = JSON.stringify({ version: 1, terms: [{ id: "p1", term: "gradient", definition: "slope" }] });
    const { deps } = fake({ [FILE]: text });
    const result = await createProjectGlossaryStore(deps).read(ROOT);
    expect(result.glossary.terms.map((entry) => [entry.id, entry.term, entry.definition])).toEqual([["p1", "gradient", "slope"]]);
  });

  it("1.2d update writes version 1 and the terms to <root>/.labshelf/glossary.json", async () => {
    const { deps, files, writes } = fake();
    const result = await createProjectGlossaryStore(deps).update(ROOT, withTerm(term("p1")));
    expect(result.terms.map((entry) => entry.id)).toEqual(["p1"]);
    expect(writes).toEqual([FILE]);
    const written = JSON.parse(files.get(FILE) ?? "");
    expect(written.version).toBe(1);
    expect(written.terms).toEqual([expect.objectContaining({ id: "p1", term: "p1" })]);
  });

  it("1.2d another project root keeps its own file", async () => {
    const { deps, writes } = fake();
    const store = createProjectGlossaryStore(deps);
    const other = path.join("/work", "paper2");
    await store.update(other, withTerm(term("q1")));
    expect(writes).toEqual([path.join(other, ".labshelf", "glossary.json")]);
    expect((await store.read(ROOT)).glossary.terms).toEqual([]);
  });

  it.each([
    ["is not valid JSON", "{ not json"],
    ["is not an object", "\"text\""],
    ["has a newer version", JSON.stringify({ version: 2, terms: [] })],
  ])("1.2b a project file that %s reads read-only and update rejects without writing", async (_name, text) => {
    const { deps, files, writes } = fake({ [FILE]: text });
    const store = createProjectGlossaryStore(deps);
    const result = await store.read(ROOT);
    expect(result.glossary.terms).toEqual([]);
    expect(typeof result.readOnlyReason).toBe("string");
    await expect(store.update(ROOT, withTerm(term("p1")))).rejects.toThrow();
    expect(writes).toEqual([]);
    expect(files.get(FILE)).toBe(text);
  });

  it("1.2c two concurrent updates on one root both apply, in order", async () => {
    const { deps, files } = fake({}, true);
    const store = createProjectGlossaryStore(deps);
    await Promise.all([store.update(ROOT, withTerm(term("first"))), store.update(ROOT, withTerm(term("second")))]);
    expect((JSON.parse(files.get(FILE) ?? "").terms as Array<{ id: string }>).map((entry) => entry.id)).toEqual(["first", "second"]);
  });

  it("1.2c an update that changes nothing writes nothing", async () => {
    const { deps, writes } = fake();
    const store = createProjectGlossaryStore(deps);
    await store.update(ROOT, withTerm(term("p1")));
    await store.update(ROOT, (glossary) => glossary);
    expect(writes).toEqual([FILE]);
  });
});
