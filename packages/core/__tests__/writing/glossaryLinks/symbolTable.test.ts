import { buildSymbolTable, scanSymbolTables, symbolTableState } from "../../../src/writing/glossaryLinks/symbolTable";
import { deriveListingStyle, loadedLatexPackages } from "../../../src/writing/codeLinks/codeListing";
import type { GlossaryTerm } from "../../../src/glossary/entry";

const entry = (id: string, symbol: string | undefined, definition: string, extra: Partial<GlossaryTerm> = {}): GlossaryTerm => ({
  id, term: id, ...(symbol === undefined ? {} : { symbol }), kind: "symbol", definition, extra: {}, ...extra,
});

const ETA = entry("eta", "\\eta", "learning rate");
const BOLD_X = entry("x", "\\mathbf{x}", "input vector");
const ALPHA = entry("alpha", "\\alpha", "step decay");
const SOURCE = "We set $\\eta$ small. Then $\\mathbf{x}$ is fed in.";
const NONE: ReadonlySet<string> = new Set();

const lines = (text: string): string[] => text.split("\n").map((line) => line.replace(/\r$/, "").trim()).filter((line) => line !== "");
const rowsOf = (text: string): string[] => lines(text).filter((line) => /\$.*\$\s*&/.test(line));

describe("symbol table build", () => {
  it("7.1a builds a tabular of two rows in order of first appearance for three own symbol entries", () => {
    const table = buildSymbolTable([ALPHA, BOLD_X, ETA], [SOURCE], NONE);
    expect(table.style).toBe("tabular");
    expect(table.count).toBe(2);
    const rows = rowsOf(table.text);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("\\eta");
    expect(rows[1]).toContain("\\mathbf{x}");
    expect(table.text).not.toContain("\\alpha");
  });

  it("7.1a writes each row as the symbol in math mode, an ampersand and the definition under a Symbol and Meaning header", () => {
    const table = buildSymbolTable([ETA, BOLD_X], [SOURCE], NONE);
    expect(table.text).toContain("Symbol & Meaning");
    expect(table.text).toContain("$\\eta$ & learning rate");
    expect(table.text).toContain("$\\mathbf{x}$ & input vector");
    expect(table.text).toContain("\\begin{tabular}");
    expect(table.text).toContain("\\end{tabular}");
  });

  it("7.1a orders by first appearance across the concatenated sources, not by entry order", () => {
    const table = buildSymbolTable([ETA, BOLD_X], ["Intro with $\\mathbf{x}$.", "Later $\\eta$."], NONE);
    const rows = rowsOf(table.text);
    expect(rows[0]).toContain("\\mathbf{x}");
    expect(rows[1]).toContain("\\eta");
  });

  it("7.1a leaves out hidden entries, entries without a symbol and symbols only found in comments", () => {
    const hidden = entry("hidden", "\\beta", "hidden one", { hidden: true });
    const noSymbol = entry("plain", undefined, "no symbol here", { kind: "term" });
    const commented = entry("gamma", "\\gamma", "only in a comment");
    const table = buildSymbolTable([hidden, noSymbol, commented, ETA], ["$\\beta$ $\\eta$\n% remember \\gamma here\n"], NONE);
    expect(table.count).toBe(1);
    expect(table.text).toContain("\\eta");
    expect(table.text).not.toContain("\\beta");
    expect(table.text).not.toContain("\\gamma");
    expect(table.text).not.toContain("no symbol here");
  });

  it("7.1a builds an empty count when no symbol occurs in the sources", () => {
    expect(buildSymbolTable([ETA, BOLD_X], ["Nothing mathematical here."], NONE).count).toBe(0);
  });

  it("7.1a wraps the block in the glossary marker comments with a 12 hex hash", () => {
    const table = buildSymbolTable([ETA, BOLD_X], [SOURCE], NONE);
    const all = lines(table.text);
    expect(all[0]).toMatch(/^% labshelf:glossary @[0-9a-f]{12}$/);
    expect(all[all.length - 1]).toBe("% labshelf:end glossary");
  });
});

describe("symbol table styles", () => {
  it("7.1b uses nomenclature lines when nomencl is loaded", () => {
    const table = buildSymbolTable([ETA, BOLD_X], [SOURCE], new Set(["nomencl"]));
    expect(table.style).toBe("nomencl");
    expect(table.count).toBe(2);
    expect(table.text).toContain("\\nomenclature");
    expect(table.text).toContain("\\printnomenclature");
    expect(table.text).not.toContain("\\begin{tabular}");
    const first = lines(table.text).findIndex((line) => line.includes("\\nomenclature"));
    expect(lines(table.text)[first]).toContain("\\eta");
    expect(lines(table.text)[first + 1]).toContain("\\mathbf{x}");
  });

  it("7.1b uses glossary entries when glossaries-extra is loaded", () => {
    const table = buildSymbolTable([ETA, BOLD_X], [SOURCE], new Set(["glossaries-extra"]));
    expect(table.style).toBe("glossaries");
    expect(table.text).toContain("\\newglossaryentry");
    expect(table.text).toContain("\\printglossary[type=symbols]");
    expect(table.text).not.toContain("\\nomenclature");
    expect(table.text).not.toContain("\\begin{tabular}");
  });

  it("7.1b uses glossary entries when glossaries is loaded", () => {
    expect(buildSymbolTable([ETA], [SOURCE], new Set(["glossaries"])).style).toBe("glossaries");
  });

  it("7.1b prefers glossaries over nomencl when both are loaded", () => {
    expect(buildSymbolTable([ETA], [SOURCE], new Set(["nomencl", "glossaries"])).style).toBe("glossaries");
  });

  it("7.1b keeps the tabular when only unrelated packages are loaded", () => {
    expect(buildSymbolTable([ETA], [SOURCE], new Set(["amsmath", "minted"])).style).toBe("tabular");
  });
});

describe("symbol table scan and state", () => {
  const PREFIX = "\\documentclass{article}\n\\begin{document}\nIntro.\n\n";
  const SUFFIX = "\n\nOutro.\n\\end{document}\n";
  const build = (entries: readonly GlossaryTerm[], packages: ReadonlySet<string> = NONE) => buildSymbolTable(entries, [SOURCE], packages);

  it("7.1c scanSymbolTables finds the block between the markers with its stored hash", () => {
    const table = build([ETA, BOLD_X]);
    const doc = PREFIX + table.text + SUFFIX;
    const blocks = scanSymbolTables(doc);
    expect(blocks).toHaveLength(1);
    const [block] = blocks;
    expect(block!.hash).toMatch(/^[0-9a-f]{12}$/);
    expect(table.text).toContain(`@${block!.hash}`);
    expect(block!.from).toBeGreaterThanOrEqual(PREFIX.length);
    expect(block!.to).toBeLessThanOrEqual(PREFIX.length + table.text.length);
    expect(block!.from).toBeLessThan(block!.to);
    expect(block!.body).toContain("$\\eta$ & learning rate");
    expect(doc.slice(block!.from, block!.to)).toContain("$\\mathbf{x}$ & input vector");
  });

  it("7.1c scanSymbolTables finds nothing in a text without markers", () => {
    expect(scanSymbolTables(PREFIX + "$\\eta$ & learning rate" + SUFFIX)).toEqual([]);
  });

  it("7.1c scanSymbolTables finds two blocks in document order", () => {
    const first = build([ETA]).text;
    const second = build([BOLD_X]).text;
    const blocks = scanSymbolTables(`${PREFIX}${first}\n\nMiddle.\n\n${second}${SUFFIX}`);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.to).toBeLessThanOrEqual(blocks[1]!.from);
    expect(blocks[0]!.body).toContain("\\eta");
    expect(blocks[1]!.body).toContain("\\mathbf{x}");
  });

  it("7.1c scanSymbolTables ignores a block whose end marker is missing", () => {
    const table = build([ETA]).text;
    const open = table.replace(/\n?% labshelf:end glossary\s*$/, "\n");
    expect(scanSymbolTables(PREFIX + open + SUFFIX)).toEqual([]);
  });

  it("7.1c a block just built is fresh", () => {
    const table = build([ETA, BOLD_X]);
    const [block] = scanSymbolTables(PREFIX + table.text + SUFFIX);
    expect(symbolTableState(block!, table.text)).toBe("fresh");
  });

  it("7.1c a changed glossary marks an untouched block stale", () => {
    const old = build([ETA, BOLD_X]);
    const changed = build([entry("eta", "\\eta", "step size"), BOLD_X]);
    const [block] = scanSymbolTables(PREFIX + old.text + SUFFIX);
    expect(symbolTableState(block!, changed.text)).toBe("stale");
  });

  it("7.1c a hand-edited block with an unchanged glossary is diverged", () => {
    const old = build([ETA, BOLD_X]);
    const edited = old.text.replace("learning rate", "the rate of learning");
    expect(edited).not.toBe(old.text);
    const [block] = scanSymbolTables(PREFIX + edited + SUFFIX);
    expect(symbolTableState(block!, old.text)).toBe("diverged");
  });

  it("7.1c a hand-edited block with a changed glossary is both", () => {
    const old = build([ETA, BOLD_X]);
    const changed = build([entry("eta", "\\eta", "step size"), BOLD_X]);
    const edited = old.text.replace("input vector", "the input");
    const [block] = scanSymbolTables(PREFIX + edited + SUFFIX);
    expect(symbolTableState(block!, changed.text)).toBe("both");
  });

  it("7.1c a new symbol entry occurring in the sources marks an untouched block stale", () => {
    const old = build([ETA]);
    const grown = build([ETA, BOLD_X]);
    const [block] = scanSymbolTables(PREFIX + old.text + SUFFIX);
    expect(symbolTableState(block!, grown.text)).toBe("stale");
  });

  it("7.1c a whitespace-only edit leaves the block fresh", () => {
    const table = build([ETA, BOLD_X]);
    const spaced = table.text.replace("$\\eta$ & learning rate", "$\\eta$   &   learning   rate");
    expect(spaced).not.toBe(table.text);
    const [block] = scanSymbolTables(PREFIX + spaced + SUFFIX);
    expect(symbolTableState(block!, table.text)).toBe("fresh");
  });

  it("7.1c a changed column spec leaves the block fresh", () => {
    const table = build([ETA, BOLD_X]);
    const respec = table.text.replace(/\\begin\{tabular\}\{[^\n]*\}/, "\\begin{tabular}{lp{6cm}}");
    expect(respec).not.toBe(table.text);
    const [block] = scanSymbolTables(PREFIX + respec + SUFFIX);
    expect(symbolTableState(block!, table.text)).toBe("fresh");
  });

  it("7.1c scans a nomencl block the same way and marks a changed glossary stale", () => {
    const packages = new Set(["nomencl"]);
    const old = build([ETA], packages);
    const changed = build([entry("eta", "\\eta", "step size")], packages);
    const [block] = scanSymbolTables(PREFIX + old.text + SUFFIX);
    expect(symbolTableState(block!, old.text)).toBe("fresh");
    expect(symbolTableState(block!, changed.text)).toBe("stale");
  });
});

describe("loaded LaTeX packages", () => {
  it("7.1d reads \\usepackage with options and a comma list", () => {
    const packages = loadedLatexPackages(["\\usepackage[utf8]{inputenc}\n\\usepackage[opt1,opt2]{amsmath, nomencl}"]);
    expect(packages.has("inputenc")).toBe(true);
    expect(packages.has("amsmath")).toBe(true);
    expect(packages.has("nomencl")).toBe(true);
    expect(packages.size).toBe(3);
  });

  it("7.1d reads \\RequirePackage with and without options", () => {
    const packages = loadedLatexPackages(["\\RequirePackage{glossaries}\n\\RequirePackage[final]{a,b}"]);
    expect([...packages].sort()).toEqual(["a", "b", "glossaries"]);
  });

  it("7.1d joins the packages of every given text", () => {
    const packages = loadedLatexPackages(["\\usepackage{minted}", "\\RequirePackage{listings}", "no packages"]);
    expect([...packages].sort()).toEqual(["listings", "minted"]);
  });

  it("7.1d returns an empty set when no package is loaded", () => {
    expect(loadedLatexPackages(["\\documentclass{article}", ""]).size).toBe(0);
    expect(loadedLatexPackages([]).size).toBe(0);
  });

  it("7.1d keeps deriveListingStyle's result", () => {
    expect(deriveListingStyle(["\\usepackage[cache=false]{minted}"])).toEqual({ style: "minted", needsPackage: false });
    expect(deriveListingStyle(["\\usepackage{listings}"])).toEqual({ style: "listings", needsPackage: false });
    expect(deriveListingStyle(["\\usepackage{amsmath}"])).toEqual({ style: "listings", needsPackage: true });
  });
});
