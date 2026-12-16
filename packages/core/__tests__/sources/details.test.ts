/** The strict reading and writing of an item's source details, and the one-line description. */
// CONTRACT: documents/contracts/library-format.md#metadatayaml
import { normalizeDescription, parseSourceDetails, serializeSourceDetails } from "@labshelf/core";

const SHA = "a".repeat(64);
const COMMIT = "1234567890abcdef1234567890abcdef12345678";
const repo = { origin: "https://github.com/ana/tool", commit: COMMIT };
const file = { path: "data/train.csv", bytes: 12, sha256: SHA, columns: ["x", "y"], stored: true };

describe("parseSourceDetails", () => {
  it("reads a repo with its optional fields and drops keys it does not know", () => {
    const full = { ...repo, ref: "main", tag: "v1", license: "MIT", toolchain: "lean4" };
    expect(parseSourceDetails("repo", { ...full, extra: 1 })).toEqual({ kind: "repo", ...full });
    expect(parseSourceDetails("repo", { ...repo, commit: SHA.toUpperCase() })).toEqual({ kind: "repo", ...repo, commit: SHA });
  });

  it.each([
    ["a user and password", { ...repo, origin: "https://ana:secret@github.com/ana/tool" }],
    ["a bare token", { ...repo, origin: "https://ghp_token@github.com/ana/tool" }],
    ["a token in the query", { ...repo, origin: "https://github.com/ana/tool?token=1" }],
    ["http", { ...repo, origin: "http://github.com/ana/tool" }],
    ["ssh", { ...repo, origin: "git@github.com:ana/tool.git" }],
    ["a short commit", { ...repo, commit: "1234567" }],
    ["a commit of 41 digits", { ...repo, commit: `${COMMIT}0` }],
    ["no commit", { origin: repo.origin }],
    ["a tag that is not text", { ...repo, tag: 1 }],
  ])("rejects a repo with %s", (_name, raw) => {
    expect(parseSourceDetails("repo", raw)).toBeUndefined();
  });

  it("reads a dataset", () => {
    expect(parseSourceDetails("dataset", { files: [file], origin: "https://zenodo.org/records/1" }))
      .toEqual({ kind: "dataset", files: [file], origin: "https://zenodo.org/records/1" });
  });

  it.each(["../secret", "data/../../secret", "/etc/passwd", "C:/x", "..\\x", "a//b", "./a", ""])("rejects a dataset with the file path %j", (path) => {
    expect(parseSourceDetails("dataset", { files: [file, { ...file, path }] })).toBeUndefined();
  });

  it("rejects a dataset file with a wrong size, hash, column list or stored flag", () => {
    for (const bad of [{ bytes: -1 }, { bytes: 1.5 }, { sha256: "abc" }, { columns: [1] }, { stored: undefined }]) {
      expect(parseSourceDetails("dataset", { files: [{ ...file, ...bad }] })).toBeUndefined();
    }
  });

  it("reads a web page, and rejects other schemes and a bare day", () => {
    const web = { url: "https://distill.pub/2017/feature/", capturedAt: "2026-10-15T10:00:00.000Z", sha256: SHA };
    expect(parseSourceDetails("web", web)).toEqual({ kind: "web", ...web });
    expect(parseSourceDetails("web", { ...web, url: "javascript:alert(1)" })).toBeUndefined();
    expect(parseSourceDetails("web", { ...web, capturedAt: "2026-10-15" })).toBeUndefined();
  });

  it("reads a talk and a transcript", () => {
    expect(parseSourceDetails("talk", { durationSeconds: 90 })).toEqual({ kind: "talk", durationSeconds: 90 });
    expect(parseSourceDetails("talk", { durationSeconds: -1 })).toBeUndefined();
    expect(parseSourceDetails("transcript", { tool: "Claude Code", sha256: SHA })).toEqual({ kind: "transcript", tool: "Claude Code", sha256: SHA });
    expect(parseSourceDetails("transcript", { tool: "Claude Code" })).toBeUndefined();
  });

  it("gives papers and books none, and never throws on other values", () => {
    expect(parseSourceDetails("paper", repo)).toBeUndefined();
    expect(parseSourceDetails("book", repo)).toBeUndefined();
    for (const value of [null, undefined, "paper.pdf", 3, []]) { expect(parseSourceDetails("repo", value)).toBeUndefined(); }
  });

  it("serializes without the kind and refuses details of another kind", () => {
    expect(serializeSourceDetails("repo", { kind: "repo", ...repo })).toEqual(repo);
    expect(() => serializeSourceDetails("web", { kind: "repo", ...repo })).toThrow(/kind web/);
  });
});

describe("normalizeDescription", () => {
  it("keeps one trimmed line of at most 300 characters", () => {
    expect(normalizeDescription("  A tool\n  for\tproofs ")).toBe("A tool for proofs");
    expect(normalizeDescription("x".repeat(400))).toHaveLength(300);
    expect(normalizeDescription(`${"x".repeat(299)}\u{1F600}`)).toBe("x".repeat(299));
  });
});
