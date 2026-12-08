import { markdownToClipboardHtml } from "../../src/qmd/clipboardHtml.js";

describe("markdownToClipboardHtml", () => {
  it("writes headings without their attributes, paragraphs and marks", () => {
    expect(markdownToClipboardHtml("## Results {#sec-r}\n\nA *b* **c** `d`")).toBe("<h2>Results</h2><p>A <em>b</em> <strong>c</strong> <code>d</code></p>");
  });
  it("writes lists, numbered ones from their start", () => {
    expect(markdownToClipboardHtml("- a\n- b\n\n3. c")).toBe("<ul><li><p>a</p></li><li><p>b</p></li></ul><ol start=\"3\"><li><p>c</p></li></ol>");
  });
  it("writes a table with its header row", () => {
    expect(markdownToClipboardHtml("| a | b |\n|---|---|\n| 1 | 2 |")).toBe("<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>");
  });
  it("writes a paper link as its text, other links as anchors, citations and references as their source", () => {
    expect(markdownToClipboardHtml("[k, p. 3](labshelf:k#p3) [site](https://x.org) [@a; @b] @eq-x"))
      .toBe("<p>k, p. 3 <a href=\"https://x.org\">site</a> [@a; @b] @eq-x</p>");
  });
  it("writes a quote as a blockquote and an image with its note-relative path", () => {
    expect(markdownToClipboardHtml("> said\n> this\n\n![A plot](assets/p.png)")).toBe("<blockquote><p>said\nthis</p></blockquote><p><img src=\"assets/p.png\" alt=\"A plot\"></p>");
  });
  it("writes math as MathML through the converter, else as its TeX in code", () => {
    const mathml = (tex: string, display: boolean) => `<math${display ? " display=\"block\"" : ""}>${tex}</math>`;
    expect(markdownToClipboardHtml("$a$\n\n$$\nb\n$$ {#eq-b}", { mathml })).toBe("<p><math>a</math></p><p><math display=\"block\">b</math></p>");
    expect(markdownToClipboardHtml("$a<b$")).toBe("<p><code>$a&lt;b$</code></p>");
  });
});
