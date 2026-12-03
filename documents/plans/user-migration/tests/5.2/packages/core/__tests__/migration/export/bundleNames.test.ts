/** Verifies deriveBundleNames: 'Author Year - Title' bases that are safe, at most 120 characters and unique per folder, mapped from the paper id to `files/<folder>/<base>`. */
import { deriveBundleNames } from "../../../src/migration/export/bundleNames";

type NamedPaper = Parameters<typeof deriveBundleNames>[0][number];

const paper = (paperId: string, title: string, extra: Partial<NamedPaper> = {}): NamedPaper => ({ paperId, folder: "", authors: ["Jane Smith"], year: 2020, title, ...extra });

const nameOf = (papers: NamedPaper[], id = papers[0]!.paperId): string => deriveBundleNames(papers).get(id)!;
const baseOf = (papers: NamedPaper[], id = papers[0]!.paperId): string => nameOf(papers, id).split("/").pop()!;

describe("deriveBundleNames", () => {
  it("5.2a maps a paper at the root to files/<Family Year - Title> without an extension", () => {
    expect(nameOf([paper("p1", "Deep learning")])).toBe("files/Smith 2020 - Deep learning");
  });

  it("5.2a returns one entry per paper id", () => {
    const names = deriveBundleNames([paper("p1", "One"), paper("p2", "Two"), paper("p3", "Three")]);
    expect([...names.keys()].sort()).toEqual(["p1", "p2", "p3"]);
  });

  it("5.2a puts the folder path between files/ and the base", () => {
    expect(nameOf([paper("p1", "Deep learning", { folder: "Thesis/Chapter 1" })])).toBe("files/Thesis/Chapter 1/Smith 2020 - Deep learning");
  });

  it("5.2a uses the family name of the first author, particles included", () => {
    expect(baseOf([paper("p1", "On sound", { authors: ["Ludwig van Beethoven", "Jane Smith"] })])).toBe("van Beethoven 2020 - On sound");
  });

  it("5.2a reads a 'Family, Given' author", () => {
    expect(baseOf([paper("p1", "On sound", { authors: ["Doe, Jane"] })])).toBe("Doe 2020 - On sound");
  });

  it("5.2a skips blank authors to the first real one", () => {
    expect(baseOf([paper("p1", "On sound", { authors: ["   ", "Jane Doe"] })])).toBe("Doe 2020 - On sound");
  });

  it("5.2a names a paper without authors Unknown", () => {
    expect(baseOf([paper("p1", "On sound", { authors: [] })])).toBe("Unknown 2020 - On sound");
    expect(baseOf([paper("p2", "On sound", { authors: undefined })])).toBe("Unknown 2020 - On sound");
  });

  it("5.2a drops a missing year together with its space", () => {
    expect(baseOf([paper("p1", "On sound", { year: undefined })])).toBe("Smith - On sound");
  });

  it("5.2a replaces path-unsafe characters with a space and collapses the whitespace", () => {
    expect(baseOf([paper("p1", 'A/B\\C: D*E? "F" <G> |H|')])).toBe("Smith 2020 - A B C D E F G H");
  });

  it("5.2a replaces braces so a BibTeX file field cannot break", () => {
    expect(baseOf([paper("p1", "Notes on {DNA} repair")])).toBe("Smith 2020 - Notes on DNA repair");
  });

  it("5.2a replaces control characters", () => {
    expect(baseOf([paper("p1", "Line one\nLine\ttwo\u0000end")])).toBe("Smith 2020 - Line one Line two end");
  });

  it("5.2a leaves no path separator or reserved character in the base of any name", () => {
    const base = baseOf([paper("p1", "a/b\\c:d*e?f\"g<h>i|j{k}l"), paper("p2", "x", { authors: ["A/B C:D"] })], "p2");
    expect(base).not.toMatch(/[/\\:*?"<>|{}\u0000-\u001f]/);
  });

  it("5.2a trims the base and removes trailing dots", () => {
    expect(baseOf([paper("p1", "  What is life...  ")])).toBe("Smith 2020 - What is life");
  });

  it("5.2a names a title that is empty after cleaning Untitled", () => {
    expect(baseOf([paper("p1", "???")])).toBe("Smith 2020 - Untitled");
    expect(baseOf([paper("p2", "   ")], "p2")).toBe("Smith 2020 - Untitled");
  });

  it("5.2a cuts a long base to 120 characters on a word boundary", () => {
    const title = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const full = `Smith 2020 - ${title}`;
    const base = baseOf([paper("p1", title)]);
    expect(base.length).toBeLessThanOrEqual(120);
    expect(base.length).toBeGreaterThan(100);
    expect(full.startsWith(base)).toBe(true);
    expect(full[base.length]).toBe(" ");
    expect(base.endsWith(" ")).toBe(false);
  });

  it("5.2a leaves a base of exactly 120 characters whole", () => {
    const prefix = "Smith 2020 - ";
    const title = "x".repeat(120 - prefix.length);
    expect(baseOf([paper("p1", title)])).toBe(prefix + title);
  });

  it("5.2a numbers papers whose names collide in one folder, the first keeping the plain name", () => {
    const papers = [paper("p1", "Same"), paper("p2", "Same"), paper("p3", "Same")];
    const names = deriveBundleNames(papers);
    expect(names.get("p1")).toBe("files/Smith 2020 - Same");
    expect(names.get("p2")).toBe("files/Smith 2020 - Same (2)");
    expect(names.get("p3")).toBe("files/Smith 2020 - Same (3)");
  });

  it("5.2a follows the input order when numbering", () => {
    const names = deriveBundleNames([paper("z", "Same"), paper("a", "Same")]);
    expect(names.get("z")).toBe("files/Smith 2020 - Same");
    expect(names.get("a")).toBe("files/Smith 2020 - Same (2)");
  });

  it("5.2a treats names that differ only in case as colliding", () => {
    const names = deriveBundleNames([paper("p1", "Deep Learning"), paper("p2", "deep learning")]);
    expect(names.get("p1")).toBe("files/Smith 2020 - Deep Learning");
    expect(names.get("p2")).toBe("files/Smith 2020 - deep learning (2)");
  });

  it("5.2a treats titles that clean to the same text as colliding", () => {
    const names = deriveBundleNames([paper("p1", "A/B"), paper("p2", "A:B")]);
    expect(names.get("p1")).toBe("files/Smith 2020 - A B");
    expect(names.get("p2")).toBe("files/Smith 2020 - A B (2)");
  });

  it("5.2a does not number equal names that sit in different folders", () => {
    const names = deriveBundleNames([paper("p1", "Same", { folder: "A" }), paper("p2", "Same", { folder: "B" }), paper("p3", "Same")]);
    expect(names.get("p1")).toBe("files/A/Smith 2020 - Same");
    expect(names.get("p2")).toBe("files/B/Smith 2020 - Same");
    expect(names.get("p3")).toBe("files/Smith 2020 - Same");
  });

  it("5.2a cuts to 120 characters before adding the collision suffix", () => {
    const title = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const names = deriveBundleNames([paper("p1", title), paper("p2", title)]);
    const first = names.get("p1")!.split("/").pop()!;
    const second = names.get("p2")!.split("/").pop()!;
    expect(first.length).toBeLessThanOrEqual(120);
    expect(second).toBe(`${first} (2)`);
  });

  it("5.2a returns an empty map for no papers", () => {
    expect(deriveBundleNames([]).size).toBe(0);
  });
});
