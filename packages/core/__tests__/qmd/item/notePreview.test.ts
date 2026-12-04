/** Verifies how a note body reads as plain text (title, body, first paragraph) and its Markdown as LaTeX text. */
import { deriveNotePreview, formatMarkdownLatex, formatMarkdownPlain } from "../../../src/qmd/item/notePreview";

describe("deriveNotePreview", () => {
  it("takes the heading's text as the title and the first paragraph that is not a heading", () => {
    const preview = deriveNotePreview("## Small-angle response\n\nThe *torque* is linear\nfor small angles.\n\nLater.");
    expect(preview).toEqual({ title: "Small-angle response", body: "The torque is linear for small angles. Later.", paragraph: "The *torque* is linear for small angles." });
  });

  it("reads display math as Unicode text without its cross-reference id", () => {
    const { body } = deriveNotePreview("Model\n\n$$\nJ\\ddot{\\theta} + c\\dot\\theta = T\n$$ {#eq-polczynski2026magnetic-5}");
    expect(body).toBe("Jθ̈ + cθ̇ = T");
  });

  it("names a note that opens with code or math and has no paragraph", () => {
    expect(deriveNotePreview("```python\nx = 1\n```")).toMatchObject({ title: "x = 1", paragraph: "" });
    expect(deriveNotePreview("$$\n$$").title).toBe("Equation note");
  });
});

describe("formatMarkdownPlain", () => {
  it("drops emphasis, code marks and link targets", () => {
    expect(formatMarkdownPlain("**Bold** and `x` see [the paper](http://a.b)")).toBe("Bold and x see the paper");
  });
});

describe("formatMarkdownLatex", () => {
  it("keeps inline math, turns emphasis into commands and escapes the rest", () => {
    expect(formatMarkdownLatex("A *b* **c** `d_e` $x_1$ 50% [l](u)")).toBe("A \\emph{b} \\textbf{c} \\texttt{d\\_e} $x_1$ 50\\% l");
  });

  // QA 0.0.4 G17 C2: a note's LaTeX came out escaped (`Eq.\textasciitilde{}\textbackslash{}ref\{eq:lin\}`) and printed literally.
  it("passes the note's LaTeX through: commands with their arguments, ~, control symbols and math", () => {
    expect(formatMarkdownLatex("see Eq.~\\ref{eq:lin} and \\cite[p.~2]{k}, 5\\% of a_b & c")).toBe("see Eq.~\\ref{eq:lin} and \\cite[p.~2]{k}, 5\\% of a\\_b \\& c");
    expect(formatMarkdownLatex("\\textbf{bold {x}} then \\(a_1\\), \\[b\\] and $$c_2$$")).toBe("\\textbf{bold {x}} then \\(a_1\\), \\[b\\] and $$c_2$$");
  });
});
