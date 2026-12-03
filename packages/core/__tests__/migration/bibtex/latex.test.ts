/** Verifies decodeLatex: accent commands in their three bracing forms, special letters, escapes, dashes, quotes, text commands, brace removal and normalisation. */
import { decodeLatex } from "../../../src/migration/bibtex/latex";

describe("decodeLatex", () => {
  it("1.2a turns {\\\"o}, \\'{e}, \\c{c}, {\\ss}, \\& and -- into ö, é, ç, ß, & and –", () => {
    expect(decodeLatex('M{\\"o}ller')).toBe("Möller");
    expect(decodeLatex("caf\\'{e}")).toBe("café");
    expect(decodeLatex("fran\\c{c}ais")).toBe("français");
    expect(decodeLatex("Stra{\\ss}e")).toBe("Straße");
    expect(decodeLatex("Smith \\& Wesson")).toBe("Smith & Wesson");
    expect(decodeLatex("pages 10--20")).toBe("pages 10–20");
  });

  it("1.2a drops the remaining braces", () => {
    expect(decodeLatex("Attention {Is} {All} You Need")).toBe("Attention Is All You Need");
  });

  it("1.2a reads an accent with a braced argument, a bare argument and an outer brace group alike", () => {
    expect(decodeLatex("{\\'e}")).toBe("é");
    expect(decodeLatex("\\'{e}")).toBe("é");
    expect(decodeLatex("\\'e")).toBe("é");
    expect(decodeLatex("{\\'{e}}")).toBe("é");
  });

  it("1.2a decodes each accent command", () => {
    expect(decodeLatex("\\`a")).toBe("à");
    expect(decodeLatex("\\^o")).toBe("ô");
    expect(decodeLatex("\\~n")).toBe("ñ");
    expect(decodeLatex("\\=a")).toBe("ā");
    expect(decodeLatex("\\.z")).toBe("ż");
    expect(decodeLatex("\\u{g}")).toBe("ğ");
    expect(decodeLatex("\\v{s}")).toBe("š");
    expect(decodeLatex("\\H{o}")).toBe("ő");
    expect(decodeLatex("\\k{a}")).toBe("ą");
    expect(decodeLatex("\\r{a}")).toBe("å");
  });

  it("1.2a reads \\i and \\j as dotless letters inside an accent", () => {
    expect(decodeLatex("\\'{\\i}")).toBe("í");
    expect(decodeLatex("{\\^\\i}")).toBe("î");
    expect(decodeLatex("\\^{\\j}")).toBe("ĵ");
  });

  it("1.2a decodes the special letters", () => {
    expect(decodeLatex("{\\aa}{\\AA}{\\ae}{\\AE}{\\oe}{\\OE}{\\o}{\\O}{\\l}{\\L}")).toBe("åÅæÆœŒøØłŁ");
  });

  it("1.2a decodes the escaped characters", () => {
    expect(decodeLatex("\\% \\$ \\# \\_ \\{ \\}")).toBe("% $ # _ { }");
  });

  it("1.2a turns --- into an em dash and ``x'' into curly quotes", () => {
    expect(decodeLatex("wait---what")).toBe("wait—what");
    expect(decodeLatex("a ``quoted'' word")).toBe("a “quoted” word");
  });

  it("1.2a unwraps text-formatting commands", () => {
    expect(decodeLatex("\\textit{a} \\emph{b} \\textbf{c} \\textsc{d} \\texttt{e} \\mkbibquote{f}")).toBe("a b c d e f");
  });

  it("1.2a turns ~ into a space and collapses and trims whitespace", () => {
    expect(decodeLatex("  Dr.~Who \n  and   friends  ")).toBe("Dr. Who and friends");
  });

  it("1.2a keeps math between dollars with its dollars", () => {
    expect(decodeLatex("the $x_1$ term")).toBe("the $x_1$ term");
  });

  it("1.2a keeps the argument of an unknown command and drops its name", () => {
    expect(decodeLatex("\\foo{bar} baz")).toBe("bar baz");
  });

  it("1.2a returns NFC-normalised text", () => {
    expect(decodeLatex("caf\\'e")).toBe("caf\u00e9");
    expect(decodeLatex("cafe\u0301")).toBe("caf\u00e9");
  });

  it("1.2a leaves plain text and the empty string unchanged", () => {
    expect(decodeLatex("Plain title")).toBe("Plain title");
    expect(decodeLatex("")).toBe("");
  });
});
