// Pasted labels that clash with the document's, or with each other, get a fresh name, and the paste's references follow.
import { renameClashingLabels } from "../../../src/writing/clipboard/index";

describe("renameClashingLabels in LaTeX", () => {
  it("renames a label the document has, keeping its prefix, and the \\eqref inside the paste follows", () => {
    const pasted = "\\begin{equation}E=mc^2\\label{eq:energy}\\end{equation} by \\eqref{eq:energy}";
    expect(renameClashingLabels(pasted, "x \\label{eq:energy} \\eqref{eq:energy}")).toBe(
      "\\begin{equation}E=mc^2\\label{eq:energy-2}\\end{equation} by \\eqref{eq:energy-2}",
    );
  });

  it("leaves a paste without clashes as it is", () => {
    expect(renameClashingLabels("\\label{a} \\ref{a}", "\\label{b}")).toBe("\\label{a} \\ref{a}");
    expect(renameClashingLabels("no labels here", "\\label{a}")).toBe("no labels here");
  });

  it("takes the first free number", () => {
    expect(renameClashingLabels("\\label{fig:a}", "\\label{fig:a}\\label{fig:a-2}")).toBe("\\label{fig:a-3}");
  });

  it("counts on from a name that already ends in a number", () => {
    expect(renameClashingLabels("\\label{eq:a-2}", "\\label{eq:a}\\label{eq:a-2}")).toBe("\\label{eq:a-3}");
  });

  it("does not pick a name that a later label of the paste uses", () => {
    expect(renameClashingLabels("\\label{a}\\label{a-2}", "\\label{a}")).toBe("\\label{a-3}\\label{a-2}");
  });

  it("renames the second of two equal labels in the paste, and references stay on the first", () => {
    expect(renameClashingLabels("\\label{x} \\label{x} \\ref{x}", "")).toBe("\\label{x} \\label{x-2} \\ref{x}");
  });

  it("updates every reference command, starred forms and comma lists", () => {
    const pasted = "\\label{a}\\label{b} \\ref{a} \\ref*{a} \\cref{a, b,c} \\Cref{b} \\autoref{a} \\pageref{a} \\nameref{a} \\cref*{b}";
    expect(renameClashingLabels(pasted, "\\label{a}\\label{b}")).toBe(
      "\\label{a-2}\\label{b-2} \\ref{a-2} \\ref*{a-2} \\cref{a-2, b-2,c} \\Cref{b-2} \\autoref{a-2} \\pageref{a-2} \\nameref{a-2} \\cref*{b-2}",
    );
  });

  it("does not count a commented label of the document as taken", () => {
    expect(renameClashingLabels("\\label{a}", "% \\label{a}")).toBe("\\label{a}");
  });

  it("keeps a commented label of the paste and renames the live one", () => {
    expect(renameClashingLabels("% \\label{a}\n\\label{a}", "\\label{a}")).toBe("% \\label{a}\n\\label{a-2}");
  });

  it("does not change references in the document, only the returned paste", () => {
    const documentText = "\\label{a} \\ref{a}";
    renameClashingLabels("\\label{a}", documentText);
    expect(documentText).toBe("\\label{a} \\ref{a}");
  });

  it("leaves references to labels it did not rename", () => {
    expect(renameClashingLabels("\\label{a} \\ref{z}", "\\label{a}\\label{z}")).toBe("\\label{a-2} \\ref{z}");
  });
});

describe("renameClashingLabels in Typst", () => {
  it("renames a <label> the document has, and @ references follow", () => {
    expect(renameClashingLabels("$ x $ <eq-a> see @eq-a.", "= A <eq-a>", "typst")).toBe("$ x $ <eq-a-2> see @eq-a-2.");
  });

  it("follows #ref(<label>) and does not count it as a definition", () => {
    expect(renameClashingLabels("<a> #ref(<a>)", "<a>", "typst")).toBe("<a-2> #ref(<a-2>)");
    expect(renameClashingLabels("#ref(<a>)", "<a>", "typst")).toBe("#ref(<a>)");
  });

  it("leaves an e-mail address alone", () => {
    expect(renameClashingLabels("<a> mail me@a.org", "<a>", "typst")).toBe("<a-2> mail me@a.org");
  });
});
