/** Finding an anchored text again in another version of its source: exact, moved, changed or lost, and how certain. */
// CONTRACT: documents/contracts/qmd-items.md#anchors
import { createTextAnchor, findRenames, resolveTextAnchor, type AnchorResolution, type LineRange } from "@labshelf/core";

const join = (...lines: string[]): string => lines.join("\n");

async function resolve(before: string, lines: LineRange, after: Record<string, string>, options: { path?: string; renamed?: string } = {}): Promise<AnchorResolution> {
  const path = options.path ?? "A.lean";
  const anchor = await createTextAnchor(before, path, lines);
  return resolveTextAnchor(anchor!, {
    files: async (name) => after[name], ...(options.renamed && { renamedPaths: new Map([[path, options.renamed]]) }),
  });
}

const FILE = join("def a := 1", "", "theorem t (n : Nat) : n + 0 = n := by", "  induction n", "  simp", "", "def b := 2");
const T = { start: 3, end: 5 };

describe("the same text", () => {
  it("is exact on its own lines, whatever the line endings and the rest of the file", async () => {
    const exact = { state: "exact", path: "A.lean", lines: T, confidence: 1, method: "lines" };
    expect(await resolve(FILE, T, { "A.lean": FILE })).toEqual(exact);
    expect(await resolve(FILE, T, { "A.lean": `${FILE.replace(/\n/g, "\r\n")}\r\nmore` })).toEqual(exact);
    expect(await resolve("one", { start: 1, end: 1 }, { "A.lean": "one\n" })).toMatchObject({ state: "exact" });
  });

  it("is moved for certain when it is in one other place, in the file or the renamed one", async () => {
    expect(await resolve(FILE, T, { "A.lean": `import X\n\n${FILE}` })).toEqual({ state: "moved", path: "A.lean", lines: { start: 5, end: 7 }, confidence: 1, method: "unique", searched: "own-files" });
    expect(await resolve(FILE, T, { "B.lean": FILE }, { renamed: "B.lean" })).toEqual({ state: "moved", path: "B.lean", lines: T, confidence: 1, method: "same-file", searched: "own-files" });
    expect(await resolve(join("a", "é 𝔸"), { start: 2, end: 2 }, { "A.lean": "é 𝔸" })).toMatchObject({ state: "moved", lines: { start: 1, end: 1 } });
  });

  const BLOCK = ["x = load()", "y = fit(x)"];
  const TWICE = join("# first", ...BLOCK, "save(first)", "# second", ...BLOCK, "save(second)");

  it("is told apart from its copies by the text around it, below certainty", async () => {
    const found = await resolve(TWICE, { start: 6, end: 7 }, { "a.txt": `new\n${TWICE}` }, { path: "a.txt" });
    expect(found).toMatchObject({ state: "moved", lines: { start: 7, end: 8 }, method: "context" });
    expect(found.confidence).toBeLessThan(1);
  });

  it("is ambiguous when its copies cannot be told apart", async () => {
    expect(await resolve(join("top", ...BLOCK, "bottom"), { start: 2, end: 3 }, { "a.txt": join(...BLOCK, "--", ...BLOCK) }, { path: "a.txt" })).toEqual({
      state: "moved", confidence: 0, method: "ambiguous", candidates: [{ path: "a.txt", lines: { start: 1, end: 2 } }, { path: "a.txt", lines: { start: 4, end: 5 } }], searched: "own-files",
    });
  });

  it("keeps its lines in an unchanged file that repeats it, renamed or not", async () => {
    const many = "x = load()\n".repeat(200);
    const anchor = (await createTextAnchor(many, "a.txt", { start: 100, end: 100 }))!;
    const files = (path: string) => async (name: string) => (name === path ? many : undefined);
    const lines = { start: 100, end: 100 };
    expect(await resolveTextAnchor(anchor, { files: files("a.txt"), oldFiles: files("a.txt") })).toMatchObject({ state: "exact", lines });
    expect(await resolveTextAnchor(anchor, { files: files("b.txt"), oldFiles: files("a.txt"), renamedPaths: new Map([["a.txt", "b.txt"]]) }))
      .toMatchObject({ state: "moved", path: "b.txt", lines, confidence: 1, method: "same-file" });
    expect(await resolveTextAnchor(anchor, { files: files("a.txt") })).toMatchObject({ method: "ambiguous" });
  });

  it("finds overlapping repeats", async () => {
    const found = await resolve(join("q", "a", "a", "b"), { start: 2, end: 4 }, { "a.txt": join("a", "a", "a", "b") }, { path: "a.txt" });
    expect(found).toMatchObject({ state: "exact" });
    expect(await resolve(join("a", "a", "b"), { start: 1, end: 3 }, { "a.txt": join("a", "a", "a", "b") }, { path: "a.txt" })).toMatchObject({ state: "moved", lines: { start: 2, end: 4 }, method: "unique" });
  });

  it("is checked past the end of a cut quote", async () => {
    const long = Array.from({ length: 600 }, (_, i) => `line number ${i}`);
    const range = { start: 1, end: 600 };
    expect(await resolve(join(...long), range, { "a.txt": join("new", ...long) }, { path: "a.txt" })).toMatchObject({ state: "moved", lines: { start: 2, end: 601 }, confidence: 1 });
    const edited = join("new", ...long.slice(0, 599), "other");
    expect((await resolve(join(...long), range, { "a.txt": edited }, { path: "a.txt" })).state).toBe("changed");
  });
});

describe("the same text on the same lines", () => {
  const CLOSE = join("if (a) {", "  x();", "}", "b();");
  const at = (line: number) => ({ start: line, end: line });

  it("is not exact when its surroundings moved away", async () => {
    const above = (block: string) => resolve(CLOSE, at(3), { "a.c": join(block, CLOSE) }, { path: "a.c" });
    expect(await above(join("if (z) {", "  other();", "}"))).toMatchObject({ state: "moved", method: "context", lines: at(6) });
    // The same block above or below: the old text allows both.
    expect(await above(join("if (a) {", "  x();", "}"))).toMatchObject({ method: "ambiguous", confidence: 0 });
  });

  it("is exact among copies while its surroundings stand, or as the only such text of the file", async () => {
    expect(await resolve(CLOSE, at(3), { "a.c": join(CLOSE, "while (c) {", "  y();", "}") }, { path: "a.c" })).toMatchObject({ state: "exact", lines: at(3) });
    expect(await resolve(CLOSE, at(3), { "a.c": join("if (other) {", "  z();", "}", "c();") }, { path: "a.c" })).toMatchObject({ state: "exact", lines: at(3) });
  });

  it("is ambiguous when a copy of the theorem stands directly above the original", async () => {
    const theorem = FILE.split("\n").slice(2, 5);
    const long = (name: string) => Array.from({ length: 12 }, (_, i) => `def ${name}${i} := ${i} + ${i}`);
    const before = join(...long("p"), "", ...theorem, "", ...long("s"));
    const after = join(...long("p"), "", ...theorem, "", ...theorem, "", ...long("s"));
    expect(await resolve(before, { start: 14, end: 16 }, { "A.lean": after })).toMatchObject({
      method: "ambiguous", candidates: [{ lines: { start: 14, end: 16 } }, { lines: { start: 18, end: 20 } }],
    });
  });

  it("ignores a rename of a path that is still there", async () => {
    expect(await resolve(FILE, T, { "A.lean": "stub", "B.lean": FILE }, { renamed: "B.lean" })).toMatchObject({ state: "lost" });
  });
});

describe("the only place left", () => {
  const f = join("function f(x) {", "  if (!x) {", "    return null;", "  }", "  return x;", "}");
  const g = join("function g(y, z) {", "  log(y);", "  return z ? y :", "    return null;", "}");

  it("is not certain for a common line whose surroundings differ", async () => {
    const found = await resolve(join(f, g), { start: 3, end: 3 }, { "a.js": g }, { path: "a.js" });
    expect(found).toMatchObject({ state: "moved", method: "unique", lines: { start: 4, end: 4 } });
    expect(found.confidence).toBeLessThan(1);
  });

  it("is not certain, nor exact on the old lines, when the old file held the text twice", async () => {
    const block = ["  if (!value) {", "    return defaultValue;", "  }"];
    const old = join("one(", ...block, "two(", ...block, "three(");
    const anchor = (await createTextAnchor(old, "a.js", { start: 2, end: 4 }))!;
    const found = await resolveTextAnchor(anchor, { files: async () => join("two(", ...block, "three("), oldFiles: async () => old });
    expect(found).toMatchObject({ state: "moved", lines: { start: 2, end: 4 } });
    expect(found.confidence).toBeLessThan(1);
  });

  it("is certain for a short text with all of its surroundings, or for a whole declaration", async () => {
    expect(await resolve(f, { start: 5, end: 5 }, { "a.js": join("new", f) }, { path: "a.js" })).toMatchObject({ confidence: 1, method: "unique" });
    expect(await resolve(join("import X", FILE), { start: 8, end: 8 }, { "A.lean": join("def b := 2", "", "other") })).toMatchObject({ confidence: 1, method: "unique" });
  });

  it("is not certain in another file that held the text before", async () => {
    const old: Record<string, string> = { "A.lean": FILE, "B.lean": `import Y\n${FILE}` };
    const anchor = (await createTextAnchor(FILE, "A.lean", T))!;
    const find = (before: Record<string, string>) => resolveTextAnchor(anchor, { files: async (name) => (name === "B.lean" ? old["B.lean"] : undefined), oldFiles: async (name) => before[name], paths: ["B.lean"] });
    expect(await find({ "A.lean": FILE })).toMatchObject({ confidence: 1 });
    expect((await find(old)).confidence).toBeLessThan(1);
  });
});

describe("other text", () => {
  it("is changed at its symbol, wherever that is now", async () => {
    const edited = join("import X", "", "def zero := 0", FILE.replace("  induction n\n  simp", "  cases n\n  · rfl\n  · simp"));
    const found = await resolve(FILE, T, { "A.lean": edited });
    expect(found).toMatchObject({ state: "changed", path: "A.lean", lines: { start: 6, end: 9 }, method: "symbol" });
    expect(found.confidence).toBeLessThan(1);
  });

  it("is changed inside its symbol when only part of it was anchored", async () => {
    const found = await resolve(FILE, { start: 5, end: 5 }, { "A.lean": FILE.replace("  simp", "  simp only [foo]") });
    expect(found).toMatchObject({ state: "changed", lines: { start: 5, end: 5 }, method: "symbol" });
  });

  it("is changed between its neighbours when its symbol was renamed", async () => {
    expect(await resolve(FILE, T, { "A.lean": FILE.replace("theorem t", "theorem renamed") })).toMatchObject({ state: "changed", lines: T, method: "similar" });
  });

  it("is lost when its symbol was deleted, even beside a similar one", async () => {
    expect(await resolve(FILE, T, { "A.lean": join("def a := 1", "", "def b := 2") })).toEqual({ state: "lost", method: "no-match", searched: "own-files" });
    const sibling = join("theorem u (n : Nat) : 0 + n = n := by", "  induction n", "  omega");
    expect(await resolve(`${FILE}\n\n${sibling}`, T, { "A.lean": join("def a := 1", "", "def b := 2", "", sibling) })).toEqual({ state: "lost", method: "no-match", searched: "own-files" });
  });

  it("is lost in an empty or a missing file, and says which", async () => {
    expect(await resolve(FILE, T, { "A.lean": "" })).toEqual({ state: "lost", method: "no-match", searched: "own-files" });
    expect(await resolve(FILE, T, {})).toEqual({ state: "lost", method: "no-file", searched: "own-files" });
    expect(await resolve("one", { start: 1, end: 1 }, { "A.lean": "entirely different" })).toMatchObject({ state: "lost" });
  });

  it("does not choose between two declarations of the name that fit equally", async () => {
    const found = await resolve("f <- function(x) x + 1", { start: 1, end: 1 }, { "a.r": join("f <- function(x) x + 2", "k()", "f <- function(x) x + 3") }, { path: "a.r" });
    expect(found.state === "changed" && found.method === "symbol").toBe(false);
  });
});

it("fails instead of answering when a file cannot be read or the quote is not the anchor's", async () => {
  const anchor = (await createTextAnchor(FILE, "A.lean", T))!;
  await expect(resolveTextAnchor(anchor, { files: () => Promise.reject(new Error("offline")) })).rejects.toThrow("offline");
  await expect(resolveTextAnchor({ ...anchor, quote: { ...anchor.quote, exact: "other" } }, { files: async () => FILE })).rejects.toThrow("quote");
});

describe("on 2 MB", () => {
  it.each([
    ["repeated one-line text", "}\n".repeat(1_000_000), "a\n}\nb", { start: 2, end: 2 }],
    ["a long run of equal lines", "0\n".repeat(1_000_000), `1\n${"0\n".repeat(1500)}2`, { start: 2, end: 1502 }],
    ["a cut quote that repeats", "0000\n".repeat(400_000), `1\n${"0000\n".repeat(5000)}2`, { start: 2, end: 5002 }],
    ["edited code", "theorem a : P := by\n  simp\n\n".repeat(70_000), "theorem a : P := by\n  omega\n  simp", { start: 1, end: 3 }],
  ])("stays quick for %s", async (_name, after, before, lines) => {
    const started = performance.now();
    await resolve(before, lines, { "A.lean": after });
    expect(performance.now() - started).toBeLessThan(6000);
  });
});

describe("the other files of the version", () => {
  const THEOREM = ["theorem t (n : Nat) : n + 0 = n := by", "  induction n", "  simp"];
  const WITHOUT = join("def a := 1", "", "def b := 2");

  async function search(before: string, lines: LineRange, after: ReadonlyMap<string, string>, path = "A.lean", paths = [...after.keys()]) {
    const anchor = (await createTextAnchor(before, path, lines))!;
    const read: string[] = [];
    const found = await resolveTextAnchor(anchor, { files: async (name) => { read.push(name); return after.get(name); }, paths });
    return { found, read };
  }

  it("hold a theorem that moved unchanged, for certain once all are read", async () => {
    const { found, read } = await search(FILE, T, new Map([["notes.md", "text"], ["A.lean", WITHOUT], ["B.lean", join("import A", ...THEOREM)]]));
    expect(found).toEqual({ state: "moved", path: "B.lean", lines: { start: 2, end: 4 }, confidence: 1, method: "unique", searched: "all-files" });
    expect(read).toEqual(["A.lean", "B.lean", "notes.md"]);
    expect((await search(FILE, T, new Map([["B.lean", join(...THEOREM)]]))).found).toMatchObject({ state: "moved", path: "B.lean" });
  });

  it("hold a theorem that moved and was edited, by its full name", async () => {
    const before = join("namespace N", FILE, "end N");
    const edited = ["theorem t (n : Nat) : n + 0 = n := by", "  cases n", "  · rfl", "  · omega"];
    const { found } = await search(before, { start: 4, end: 6 }, new Map([
      ["A.lean", WITHOUT], ["Other.lean", join("namespace M", ...edited, "end M")], ["B.lean", join("namespace N", ...edited, "end N")],
    ]));
    expect(found).toMatchObject({ state: "changed", path: "B.lean", lines: { start: 2, end: 5 }, method: "symbol", searched: "all-files" });
    expect(found.confidence).toBeLessThan(1);
  });

  it("are not searched while the declaration still stands in its own file", async () => {
    const { found, read } = await search(FILE, { start: 5, end: 5 }, new Map([["A.lean", FILE.replace("  simp", "  omega")], ["B.lean", "example : P := by\n  simp"]]));
    expect(found).toMatchObject({ state: "changed", path: "A.lean", method: "symbol", searched: "own-files" });
    expect(read).toEqual(["A.lean"]);
  });

  it("leave a common line ambiguous", async () => {
    const after = new Map([["A.lean", WITHOUT], ...["B", "C", "D"].map((name) => [`${name}.lean`, `theorem ${name} : P := by\n  simp`] as const)]);
    const { found } = await search(FILE, { start: 5, end: 5 }, after);
    expect(found).toMatchObject({ state: "moved", confidence: 0, method: "ambiguous", searched: "all-files" });
    expect(found.method === "ambiguous" && found.candidates.map(({ path }) => path)).toEqual(["B.lean", "C.lean", "D.lean"]);
  });

  it("leave a name declared twice alike ambiguous", async () => {
    const edited = join(...THEOREM).replace("simp", "omega");
    const { found } = await search(FILE, T, new Map([["A.lean", WITHOUT], ["B.lean", edited], ["C.lean", edited]]));
    expect(found).toMatchObject({ state: "changed", confidence: 0, method: "ambiguous", candidates: [{ path: "B.lean" }, { path: "C.lean" }] });
  });

  it("need more than the same name outside Lean", async () => {
    const { found } = await search("def main():\n    run(1)\n", { start: 1, end: 2 }, new Map([["b.py", "def main():\n    parser = build()\n    parser.add('x')\n    parser.go()\n"]]), "a.py");
    expect(found).toEqual({ state: "lost", method: "no-file", searched: "all-files" });
  });

  it("say when the file budget stopped the search", async () => {
    const after = new Map([["A.lean", WITHOUT], ...Array.from({ length: 2001 }, (_, i) => [`F${i}.lean`, "def x := 1"] as const)]);
    const lost = await search(FILE, T, after);
    expect(lost.found).toEqual({ state: "lost", method: "no-match", searched: "some-files" });
    expect(lost.read).toHaveLength(2001);
    after.delete("F2000.lean");
    expect((await search(FILE, T, after)).found).toEqual({ state: "lost", method: "no-match", searched: "all-files" });
    after.set("F3.lean", join(...THEOREM)).set("Z.lean", "");
    expect((await search(FILE, T, after)).found).toEqual({ state: "moved", path: "F3.lean", lines: { start: 1, end: 3 }, confidence: 0.9, method: "only-found", searched: "some-files" });
  });

  it("say when the size budget or an unreadable file left some unread", async () => {
    const big = "x".repeat(10_000_000);
    const { found, read } = await search(FILE, T, new Map([["A.lean", WITHOUT], ...[1, 2, 3, 4, 5, 6].map((i) => [`${i}.txt`, big] as const)]));
    expect(found).toMatchObject({ state: "lost", searched: "some-files" });
    expect(read).toHaveLength(6);
    expect((await search(FILE, T, new Map([["A.lean", WITHOUT]]), "A.lean", ["A.lean", "gone.lean"])).found).toMatchObject({ state: "lost", searched: "some-files" });
  });
});

describe("an edited version of a library", () => {
  type Files = Record<string, string>;
  async function bring(old: Files, path: string, lines: LineRange, files: Files): Promise<AnchorResolution> {
    const anchor = (await createTextAnchor(old[path]!, path, lines))!;
    return resolveTextAnchor(anchor, { files: async (name) => files[name], oldFiles: async (name) => old[name], paths: Object.keys(files) });
  }
  const at = (line: number): LineRange => ({ start: line, end: line });
  const OLD = join("import Cli.Basic", "", "namespace Cli", "", "section Utils", "  namespace Array", "    /-- Keeps those elements of `left`. -/", "    def keep := 1");
  const NEW = join("module", "", "public import Cli.Basic", "public import Std.Data.TreeMap.Basic", "", "section", "", "namespace Cli", "", "public section Utils", ...OLD.split("\n").slice(5));
  const TESTS = join("import Cli.Basic", "import Cli.Extensions", "", "namespace Cli", "", "theorem holds : 1 = 1 := by", "  rfl", "", "def checks := 3", "def more := 4");

  it("keeps a line that only gained a word in its own file, whatever the others hold", async () => {
    expect(await bring({ "Cli/Ext.lean": OLD }, "Cli/Ext.lean", at(1), { "Cli/Ext.lean": NEW, "CliTest/Tests.lean": TESTS }))
      .toMatchObject({ state: "changed", path: "Cli/Ext.lean", lines: at(3), method: "similar", searched: "own-files" });
  });

  it("does not take a line that holds the text among other neighbours", async () => {
    const found = await bring({ "a.lean": OLD }, "a.lean", at(1), { "a.lean": join("def x := 1", "public import Cli.Basic", "def y := 2", "def z := 3") });
    expect(found).toMatchObject({ state: "lost" });
  });

  it("leaves common text that is only in another file to the user", async () => {
    const without = NEW.replace("public import Cli.Basic\n", "");
    expect(await bring({ "Cli/Ext.lean": OLD }, "Cli/Ext.lean", at(1), { "Cli/Ext.lean": without, "CliTest/Tests.lean": TESTS }))
      .toEqual({ state: "moved", confidence: 0, method: "ambiguous", candidates: [{ path: "CliTest/Tests.lean", lines: at(1) }], searched: "all-files" });
  });

  it("follows a theorem to another file although a similar one stands in its place", async () => {
    const theorem = ["theorem t (n : Nat) : n + 0 = n := by", "  induction n", "  simp"];
    const around = (...inner: string[]): string => join("def a := 1", "", ...inner, "", "def b := 2");
    const sibling = ["theorem u (n : Nat) : 0 + n = n := by", "  induction n", "  simp"];
    expect(await bring({ "A.lean": around(...theorem) }, "A.lean", { start: 3, end: 5 }, { "A.lean": around(...sibling), "B.lean": join("import A", ...theorem) }))
      .toMatchObject({ state: "moved", path: "B.lean", lines: { start: 2, end: 4 }, confidence: 1 });
  });

  it("follows a file that was edited as it moved to another folder", async () => {
    const edited = TESTS.replace("def checks := 3", "def checks := 30");
    const files = { "CliTest/Tests.lean": edited, "Cli/Other.lean": join("import Cli.Basic", "def z := 1") };
    const from = (lines: LineRange) => bring({ "Cli/Tests.lean": TESTS }, "Cli/Tests.lean", lines, files);
    expect(await from(at(1))).toMatchObject({ state: "moved", path: "CliTest/Tests.lean", lines: at(1), method: "unique", searched: "own-files" });
    expect(await from({ start: 6, end: 7 })).toMatchObject({ state: "moved", path: "CliTest/Tests.lean", lines: { start: 6, end: 7 }, confidence: 1 });
    expect(await from(at(9))).toMatchObject({ state: "changed", path: "CliTest/Tests.lean", lines: at(9) });
  });

  it("does not read a file of the same name as the old one when little of it is there", async () => {
    expect(await bring({ "Cli/Tests.lean": TESTS }, "Cli/Tests.lean", at(1), { "CliTest/Tests.lean": join("import Cli.Basic", "def other := 1", "def another := 2") }))
      .toMatchObject({ method: "ambiguous", candidates: [{ path: "CliTest/Tests.lean" }] });
  });

  it("starts a changed declaration where the anchor started it", async () => {
    const plain = join("def a := 1", "", "def f (n : Nat) : Nat :=", "  n + 1", "", "def b := 2");
    const documented = join("def a := 1", "", "/-- Adds", "one. -/", "@[simp]", "def f (n : Nat) : Nat :=", "  n + 2", "", "def b := 2");
    const changed = (before: string, lines: LineRange, after: string) => bring({ "A.lean": before }, "A.lean", lines, { "A.lean": after });
    expect(await changed(plain, { start: 3, end: 4 }, documented)).toMatchObject({ state: "changed", lines: { start: 6, end: 7 } });
    expect(await changed(plain, at(3), documented.replace("Nat :=", "Int :="))).toMatchObject({ state: "changed", lines: at(6) });
    expect(await changed(documented, { start: 3, end: 7 }, documented.replace("n + 2", "n + 3"))).toMatchObject({ state: "changed", lines: { start: 3, end: 7 } });
    expect(await changed(documented, { start: 5, end: 7 }, documented.replace("n + 2", "n + 3"))).toMatchObject({ state: "changed", lines: { start: 5, end: 7 } });
  });
});

describe("findRenames", () => {
  const pairs = (before: Record<string, string>, after: Record<string, string>) => Object.fromEntries(findRenames(new Map(Object.entries(before)), new Map(Object.entries(after))));

  it("pairs a content that left its path with its only new place", () => {
    expect(pairs({ a: "1", b: "2", c: "3" }, { x: "1", b: "2", c: "4" })).toEqual({ a: "x" });
  });

  it("never pairs a path that still exists, also when only some of the new files were hashed", () => {
    expect(pairs({ a: "1", b: "2" }, { a: "2", b: "1" })).toEqual({});
    expect(pairs({ a: "1" }, { a: "stub", x: "1" })).toEqual({});
    expect(findRenames(new Map([["a", "1"]]), new Map([["x", "1"]]), new Set(["a", "x"]))).toEqual(new Map());
  });

  it("pairs nothing when the content is copied, shared or edited", () => {
    expect(pairs({ a: "1" }, { a: "1", x: "1" })).toEqual({});
    expect(pairs({ a: "1" }, { x: "1", y: "1" })).toEqual({});
    expect(pairs({ a: "1", b: "1" }, { x: "1" })).toEqual({});
    expect(pairs({ a: "1" }, { x: "2" })).toEqual({});
  });
});
