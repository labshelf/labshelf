// A lone identifier pasted as text, and the works of a pasted citation field, matched to library papers.
import { createOfficeCitationResolver, findPaperByIdentifier, parsePastedIdentifier } from "../../src/clipboard/index";

const papers = [
  { id: "a", citeKey: "wei2022", title: "Chain of Thought Prompting", arxiv: "2201.11903" },
  { id: "b", citeKey: "silva2020", title: "Mass  and Energy Revisited", doi: "10.1000/XYZ123" },
];

describe("parsePastedIdentifier", () => {
  it.each([
    ["10.1000/xyz123", { doi: "10.1000/xyz123" }],
    [" https://doi.org/10.1000/xyz123 ", { doi: "10.1000/xyz123" }],
    ["http://dx.doi.org/10.1000/xyz123", { doi: "10.1000/xyz123" }],
    ["10.48550/arXiv.2201.11903", { doi: "10.48550/arXiv.2201.11903", arxivId: "2201.11903" }],
    ["2201.11903v2", { arxivId: "2201.11903" }],
    ["https://arxiv.org/abs/2201.11903", { arxivId: "2201.11903" }],
    ["https://arxiv.org/pdf/2201.11903v1", { arxivId: "2201.11903" }],
  ])("reads %s", (text, expected) => {
    expect(parsePastedIdentifier(text)).toEqual({ input: text.trim(), ...expected });
  });

  it.each(["see 10.1000/xyz123", "hello", "10.1000/a b", "https://example.org/10.1000/x"])("ignores %s", (text) => {
    expect(parsePastedIdentifier(text)).toBeUndefined();
  });
});

describe("findPaperByIdentifier", () => {
  it("finds a paper by arXiv DOI, arXiv link or DOI in any case", () => {
    expect(findPaperByIdentifier(papers, parsePastedIdentifier("10.48550/arXiv.2201.11903")!)?.citeKey).toBe("wei2022");
    expect(findPaperByIdentifier(papers, parsePastedIdentifier("https://arxiv.org/abs/2201.11903")!)?.citeKey).toBe("wei2022");
    expect(findPaperByIdentifier(papers, parsePastedIdentifier("10.1000/xyz123")!)?.citeKey).toBe("silva2020");
    expect(findPaperByIdentifier(papers, parsePastedIdentifier("10.1000/other")!)).toBeUndefined();
  });
});

describe("createOfficeCitationResolver", () => {
  it("resolves by DOI, then by exact title ignoring case and spacing, and reports each paper", () => {
    const cited: string[] = [];
    const resolve = createOfficeCitationResolver(papers, (paper) => cited.push(paper.citeKey));
    expect(resolve({ doi: "https://doi.org/10.1000/xyz123" })).toBe("silva2020");
    expect(resolve({ title: "chain of thought   prompting" })).toBe("wei2022");
    expect(resolve({ title: "Chain of Thought" })).toBeUndefined();
    expect(cited).toEqual(["silva2020", "wei2022"]);
  });
});
