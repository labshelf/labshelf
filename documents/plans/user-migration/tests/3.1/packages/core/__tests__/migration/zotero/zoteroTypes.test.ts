import { deriveZoteroEntryType } from "../../../src/migration/zotero/zoteroTypes.js";

describe("deriveZoteroEntryType", () => {
  const cases: Array<[string, string]> = [
    ["journalArticle", "article"],
    ["book", "book"],
    ["bookSection", "incollection"],
    ["conferencePaper", "inproceedings"],
    ["thesis", "phdthesis"],
    ["report", "techreport"],
    ["manuscript", "unpublished"],
    ["webpage", "misc"],
  ];

  it.each(cases)("3.1d maps %s to %s", (zoteroType, bibtexType) => {
    expect(deriveZoteroEntryType(zoteroType)).toBe(bibtexType);
  });
});
