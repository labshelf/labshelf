/** Verifies the one citation writer: the project's cite command, the separator before a citation and the merge into an adjacent one. */
import { deriveCiteCommand, placeCitation } from "../../../src/writing/citations/citationWriter";

const apply = (text: string, placed: { from: number; to: number; insert: string }): string => text.slice(0, placed.from) + placed.insert + text.slice(placed.to);

describe("deriveCiteCommand", () => {
  it("takes the parenthetical command the sources use most, then natbib's or biblatex's, else \\cite", () => {
    expect(deriveCiteCommand("latex", ["\\citep{a} \\citet{b} \\citep[p.~2]{c}"])).toBe("\\citep");
    expect(deriveCiteCommand("latex", ["no citations", "\\usepackage[numbers]{natbib}"])).toBe("\\citep");
    expect(deriveCiteCommand("latex", ["\\usepackage[style=apa]{biblatex}"])).toBe("\\autocite");
    expect(deriveCiteCommand("latex", ["% \\citep{a}\n\\cite{b}"])).toBe("\\cite");
    expect(deriveCiteCommand("typst", ["@a"])).toBe("@");
  });
});

describe("placeCitation", () => {
  it("puts a ~ between the previous word and a LaTeX command, a space before a quotation or in Typst", () => {
    const text = "light sails.";
    const at = { from: text.length, to: text.length };
    const placed = placeCitation("latex", text, at, { key: "k" }, { command: "\\citep" });
    expect(apply(text, placed)).toBe("light sails.~\\citep{k}");
    expect(placed.command).toEqual({ start: 13, end: 22 });
    expect(apply(text, placeCitation("latex", text, at, { key: "k", page: 3, quotation: "Q" }))).toBe("light sails. ``Q''~\\cite[p.~3]{k}");
    expect(apply(text, placeCitation("typst", text, at, { key: "k", page: 3 }))).toBe("light sails. @k[p. 3]");
    expect(apply("see ", placeCitation("latex", "see ", { from: 4, to: 4 }, { key: "k" }))).toBe("see \\cite{k}");
  });

  it("merges a page into an adjacent citation of the same key", () => {
    const text = "as shown~\\citep[p.~6]{k}";
    const at = { from: text.length, to: text.length };
    const placed = placeCitation("latex", text, at, { key: "k", page: 1 }, { command: "\\citep" });
    expect(apply(text, placed)).toBe("as shown~\\citep[pp.~1, 6]{k}");
    expect(placed.command).toEqual({ start: 9, end: text.length + 4 });
    expect(apply(text, placeCitation("latex", text, at, { key: "k", page: 6 }))).toBe(text);
    expect(apply("x @k[p. 6] ", placeCitation("typst", "x @k[p. 6] ", { from: 11, to: 11 }, { key: "k", page: 2 }))).toBe("x @k[pp. 2, 6] ");
  });

  it("lists another key in an adjacent LaTeX citation without a page, and keeps separate citations otherwise", () => {
    expect(apply("a~\\citep{x}", placeCitation("latex", "a~\\citep{x}", { from: 11, to: 11 }, { key: "k" }))).toBe("a~\\citep{x, k}");
    expect(apply("a~\\citep{x}", placeCitation("latex", "a~\\citep{x}", { from: 11, to: 11 }, { key: "k", page: 2 }, { command: "\\citep" }))).toBe("a~\\citep{x}~\\citep[p.~2]{k}");
    expect(apply("a~\\citep{k}", placeCitation("latex", "a~\\citep{k}", { from: 11, to: 11 }, { key: "k" }, { merge: false }))).toBe("a~\\citep{k}~\\cite{k}");
  });
});
