/** The other commits of a repo, newest first. */
// CONTRACT: documents/contracts/library-format.md#paper-identity
import { listOtherVersions, type PaperRecord } from "@labshelf/core";

const COMMIT = "1234567890abcdef1234567890abcdef12345678";

describe("listOtherVersions", () => {
  const version = (id: string, origin: string, year?: number, tag?: string): PaperRecord => ({
    id, title: id, path: `/p/${id}`, citeKey: id, status: "unread", kind: "repo", ...(year ? { year } : {}),
    source: { kind: "repo", origin, commit: COMMIT, ...(tag ? { tag } : {}) },
  });
  const records = [
    version("undated", "https://github.com/ana/tool"), version("v9", "https://GitHub.com/ana/tool.git", 2025, "v1.9"),
    version("v10", "https://github.com/ana/tool/", 2025, "v1.10"), version("new", "https://github.com/ana/tool", 2026),
    version("fork", "https://github.com/bea/tool", 2026),
  ];

  it("returns the other items of the origin, newest first", () => {
    expect(listOtherVersions(records, records[0]!).map((r) => r.id)).toEqual(["new", "v10", "v9"]);
    expect(listOtherVersions(records, records[3]!).map((r) => r.id)).toEqual(["v10", "v9", "undated"]);
  });

  it("returns nothing for an item that is not a repo", () => {
    const paper: PaperRecord = { id: "p", title: "p", path: "/p", citeKey: "p", status: "unread" };
    expect(listOtherVersions([...records, paper], paper)).toEqual([]);
  });
});
