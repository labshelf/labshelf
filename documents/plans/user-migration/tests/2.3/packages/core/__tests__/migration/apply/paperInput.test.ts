/** derivePaperInput: the createPaper input a migration item stands for. */
import { derivePaperInput } from "../../../src/migration/apply/paperInput";
import type { MigrationItem } from "../../../src/migration/model";

function item(over: Partial<MigrationItem> = {}): MigrationItem {
  return {
    key: "k1", entryType: "article",
    fields: { title: "Deep Things", authors: ["John Smith", "Jane Doe"], year: 2020 },
    tags: [], keywords: [], collectionKeys: [], notes: [], attachments: [], annotations: [],
    ...over,
  };
}

const FULL = item({
  entryType: "book",
  citeKey: "smith2020deep",
  fields: {
    title: "Deep Things", authors: ["John Smith", "Jane Doe"], editors: ["Ed Editor"], year: 2020, venue: "Journal of Things",
    publisher: "Fine Press", volume: "12", issue: "3", pages: "100-110", doi: "10.1000/xyz", url: "https://example.org/p",
    issn: "1234-5678", isbn: "978-0-12-345678-9", language: "en", abstract: "An abstract.",
  },
  keywords: ["subject one", "subject two"],
  attachments: [{ sourcePath: "files/12/Smith 2020.pdf", mime: "application/pdf", title: "Full Text PDF" }],
});

describe("derivePaperInput", () => {
  it("2.3b maps every item field into the record fields", () => {
    const input = derivePaperInput(FULL, ["alpha", "Thesis / Chapter 2"]);

    expect(input.fields).toMatchObject({
      title: "Deep Things", authors: ["John Smith", "Jane Doe"], editors: ["Ed Editor"], year: 2020, journal: "Journal of Things",
      publisher: "Fine Press", volume: "12", issue: "3", pages: "100-110", doi: "10.1000/xyz", url: "https://example.org/p",
      issn: "1234-5678", isbn: "978-0-12-345678-9", language: "en", summary: "An abstract.",
    });
  });

  it("2.3b takes the tags from the argument and keeps keywords separate", () => {
    const input = derivePaperInput({ ...FULL, tags: ["ignored"] }, ["alpha", "Thesis / Chapter 2"]);

    expect(input.fields.tags).toEqual(["alpha", "Thesis / Chapter 2"]);
    expect(input.fields.keywords).toEqual(["subject one", "subject two"]);
  });

  it("2.3b uses the item's cite key", () => {
    expect(derivePaperInput(FULL, []).citeKey).toBe("smith2020deep");
  });

  it("2.3b derives a cite key from the first author, year and title when the item has none", () => {
    const { citeKey } = derivePaperInput(item(), []);

    expect(citeKey).toMatch(/^smith2020/);
    expect(citeKey).toMatch(/^[a-z0-9]+$/);
    expect(citeKey.length).toBeGreaterThan("smith2020".length);
  });

  it("2.3b records the entry type unless it is article", () => {
    expect(derivePaperInput(FULL, []).fields.type).toBe("book");
    expect(derivePaperInput(item({ entryType: "article" }), []).fields).not.toHaveProperty("type");
  });

  it("2.3b leaves out editors, keywords and tags when they are empty", () => {
    const { fields } = derivePaperInput(item({ fields: { title: "T", authors: ["A B"], editors: [] } }), []);

    expect(fields).not.toHaveProperty("editors");
    expect(fields).not.toHaveProperty("keywords");
    expect(fields).not.toHaveProperty("tags");
  });

  it("2.3b names the source after the PDF attachment's base name", () => {
    expect(derivePaperInput(FULL, []).sourceName).toBe("Smith 2020.pdf");
  });

  it("2.3b does not pass pdf, attachments or notes", () => {
    const input = derivePaperInput(FULL, []);

    expect(input).not.toHaveProperty("pdf");
    expect(input).not.toHaveProperty("attachments");
    expect(input).not.toHaveProperty("notes");
  });
});
