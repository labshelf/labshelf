/** createPaperRecord reads the type, isbn and editors keys of metadata.yaml. */
import { createPaperRecord, formatPaperTabTitle } from "@labshelf/core";

const location = { id: "imai1986", path: "/lib/papers/imai1986", hasPdf: true };
const KNOWN_TYPES = [
  "article", "book", "booklet", "inbook", "incollection", "inproceedings", "manual",
  "mastersthesis", "misc", "phdthesis", "proceedings", "techreport", "unpublished",
];

describe("createPaperRecord type, isbn and editors", () => {
  it("1.1a reads a known BibTeX type from metadata.yaml", () => {
    expect(createPaperRecord({ title: "T", type: "inproceedings" }, location).type).toBe("inproceedings");
  });

  it("1.1a reads every known BibTeX type", () => {
    for (const type of KNOWN_TYPES) {
      expect(createPaperRecord({ title: "T", type }, location).type).toBe(type);
    }
  });

  it("1.1a ignores an unknown type", () => {
    const record = createPaperRecord({ title: "T", type: "podcast" }, location);
    expect(record.type).toBeUndefined();
  });

  it("1.1a ignores a type that is not a string", () => {
    expect(createPaperRecord({ title: "T", type: 7 }, location).type).toBeUndefined();
    expect(createPaperRecord({ title: "T", type: ["book"] }, location).type).toBeUndefined();
  });

  it("1.1a leaves type absent when metadata.yaml has none", () => {
    expect(createPaperRecord({ title: "T" }, location).type).toBeUndefined();
  });

  it("1.1a reads isbn like issn", () => {
    const record = createPaperRecord({ title: "T", isbn: "978-3-16-148410-0", issn: "1234-5678" }, location);
    expect(record.isbn).toBe("978-3-16-148410-0");
    expect(record.issn).toBe("1234-5678");
  });

  it("1.1a ignores an isbn that is not a string", () => {
    expect(createPaperRecord({ title: "T", isbn: 9783161484100 }, location).isbn).toBeUndefined();
  });

  it("1.1a reads editors as a list of names", () => {
    const record = createPaperRecord({ title: "T", authors: ["A One"], editors: ["Ed Itor", "Jo Dee"] }, location);
    expect(record.editors).toEqual(["Ed Itor", "Jo Dee"]);
    expect(record.authors).toEqual(["A One"]);
  });

  it("1.1a leaves editors absent when the key is missing or empty", () => {
    expect(createPaperRecord({ title: "T" }, location).editors).toBeUndefined();
    expect(createPaperRecord({ title: "T", editors: [] }, location).editors).toBeUndefined();
  });
});

describe("formatPaperTabTitle", () => {
  it("names a reader tab by the paper's title, not its cite key (qa_lib L10)", () => {
    expect(formatPaperTabTitle({ title: "Attention Is All You Need", citeKey: "2017vaswani" })).toBe("Attention Is All You Need");
  });

  it("shortens a long title at a word, with an ellipsis", () => {
    const tab = formatPaperTabTitle({ title: "A very long paper title about the scaling behaviour of transformer language models", citeKey: "k" });
    expect(tab).toBe("A very long paper title about the…");
  });

  it("falls back to the cite key when the paper has no title", () => {
    expect(formatPaperTabTitle({ title: "  ", citeKey: "2026huge" })).toBe("2026huge");
  });
});

describe("createPaperRecord kind, description and source", () => {
  const source = { origin: "https://github.com/ana/tool", commit: "a".repeat(40) };

  it("reads the kind, the description and the source details", () => {
    const record = createPaperRecord({ title: "T", kind: "repo", description: " A\n tool ", descriptionBy: "ai:haiku", sourceIdentity: source }, location);
    expect(record).toMatchObject({ kind: "repo", description: "A tool", descriptionBy: "ai:haiku", source: { kind: "repo", ...source } });
  });

  it("reads an unknown kind, and the kind paper, as no kind", () => {
    expect(createPaperRecord({ title: "T", kind: "podcast" }, location)).not.toHaveProperty("kind");
    expect(createPaperRecord({ title: "T", kind: "paper" }, location)).not.toHaveProperty("kind");
  });

  it("ignores an invalid source block and the file name of an imported paper", () => {
    expect(createPaperRecord({ title: "T", kind: "repo", sourceIdentity: { ...source, commit: "main" } }, location)).not.toHaveProperty("source");
    expect(createPaperRecord({ title: "T", source: "artigo.pdf" }, location)).not.toHaveProperty("source");
  });

  it("ignores a blank description and an author without one", () => {
    const record = createPaperRecord({ title: "T", description: " ", descriptionBy: "user" }, location);
    expect(record).not.toHaveProperty("description");
    expect(record).not.toHaveProperty("descriptionBy");
  });
});
