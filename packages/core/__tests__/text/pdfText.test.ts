// Pins how text taken from a PDF's text layer becomes running prose: line-end hyphenation joined, whitespace collapsed.
import { normalizePdfText } from "../../src/text/index";

describe("normalizePdfText", () => {
  it("collapses newlines and repeated whitespace into single spaces", () => {
    expect(normalizePdfText("The   quick\n\tbrown\nfox ")).toBe("The quick brown fox");
  });

  it("joins a word broken by a line-end hyphen before a lower-case letter", () => {
    expect(normalizePdfText("clearance be-\ntween the pendulum and the mag-\r\nnetic coil")).toBe("clearance between the pendulum and the magnetic coil");
  });

  it("keeps the hyphen, without a space, before a capital", () => {
    expect(normalizePdfText("non-\nEuropean countries")).toBe("non-European countries");
  });

  it("keeps a suspended compound before and/or", () => {
    expect(normalizePdfText("pre-\nand post-processing")).toBe("pre- and post-processing");
  });

  it("leaves hyphens inside a line alone and is idempotent", () => {
    const once = normalizePdfText("phase-controlled mag-\nnetic excitation");
    expect(once).toBe("phase-controlled magnetic excitation");
    expect(normalizePdfText(once)).toBe(once);
  });
});
