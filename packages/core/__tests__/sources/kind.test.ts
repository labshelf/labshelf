/** The closed set of library item kinds, the paper default and the entry type each kind is cited with. */
// CONTRACT: documents/contracts/library-format.md#metadatayaml
import { deriveSourceEntryType, deriveSourceKind, isPaperItem, isSourceKind, SOURCE_KIND_LABEL, SOURCE_KINDS } from "@labshelf/core";

describe("source kinds", () => {
  it("is a closed set with a label each", () => {
    expect(SOURCE_KINDS).toEqual(["paper", "repo", "dataset", "web", "book", "talk", "transcript"]);
    for (const kind of SOURCE_KINDS) { expect(SOURCE_KIND_LABEL[kind]).not.toBe(""); }
    expect(isSourceKind("repo")).toBe(true);
    expect(isSourceKind("podcast")).toBe(false);
    expect(isSourceKind(undefined)).toBe(false);
  });

  it("takes an item without a kind for a paper", () => {
    expect(deriveSourceKind({})).toBe("paper");
    expect(isPaperItem({})).toBe(true);
    expect(isPaperItem({ kind: "repo" })).toBe(false);
  });

  it("cites an item with its own type before the one of its kind", () => {
    expect(deriveSourceEntryType({})).toBe("article");
    expect(deriveSourceEntryType({ kind: "repo" })).toBe("misc");
    expect(deriveSourceEntryType({ kind: "book" })).toBe("book");
    expect(deriveSourceEntryType({ kind: "book", type: "inbook" })).toBe("inbook");
  });
});
