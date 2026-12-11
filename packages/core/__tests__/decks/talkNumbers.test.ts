// D6: one numbering of a talk's slides, Beamer's frame number. The built case mirrors a real xelatex build (title, \AtBeginSection outline
// frames, a frame with two \pause, a [noframenumbering] frame), whose footers read 1, 2, 3, 3, 3, (3), 4, 5, 6 of 6.
import { appendixRestartLine, hasNoFrameNumbering, numberTalkPages, numberTalkUnits, talkPageLabel, talkPositionLabel } from "../../src/decks/talkNumbers.js";

describe("numberTalkUnits", () => {
  it("counts frames and divider frames, and skips a noframenumbering frame without advancing", () => {
    const got = numberTalkUnits([{ kind: "frame" }, { kind: "section" }, { kind: "frame" }, { kind: "frame", unnumbered: true }, { kind: "section" }, { kind: "frame" }, { kind: "frame" }]);
    expect(got.numbers).toEqual([1, 2, 3, undefined, 4, 5, 6]);
    expect(got.total).toBe(6);
  });

  it("numbers slides the build has not shipped after the last shipped one, so shipped slides keep the PDF's numbers", () => {
    const got = numberTalkUnits([{ kind: "frame" }, { kind: "frame", built: false }, { kind: "section" }, { kind: "frame" }, { kind: "frame", built: false }]);
    expect(got.numbers).toEqual([1, 4, 2, 3, 5]);
    expect(got.total).toBe(5);
  });

  it("counts 1..N in source order without a page map", () => {
    expect(numberTalkUnits([{ kind: "frame" }, { kind: "frame" }, { kind: "frame" }])).toEqual({ numbers: [1, 2, 3], totals: [3, 3, 3], total: 3 });
    expect(numberTalkUnits([])).toEqual({ numbers: [], totals: [], total: 0 });
  });

  it("starts again at a restart (appendixnumberbeamer), each part with its own total", () => {
    const got = numberTalkUnits([{ kind: "frame" }, { kind: "frame" }, { kind: "frame", restart: true }, { kind: "frame" }]);
    expect(got.numbers).toEqual([1, 2, 1, 2]);
    expect(got.totals).toEqual([2, 2, 2, 2]);
    expect(numberTalkUnits([{ kind: "frame" }, { kind: "frame", restart: true }]).totals).toEqual([1, 1]);
    expect(numberTalkUnits([{ kind: "frame" }, { kind: "frame" }, { kind: "frame", restart: true }]).totals).toEqual([2, 2, 1]);
  });
});

describe("numberTalkPages", () => {
  it("gives overlay pages their frame's number and matches the footers of the real build", () => {
    const unitOfPage = ["frame:main.tex:6", "section:main.tex:9", "frame:main.tex:10", "frame:main.tex:10", "frame:main.tex:10", "frame:main.tex:13", "section:main.tex:16", "frame:main.tex:17", "frame:main.tex:21"];
    expect(numberTalkPages(unitOfPage, new Set(["frame:main.tex:13"]))).toEqual({ numberOfPage: [1, 2, 3, 3, 3, 0, 4, 5, 6], totalOfPage: [6, 6, 6, 6, 6, 6, 6, 6, 6], total: 6 });
  });

  it("starts the count again at the appendix restart, each part with its own total", () => {
    const unitOfPage = ["frame:main.tex:4", "frame:main.tex:8", "frame:main.tex:8", "frame:main.tex:14", "frame:main.tex:18"];
    expect(numberTalkPages(unitOfPage, new Set(), "frame:main.tex:14")).toEqual({ numberOfPage: [1, 2, 2, 1, 2], totalOfPage: [2, 2, 2, 2, 2], total: 2 });
    expect(numberTalkPages(unitOfPage.slice(0, 4), new Set(), "frame:main.tex:14").totalOfPage).toEqual([2, 2, 2, 1]);
  });

  it("leaves a page of no unit without a number", () => {
    expect(numberTalkPages(["page:0", "frame:main.tex:4"])).toEqual({ numberOfPage: [0, 1], totalOfPage: [0, 1], total: 1 });
  });
});

describe("reading the source", () => {
  it("finds the noframenumbering option of a frame", () => {
    expect(hasNoFrameNumbering("\\begin{frame}[noframenumbering]{B}\n\\end{frame}")).toBe(true);
    expect(hasNoFrameNumbering("\\begin{frame}<1->[plain, noframenumbering]\n\\end{frame}")).toBe(true);
    expect(hasNoFrameNumbering("\\begin{frame}[plain]{noframenumbering}\n\\end{frame}")).toBe(false);
    expect(hasNoFrameNumbering("\\begin{frame}{A}\n[noframenumbering]\n\\end{frame}")).toBe(false);
  });

  it("restarts at \\appendix only with appendixnumberbeamer", () => {
    expect(appendixRestartLine("\\usepackage{appendixnumberbeamer}\n\\begin{document}\n\\appendix\n")).toBe(3);
    expect(appendixRestartLine("\\begin{document}\n\\appendix\n")).toBeUndefined();
    expect(appendixRestartLine("% \\usepackage{appendixnumberbeamer}\n\\appendix\n")).toBeUndefined();
    expect(appendixRestartLine("\\usepackage{appendixnumberbeamer}\n\\appendixname\n")).toBeUndefined();
  });

  it("words a place the same way everywhere", () => {
    expect(talkPositionLabel(3, 6)).toBe("Slide 3 of 6");
    expect(talkPositionLabel(undefined, 6)).toBe("Unnumbered slide · 6 in all");
  });
});

describe("talkPageLabel", () => {
  const pages = { slideOfPage: [-1, 0, 0, 1, -1], numberOfPage: [1, 2, 2, 0, 0], totalOfPage: [2, 2, 2, 2, 0] };

  it("labels a page by its frame number and part total, an unnumbered frame as such, and a page of no unit by its page", () => {
    expect(talkPageLabel(0, 5, pages)).toBe("Slide 1 of 2 · page 1 of 5");
    expect(talkPageLabel(2, 5, pages)).toBe("Slide 2 of 2 · page 3 of 5");
    expect(talkPageLabel(3, 5, pages)).toBe("Unnumbered slide · 2 in all · page 4 of 5");
    expect(talkPageLabel(4, 5, pages)).toBe("Page 5 of 5");
  });

  it("labels every page by its page without numbers", () => {
    expect(talkPageLabel(1, 5, { slideOfPage: pages.slideOfPage })).toBe("Page 2 of 5");
    expect(talkPageLabel(1, 5, null)).toBe("Page 2 of 5");
  });
});
