import { htmlToMarkdown } from "../../../src/migration/formats/htmlToMarkdown.js";

describe("htmlToMarkdown", () => {
  it("1.3d writes headings as # marks", () => {
    expect(htmlToMarkdown("<h1>Title</h1><h3>Sub</h3>")).toBe("# Title\n\n### Sub");
  });

  it("1.3d writes strong, em and code inline", () => {
    expect(htmlToMarkdown("<p>Hello <strong>bold</strong> <b>b2</b> <em>it</em> <i>i2</i> <code>x</code></p>"))
      .toBe("Hello **bold** **b2** *it* *i2* `x`");
  });

  it("1.3d writes links, using angle brackets when the text equals the href and plain text without href", () => {
    expect(htmlToMarkdown('<p><a href="https://a.org">site</a></p>')).toBe("[site](https://a.org)");
    expect(htmlToMarkdown('<p><a href="https://a.org">https://a.org</a></p>')).toBe("<https://a.org>");
    expect(htmlToMarkdown("<p><a>just text</a></p>")).toBe("just text");
  });

  it("1.3d writes br as a backslash and a newline", () => {
    expect(htmlToMarkdown("<p>a<br>b</p>")).toBe("a\\\nb");
  });

  it("1.3d indents nested bullet lists by two spaces", () => {
    expect(htmlToMarkdown("<ul><li>one<ul><li>nested</li></ul></li><li>two</li></ul>")).toBe("- one\n  - nested\n- two");
  });

  it("1.3d numbers ordered lists from the start attribute and indents nested items by three spaces", () => {
    expect(htmlToMarkdown('<ol start="3"><li>a</li><li>b<ol><li>x</li></ol></li></ol>')).toBe("3. a\n4. b\n   1. x");
    expect(htmlToMarkdown("<ol><li>a</li><li>b</li></ol>")).toBe("1. a\n2. b");
  });

  it("1.3d prefixes every blockquote line with > and uses a bare > on blank lines", () => {
    expect(htmlToMarkdown("<blockquote><p>q1</p><p>q2</p></blockquote>")).toBe("> q1\n>\n> q2");
  });

  it("1.3d writes pre as a fenced block with entities decoded and no escaping", () => {
    expect(htmlToMarkdown("<pre>a &lt; b_c\n  *d*</pre>")).toBe("```\na < b_c\n  *d*\n```");
  });

  it("1.3d writes hr as a rule between blocks", () => {
    expect(htmlToMarkdown("<p>a</p><hr><p>b</p>")).toBe("a\n\n---\n\nb");
  });

  it("1.3d treats Zotero's div wrapper as a container", () => {
    expect(htmlToMarkdown('<div data-schema-version="9"><p>Note text</p><p>Second</p></div>')).toBe("Note text\n\nSecond");
  });

  it("1.3d writes a div without blocks as a paragraph", () => {
    expect(htmlToMarkdown("<div>one</div><div>two</div>")).toBe("one\n\ntwo");
  });

  it("1.3d separates blocks by exactly one blank line", () => {
    expect(htmlToMarkdown("<p>a</p>\n\n\n<ul><li>x</li></ul>\n<pre>c</pre>")).toBe("a\n\n- x\n\n```\nc\n```");
  });

  it("1.3d trims the output and leaves no trailing newline or trailing spaces", () => {
    const out = htmlToMarkdown("\n  <p>  a  </p>\n<p>b <br> c </p>  \n");
    expect(out).toBe(out.trim());
    expect(out.split("\n").every((line) => line === line.trimEnd())).toBe(true);
    expect(out.startsWith("a")).toBe(true);
  });

  it("1.3d collapses whitespace runs in text to one space", () => {
    expect(htmlToMarkdown("<p>a   \n  b\t c</p>")).toBe("a b c");
  });

  it("1.3d keeps the text of unknown tags and of sup, sub, span and u", () => {
    expect(htmlToMarkdown("<p>x <foo>kept</foo> <span>y</span> <u>z</u> E=mc<sup>2</sup> H<sub>2</sub>O</p>"))
      .toBe("x kept y z E=mc2 H2O");
  });

  it("1.3d writes an img as its alt text, or nothing without one", () => {
    expect(htmlToMarkdown('<p>a<img src="x.png" alt="pic">b</p>')).toBe("apicb");
    expect(htmlToMarkdown('<p>a<img src="x.png">b</p>')).toBe("ab");
  });

  it("1.3d writes nothing for empty inline wrappers", () => {
    expect(htmlToMarkdown("<p>a<strong></strong><em></em><code></code>b</p>")).toBe("ab");
  });

  it("1.3e writes a simple table as a pipe table with a separator row and escaped pipes", () => {
    expect(htmlToMarkdown("<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x|y</td></tr></table>"))
      .toBe("| A | B |\n| --- | --- |\n| 1 | x\\|y |");
  });

  it("1.3e uses the first td row as the header when there are no th cells", () => {
    expect(htmlToMarkdown("<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>"))
      .toBe("| A | B |\n| --- | --- |\n| 1 | 2 |");
  });

  it("1.3e writes a table with colspan as one line of cells per row", () => {
    const out = htmlToMarkdown('<table><tr><td colspan="2">Wide</td></tr><tr><td>a</td><td>b</td></tr></table>');
    expect(out).not.toContain("---");
    expect(out.split("\n").filter((l) => l.trim() !== "")).toEqual(["Wide", "a — b"]);
  });

  it("1.3e writes a table whose rows differ in cell count as lines of cells", () => {
    const out = htmlToMarkdown("<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>");
    expect(out).not.toContain("|");
    expect(out.split("\n").filter((l) => l.trim() !== "")).toEqual(["a — b", "c"]);
  });

  it("1.3e drops script and style elements with their content", () => {
    expect(htmlToMarkdown("<p>a</p><script>alert(1)</script><style>p { color: red }</style><p>b</p>")).toBe("a\n\nb");
  });

  it("1.3e drops comments", () => {
    expect(htmlToMarkdown("<p>a<!-- hidden --> b</p>")).toBe("a b");
  });

  it("1.3e decodes named and numeric entities", () => {
    expect(htmlToMarkdown("<p>&amp; &lt; &gt; &quot; &#39; &apos; &#65; &#x42;</p>")).toBe("& < > \" ' ' A B");
  });

  it("1.3e turns &nbsp; into a space", () => {
    expect(htmlToMarkdown("<p>x&nbsp;y</p>")).toBe("x y");
  });

  it("1.3e escapes backslash, backtick, asterisk, underscore and square brackets in text", () => {
    expect(htmlToMarkdown("<p>a_b *c* [d] `e` \\f</p>")).toBe("a\\_b \\*c\\* \\[d\\] \\`e\\` \\\\f");
  });
});
