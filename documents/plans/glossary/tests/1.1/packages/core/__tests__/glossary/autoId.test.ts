/** Verifies the deterministic auto entry id and the concept key / term normalization shared by every glossary file. */
import { autoEntryId } from "../../src/glossary/autoId";
import { conceptKey, normalizeTerm } from "../../src/glossary/entry";

describe("autoEntryId", () => {
  const base = ["paper-1", "term", "Learning rate", 4] as const;

  it("1.1d is stable for the same inputs", () => {
    expect(autoEntryId(...base)).toBe(autoEntryId(...base));
  });

  it("1.1d matches the auto-<12 lower hex> shape", () => {
    expect(autoEntryId(...base)).toMatch(/^auto-[0-9a-f]{12}$/);
    expect(autoEntryId("p", "symbol", "\\eta", undefined)).toMatch(/^auto-[0-9a-f]{12}$/);
  });

  it("1.1d differs per page", () => {
    expect(autoEntryId("paper-1", "term", "Learning rate", 4)).not.toBe(autoEntryId("paper-1", "term", "Learning rate", 5));
  });

  it("1.1d tells an undefined page from page 0", () => {
    expect(autoEntryId("paper-1", "term", "Learning rate", undefined)).not.toBe(autoEntryId("paper-1", "term", "Learning rate", 0));
  });

  it("1.1d differs per kind", () => {
    expect(autoEntryId("paper-1", "term", "SAM", 4)).not.toBe(autoEntryId("paper-1", "abbreviation", "SAM", 4));
  });

  it("1.1d differs per paper", () => {
    expect(autoEntryId("paper-1", "term", "SAM", 4)).not.toBe(autoEntryId("paper-2", "term", "SAM", 4));
  });

  it("1.1d differs per key", () => {
    expect(autoEntryId("paper-1", "term", "SAM", 4)).not.toBe(autoEntryId("paper-1", "term", "IoU", 4));
  });

  it("1.1d ignores case and whitespace of the key", () => {
    expect(autoEntryId("paper-1", "term", "  LEARNING   Rate ", 4)).toBe(autoEntryId("paper-1", "term", "learning rate", 4));
  });

  it("A1 gives the same id for the same inputs on every call so two devices never duplicate an auto entry", () => {
    const ids = new Set(Array.from({ length: 20 }, () => autoEntryId("paper-9", "abbreviation", "MoE", 2)));
    expect(ids.size).toBe(1);
  });
});

describe("normalizeTerm", () => {
  it("1.1e lower-cases and collapses whitespace", () => {
    expect(normalizeTerm("  Learning \t  RATE  ")).toBe("learning rate");
  });

  it("1.1e applies NFKC", () => {
    expect(normalizeTerm("ﬁne tuning")).toBe("fine tuning");
  });

  it("1.1e strips surrounding punctuation", () => {
    expect(normalizeTerm("(learning rate).")).toBe("learning rate");
  });

  it("1.1e strips a trailing plural s from words longer than 3 letters", () => {
    expect(normalizeTerm("Neural Networks")).toBe("neural network");
  });

  it("1.1e keeps the s of a word of 3 letters or fewer", () => {
    expect(normalizeTerm("gas")).toBe("gas");
  });
});

describe("conceptKey", () => {
  it("1.1e treats a plural and a singular term as one concept", () => {
    expect(conceptKey({ term: "Learning rates" })).toBe(conceptKey({ term: "learning rate" }));
  });

  it("1.1e is normalizeTerm of the term when the term has a letter", () => {
    expect(conceptKey({ term: "Learning Rate", symbol: "\\eta" })).toBe(normalizeTerm("Learning Rate"));
  });

  it("1.1e keys a symbol-only entry by its symbol", () => {
    expect(conceptKey({ term: "", symbol: "\\eta" })).toBe("sym:\\eta");
  });

  it("1.1e removes whitespace from the symbol in a symbol key", () => {
    expect(conceptKey({ term: "", symbol: "\\mathbf {x} _ i" })).toBe("sym:\\mathbf{x}_i");
  });

  it("1.1e keys a term without any letter by its symbol", () => {
    expect(conceptKey({ term: "123", symbol: "x" })).toBe("sym:x");
  });

  it("1.1e gives different keys to different symbols", () => {
    expect(conceptKey({ term: "", symbol: "\\eta" })).not.toBe(conceptKey({ term: "", symbol: "\\alpha" }));
  });
});
