/** Contract of the same-work check that gates copies suggested by aggregators. */

import { createPaperRecord, findInLibrary, isSameWork, deriveWordBigramDice } from "@labshelf/core";

describe("sameWork", () => {
  it("accepts equal titles after normalisation, whatever the case or punctuation", () => {
    expect(isSameWork({ title: "Attention Is All You Need" }, { title: "attention is all you need." })).toBe(true);
  });

  it("accepts genuine variants of one title", () => {
    expect(isSameWork(
      { title: "U-Net: Convolutional Networks for Biomedical Image Segmentation" },
      { title: "U Net Convolutional Networks for Biomedical Image Segmentation" },
    )).toBe(true);
  });

  it("splits near neighbours such as BWA and BWA-SW", () => {
    expect(isSameWork(
      { title: "Fast and accurate short read alignment with Burrows-Wheeler transform" },
      { title: "Fast and accurate long-read alignment with Burrows-Wheeler transform" },
    )).toBe(false);
  });

  it("is false when either side has no title", () => {
    expect(isSameWork({ year: 2020 }, { title: "A paper" })).toBe(false);
    expect(isSameWork({ title: "A paper" }, { title: "" })).toBe(false);
  });

  it("allows one year of drift by default and the slack asked for", () => {
    const a = { title: "Deep residual learning for image recognition", year: 2015 };
    expect(isSameWork(a, { ...a, year: 2016 })).toBe(true);
    expect(isSameWork(a, { ...a, year: 2017 })).toBe(false);
    expect(isSameWork(a, { ...a, year: 2017 }, { yearSlack: 2 })).toBe(true);
  });

  it("needs a shared surname when both sides list authors", () => {
    const title = "Deep residual learning for image recognition";
    expect(isSameWork({ title, authors: ["Kaiming He", "Xiangyu Zhang"] }, { title, authors: ["He, Kaiming"] })).toBe(true);
    expect(isSameWork({ title, authors: ["Kaiming He"] }, { title, authors: ["Jane Doe"] })).toBe(false);
  });

  it("ignores authors when one side lists none", () => {
    const title = "Deep residual learning for image recognition";
    expect(isSameWork({ title, authors: ["Kaiming He"] }, { title })).toBe(true);
  });
});

describe("wordBigramDice", () => {
  it("is 1 for equal titles and 0 for disjoint ones", () => {
    expect(deriveWordBigramDice("a b c", "a b c")).toBe(1);
    expect(deriveWordBigramDice("a b c", "x y z")).toBe(0);
  });

  it("compares single-word titles by the word", () => {
    expect(deriveWordBigramDice("bert", "bert")).toBe(1);
    expect(deriveWordBigramDice("bert", "gpt")).toBe(0);
  });

  it("counts repeated pairs once per occurrence", () => {
    expect(deriveWordBigramDice("a b a b", "a b")).toBeCloseTo((2 * 1) / (3 + 1));
  });
});

describe("findInLibrary across kinds", () => {
  const title = "Deep residual learning for image recognition";
  const origin = "https://github.com/ana/tool";
  const [first, second] = ["a".repeat(40), "b".repeat(40)];
  const repo = (id: string, commit: string) => ({ id, title, kind: "repo" as const, doi: "10.1/repo", source: { kind: "repo" as const, origin, commit } });
  const web = { id: "web", title, kind: "web" as const, source: { kind: "web" as const, url: "https://arxiv.org/abs/1512.03385#top", capturedAt: "2026-10-15T10:00:00.000Z", sha256: "c".repeat(64) } };

  it("matches a repo by its normalized origin and commit", () => {
    const query = { kind: "repo" as const, source: { kind: "repo" as const, origin: "https://GitHub.com/ana/tool.git", commit: first.toUpperCase() } };
    expect(findInLibrary([repo("one", first)], query)?.id).toBe("one");
  });

  it("keeps two commits of one origin as two items, whatever else they share", () => {
    const { id: _id, ...query } = repo("two", second);
    expect(findInLibrary([repo("one", first)], query)).toBeUndefined();
  });

  it("matches a web page by its address without the fragment", () => {
    expect(findInLibrary([web], { kind: "web", url: "https://ArXiv.org/abs/1512.03385#s2" })?.id).toBe("web");
    expect(findInLibrary([web], { kind: "web", url: "https://arxiv.org/abs/1512.03386", title })).toBeUndefined();
  });

  it("never matches an item of another kind by title, but a paper and a book are one group", () => {
    const paper = { id: "paper", title };
    const book = { id: "book", title, kind: "book" as const };
    expect(findInLibrary([repo("one", first), web, { id: "data", title, kind: "dataset" as const }], { title })).toBeUndefined();
    expect(findInLibrary([book], { title })?.id).toBe("book");
    expect(findInLibrary([paper], { title, kind: "book" })?.id).toBe("paper");
    expect(findInLibrary([paper, book], { title, kind: "dataset" })).toBeUndefined();
    expect(findInLibrary([paper, book], { title, kind: "book" })?.id).toBe("book");
    expect(findInLibrary([book, paper], { title })?.id).toBe("paper");
  });

  it("does not take an item of a kind this version does not know for a paper of the same title", () => {
    const podcast = createPaperRecord({ title, kind: "podcast", doi: "10.1/pod" }, { id: "pod", path: "/p/pod", hasPdf: false });
    expect(podcast).toMatchObject({ unknownKind: "podcast" });
    expect(podcast).not.toHaveProperty("kind");
    expect(findInLibrary([podcast], { title })).toBeUndefined();
    expect(findInLibrary([podcast], { title, doi: "10.1/POD" })?.id).toBe("pod");
    expect(createPaperRecord({ title, kind: "paper" }, { id: "p", path: "/p/p", hasPdf: false })).not.toHaveProperty("unknownKind");
  });

  it("matches a transcript only by its content hash", () => {
    const transcript = (sha256: string) => ({ title, doi: "10.1/t", kind: "transcript" as const, source: { kind: "transcript" as const, sha256 } });
    const held = [{ id: "chat", ...transcript("c".repeat(64)) }];
    expect(findInLibrary(held, { ...transcript("C".repeat(64)), title: "Another title", doi: undefined })?.id).toBe("chat");
    expect(findInLibrary(held, transcript("d".repeat(64)))).toBeUndefined();
    expect(findInLibrary(held, { kind: "transcript", title })).toBeUndefined();
  });

  it("matches a talk only by its address", () => {
    const talk = { id: "talk", title, kind: "talk" as const, source: { kind: "talk" as const, url: "https://a.org/talk#t=3" } };
    expect(findInLibrary([talk], { kind: "talk", url: "https://A.org/talk" })?.id).toBe("talk");
    expect(findInLibrary([talk], { kind: "talk", title, url: "https://a.org/other" })).toBeUndefined();
    expect(findInLibrary([talk], { kind: "talk", title })).toBeUndefined();
    expect(findInLibrary([{ id: "bare", title, kind: "talk" as const }], { kind: "talk", title })).toBeUndefined();
  });

  it("does not take the saved page of an arXiv paper for the paper", () => {
    expect(findInLibrary([{ ...web, url: web.source.url }], { arxivId: "1512.03385" })).toBeUndefined();
  });
});
