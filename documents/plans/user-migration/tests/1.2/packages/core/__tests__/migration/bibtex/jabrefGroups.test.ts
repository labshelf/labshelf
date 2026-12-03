/** Verifies readJabrefGroups on the groupstree (format 3, with keys) and grouping (JabRef 4+, membership from `groups` fields) comments. */
import { readJabrefGroups } from "../../../src/migration/bibtex/jabrefGroups";

const TREE = [
  "@comment{jabref-meta: groupsversion:3;}",
  "",
  "@comment{jabref-meta: groupstree:",
  "0 AllEntriesGroup:;",
  "1 ExplicitGroup:Reading\;0\;a1\;a2\;;",
  "2 ExplicitGroup:Sub\;0\;a2\;;",
  "1 StaticGroup:Other\;0\;a3\;;",
  "}",
].join("\n");

const ENTRIES = [{ key: "a1" }, { key: "a2" }, { key: "a3" }];

describe("readJabrefGroups", () => {
  it("1.2e builds the nested collection tree from a groupstree comment", () => {
    const { collections } = readJabrefGroups(TREE, ENTRIES);
    expect(collections).toEqual([
      { key: "Reading", name: "Reading", children: [{ key: "Reading/Sub", name: "Sub", children: [] }] },
      { key: "Other", name: "Other", children: [] },
    ]);
  });

  it("1.2e maps entry keys to collection keys in tree order from a groupstree comment", () => {
    const { membership } = readJabrefGroups(TREE, ENTRIES);
    expect(membership.get("a1")).toEqual(["Reading"]);
    expect(membership.get("a2")).toEqual(["Reading", "Reading/Sub"]);
    expect(membership.get("a3")).toEqual(["Other"]);
  });

  it("1.2e skips KeywordGroup and SearchGroup lines with their subtree", () => {
    const text = [
      "@comment{jabref-meta: groupstree:",
      "0 AllEntriesGroup:;",
      "1 KeywordGroup:Kw\;0\;keywords\;x\;0\;0\;;",
      "2 ExplicitGroup:Hidden\;0\;a1\;;",
      "1 SearchGroup:Find\;0\;x\;0\;0\;;",
      "1 ExplicitGroup:Shown\;0\;a2\;;",
      "}",
    ].join("\n");
    const { collections, membership } = readJabrefGroups(text, ENTRIES);
    expect(collections).toEqual([{ key: "Shown", name: "Shown", children: [] }]);
    expect(membership.get("a1") ?? []).toEqual([]);
    expect(membership.get("a2")).toEqual(["Shown"]);
  });

  it("1.2e gives a repeated sibling name the key #2", () => {
    const text = [
      "@comment{jabref-meta: groupstree:",
      "0 AllEntriesGroup:;",
      "1 ExplicitGroup:Dup\;0\;a1\;;",
      "1 ExplicitGroup:Dup\;0\;a2\;;",
      "}",
    ].join("\n");
    const { collections, membership } = readJabrefGroups(text, ENTRIES);
    expect(collections.map((c) => [c.key, c.name])).toEqual([["Dup", "Dup"], ["Dup#2", "Dup"]]);
    expect(membership.get("a1")).toEqual(["Dup"]);
    expect(membership.get("a2")).toEqual(["Dup#2"]);
  });

  it("1.2e builds the tree from a grouping comment and the membership from each entry's groups field", () => {
    const text = [
      "@comment{jabref-meta: grouping:",
      "0 AllEntriesGroup:;",
      "1 StaticGroup:Reading\;0\;;",
      "2 StaticGroup:Sub\;0\;;",
      "1 StaticGroup:Other\;0\;;",
      "}",
    ].join("\n");
    const entries = [
      { key: "a1", groups: "Reading" },
      { key: "a2", groups: "Reading, Sub" },
      { key: "a3", groups: "Other" },
      { key: "a4" },
    ];
    const { collections, membership } = readJabrefGroups(text, entries);
    expect(collections).toEqual([
      { key: "Reading", name: "Reading", children: [{ key: "Reading/Sub", name: "Sub", children: [] }] },
      { key: "Other", name: "Other", children: [] },
    ]);
    expect(membership.get("a1")).toEqual(["Reading"]);
    expect(membership.get("a2")).toEqual(["Reading", "Reading/Sub"]);
    expect(membership.get("a3")).toEqual(["Other"]);
    expect(membership.get("a4") ?? []).toEqual([]);
  });

  it("1.2e gives no collections for text without a JabRef groups comment", () => {
    const { collections, membership } = readJabrefGroups("@article{a1, title = {T}}", [{ key: "a1" }]);
    expect(collections).toEqual([]);
    expect(membership.size).toBe(0);
  });
});
