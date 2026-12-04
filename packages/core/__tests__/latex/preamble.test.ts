// Tests packageEdit: the one edit that loads the packages an insert needs, with their setup lines, after the preamble's last package.
import { LATEX_PACKAGES, loadedPackages, packageEdit } from "../../src/latex/preamble";

const apply = (text: string, edit: ReturnType<typeof packageEdit>): string => (edit === null || "missing" in edit ? text : text.slice(0, edit.at) + edit.insert + text.slice(edit.at));

describe("packageEdit", () => {
  const doc = "\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nx\n\\end{document}\n";

  it("adds pgfplots with its compat level after the last package", () => {
    expect(apply(doc, packageEdit(doc, [LATEX_PACKAGES.pgfplots]))).toBe("\\documentclass{article}\n\\usepackage{amsmath}\n\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n\\begin{document}\nx\n\\end{document}\n");
  });

  it("adds booktabs for a linked table and nothing when it is loaded, a commented line not counting", () => {
    expect(packageEdit(doc, [LATEX_PACKAGES.booktabs])).toMatchObject({ added: ["booktabs"] });
    expect(packageEdit("\\documentclass{article}\n\\usepackage{amsmath,booktabs}\n\\begin{document}\n", [LATEX_PACKAGES.booktabs])).toBeNull();
    expect(packageEdit("\\documentclass{article}\n% \\usepackage{booktabs}\n\\begin{document}\n", [LATEX_PACKAGES.booktabs])).toMatchObject({ added: ["booktabs"] });
  });

  it("sets listings up so strings show plain spaces", () => {
    expect(apply(doc, packageEdit(doc, [LATEX_PACKAGES.listings]))).toContain("\\usepackage{listings}\n\\lstset{basicstyle=\\ttfamily\\small, columns=fullflexible, showstringspaces=false, breaklines=true}\n");
  });

  it("counts tikz as loaded by pgfplots and names the packages of a file without a preamble", () => {
    expect(packageEdit("\\documentclass{article}\n\\usepackage{pgfplots}\n\\begin{document}\n", [LATEX_PACKAGES.tikz])).toBeNull();
    expect(packageEdit("\\section{Results}\n", [LATEX_PACKAGES.graphicx])).toEqual({ missing: ["graphicx"] });
  });

  it("adds after \\documentclass when there is no package", () => {
    const bare = "\\documentclass{article}\n\\begin{document}\n";
    expect(apply(bare, packageEdit(bare, [LATEX_PACKAGES.graphicx]))).toBe("\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n");
    expect([...loadedPackages("\\usepackage[utf8]{inputenc}\n\\RequirePackage{a, b}")]).toEqual(["inputenc", "a", "b"]);
  });
});
