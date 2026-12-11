// The starter source of a new LaTeX or Typst talk or poster, marked with a `labshelf: talk|poster` comment so it is recognised whatever it imports.
import { listDeckSizePresets, type DeckKind, type DeckSize } from "./deckSizes.js";
import type { SourceDeckFormat } from "./sourceDecks.js";
import { escapeLatexText } from "../latex/index.js";

/** The LaTeX poster sizes a new tikzposter offers: the A series, portrait or landscape. */
export const LATEX_POSTER_PAPERS = ["a0", "a1", "a2"] as const;
export type LatexPosterPaper = (typeof LATEX_POSTER_PAPERS)[number];

/** How a new source talk or poster is shaped: a talk's aspect ratio, or a poster's size (a DeckSize for Typst, an A paper and orientation for LaTeX). */
export type SourceDeckShape =
  | { kind: "talk"; aspect: "16:9" | "4:3" }
  | { kind: "poster"; size: DeckSize; paper?: LatexPosterPaper; landscape?: boolean };

// fontspec under XeLaTeX and LuaLaTeX (unicode fonts), inputenc and T1 fontenc under pdflatex, with Greek letters through textgreek when installed.
// The amsmath line follows the conditional, so a style block added after the last \usepackage lands outside it.
const LATEX_ENGINE_PACKAGES = `\\iftutex
  \\usepackage{fontspec}
\\else
  \\usepackage[utf8]{inputenc}
  \\usepackage[T1]{fontenc}
  \\IfFileExists{textgreek.sty}{\\usepackage{textgreek}}{}
\\fi`;

const escapeTypst = (text: string): string => text.replace(/[\\#*_`$<>@\[\]]/g, (ch) => `\\${ch}`);

function latexTalk(title: string, aspect: "16:9" | "4:3", blank = false): string {
  return `% labshelf: talk
\\documentclass[aspectratio=${aspect === "16:9" ? "169" : "43"}]{beamer}
\\usetheme{default}
\\setbeamertemplate{navigation symbols}{}
${LATEX_ENGINE_PACKAGES}
\\usepackage{amsmath,amssymb,graphicx}

\\title{${escapeLatexText(title)}}
\\author{}
\\date{\\today}

\\begin{document}

\\begin{frame}
  \\titlepage
  \\note{Greet the audience and say the problem in one sentence.}
\\end{frame}
${blank ? "" : LATEX_TALK_FRAMES}
\\end{document}
`;
}

const LATEX_TALK_FRAMES = `
\\begin{frame}{Motivation}
  \\begin{itemize}
    \\item First point
    \\item Second point
  \\end{itemize}
  \\note{Speaker notes for this slide: only you see them in the presenter view.}
\\end{frame}

\\begin{frame}{Results}
  \\begin{columns}
    \\column{0.5\\textwidth}
      A figure goes here.
    \\column{0.5\\textwidth}
      \\[ e^{i\\pi} + 1 = 0 \\]
  \\end{columns}
\\end{frame}

\\begin{frame}{Conclusion}
  Thank you!
\\end{frame}
`;

const PAPER_MM: Record<LatexPosterPaper, [number, number]> = { a0: [841, 1189], a1: [594, 841], a2: [420, 594] };

/** The font options of the tikzposter class with the \normalsize each sets, in points. The class does not scale type with the paper. */
const TIKZPOSTER_FONT_OPTIONS: ReadonlyArray<readonly [option: number, normal: number]> = [[12, 12], [14, 14.4], [17, 17.28], [20, 20.74], [25, 24.88]];
/** The sizes the 25pt option sets (font size and line skip in points), which is what the class writes for an A0 poster. */
const TIKZPOSTER_25PT_SIZES: ReadonlyArray<readonly [command: string, size: number, skip: number]> = [
  ["tiny", 12, 14], ["scriptsize", 14.4, 18], ["footnotesize", 17.28, 22], ["small", 20.74, 25], ["normalsize", 24.88, 30],
  ["large", 29.86, 37], ["Large", 35.83, 45], ["LARGE", 43, 54], ["huge", 51.6, 64], ["Huge", 61.92, 77],
];
/** An option is used when its \normalsize is within this share of the wanted one; otherwise the sizes are written out. */
const FONT_OPTION_TOLERANCE = 0.1;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** The type of a tikzposter: the 25pt sizes of an A0 scaled by the paper's side over A0's and by the type scale, as the nearest class option, or with every size written in the preamble when no option is close. */
export function tikzposterType(paper: LatexPosterPaper, typeScale: number): { option: number; lines: string[] } {
  const factor = (PAPER_MM[paper][0] / PAPER_MM.a0[0]) * typeScale;
  const wanted = 24.88 * factor;
  const [option, normal] = TIKZPOSTER_FONT_OPTIONS.reduce((best, entry) => (Math.abs(entry[1] - wanted) < Math.abs(best[1] - wanted) ? entry : best));
  if (Math.abs(normal / wanted - 1) <= FONT_OPTION_TOLERANCE) {
    // The 12pt option stops at 24.88pt for both \huge and \Huge, which would set the title no larger than the authors.
    return { option, lines: option === 12 ? ["% The 12pt option sets \\Huge no larger than \\huge: one step more, so the title stands above the authors.", "\\renewcommand{\\Huge}{\\fontsize{29.86}{36}\\selectfont}"] : [] };
  }
  const scale = round2(factor);
  return {
    option: 25,
    lines: [
      `% Type: the sizes of the 25pt option times ${scale} (tikzposter has no class option of this size).`,
      ...TIKZPOSTER_25PT_SIZES.map(([command, size, skip]) => `\\renewcommand{\\${command}}{\\fontsize{${round2(size * scale)}}{${round2(skip * scale)}}\\selectfont}`),
      "\\normalsize",
    ],
  };
}

/** The lines of a new tikzposter up to \begin{document}: type sized for the paper, no class watermark, and a title that wraps in a band as wide as the page allows. */
function tikzposterPreamble(title: string, paper: LatexPosterPaper, landscape: boolean, typeScale: number, author: string, institute: string): string {
  const type = tikzposterType(paper, typeScale);
  return `% labshelf: poster
\\documentclass[${type.option}pt, ${paper}paper, ${landscape ? "landscape" : "portrait"}]{tikzposter}
${LATEX_ENGINE_PACKAGES}
\\usepackage{amsmath,amssymb,graphicx}
\\usetheme{Default}
\\tikzposterlatexaffectionproofoff
${type.lines.map((line) => `${line}\n`).join("")}% The class sets the title on one line in a band 600 mm wide: let a long title wrap, in a band that follows the page.
\\makeatletter
\\renewcommand{\\title}[1]{\\gdef\\@title{#1}}
\\makeatother
\\usetitlestyle[width=0.72\\textwidth]{Default}

\\title{${escapeLatexText(title)}}
\\author{${author}}
\\institute{${institute}}

\\begin{document}
\\maketitle
`;
}

function latexPoster(title: string, paper: LatexPosterPaper, landscape: boolean): string {
  return `${tikzposterPreamble(title, paper, landscape, 1, "", "")}
\\begin{columns}
  \\column{0.5}
  \\block{Introduction}{
    What the problem is and why it matters.
  }
  \\block{Method}{
    \\[ \\min_{x} \\|Ax - b\\|_2^2 \\]
  }

  \\column{0.5}
  \\block{Results}{
    A figure goes here.
  }
  \\block{Conclusion}{
    The main take-away in one sentence.
  }
\\end{columns}

\\end{document}
`;
}

function typstTalk(title: string, aspect: "16:9" | "4:3", blank = false): string {
  const [width, height] = aspect === "16:9" ? ["254mm", "142.88mm"] : ["254mm", "190.5mm"];
  return `// labshelf: talk
// One slide per level-2 heading${blank ? "" : " (== Title)"}. Speaker notes go in #speaker-note[...]: the presenter view shows them.
#let speaker-note(body) = none

#set page(width: ${width}, height: ${height}, margin: (x: 1.6cm, y: 1.2cm), numbering: "1", number-align: right + bottom)
#set text(size: 20pt)
#show heading.where(level: 2): it => {
  pagebreak(weak: true)
  block(below: 1em, text(size: 28pt, weight: "bold", it.body))
}

#align(center + horizon)[
  #text(size: 36pt, weight: "bold")[${escapeTypst(title)}]

  #datetime.today().display()
]
#speaker-note[Greet the audience and say the problem in one sentence.]
${blank ? "" : TYPST_TALK_SLIDES}`;
}

const TYPST_TALK_SLIDES = `
== Motivation
- First point
- Second point
#speaker-note[Speaker notes for this slide: only you see them in the presenter view.]

== Results
#grid(columns: (1fr, 1fr), gutter: 1cm,
  [A figure goes here.],
  [$ e^(i pi) + 1 = 0 $],
)

== Conclusion
Thank you!
`;

const typstLength = (size: DeckSize, side: number): string => `${side}${size.unit === "in" ? "in" : "mm"}`;

function typstPoster(title: string, size: DeckSize): string {
  return `// labshelf: poster
#set page(width: ${typstLength(size, size.w)}, height: ${typstLength(size, size.h)}, margin: 3cm)
#set text(size: 32pt)
#show heading.where(level: 1): it => block(below: 0.6em, text(size: 54pt, fill: rgb("#1f5673"), it.body))

#align(center)[
  #text(size: 96pt, weight: "bold")[${escapeTypst(title)}]
]
#v(2cm)

#columns(2, gutter: 3cm)[
  = Introduction
  What the problem is and why it matters.

  = Method
  $ min_x norm(A x - b)_2^2 $

  #colbreak()

  = Results
  A figure goes here.

  = Conclusion
  The main take-away in one sentence.
]
`;
}

/** The sections of a new LaTeX or Typst poster: the column ratios, the type scale (LaTeX scales its type sizes by it, Typst its base text size) and each section in order; `id` is its section template, which picks the LaTeX placeholder. */
export interface SourcePosterLayout { columns: number[]; typeScale: number; sections: Array<{ id?: string; title: string; text: string; column: number; takeaway?: boolean }> }

const columnFraction = (ratio: number, sum: number): string => String(Math.round((ratio / sum) * 100) / 100);

// A framed empty box, so a new poster builds before it has a figure file.
const LATEX_FIGURE_PLACEHOLDER = ["\\begin{center}", "  \\fbox{\\parbox[c][0.5\\linewidth][c]{0.8\\linewidth}{\\centering Figure}}", "\\end{center}"];

/** What follows a section template's sentence in a new LaTeX poster, by template id: a sentence or two more on what goes there, a short list for Methods and the figure box. */
const LATEX_SECTION_PLACEHOLDERS: Record<string, string[]> = {
  introduction: ["Say what was unknown before this work, and state the question you answer in one sentence."],
  methods: ["\\begin{itemize}", "  \\item The data or the sample you worked with", "  \\item The procedure or the model", "  \\item How you measured the result", "\\end{itemize}"],
  results: ["Lead with the strongest result and give its size and its uncertainty. A figure or a small table says it better than a paragraph."],
  conclusion: ["Answer the question of the introduction, and say what a reader should do with it."],
  references: ["Three or four entries in a short form are enough: first author, journal and year."],
  acknowledgements: ["Name the grants by their numbers, as the funders ask."],
  contact: ["A QR code to the paper or to the code works well here."],
  "key-figure": ["Replace the box with it, as wide as the column.", ...LATEX_FIGURE_PLACEHOLDER],
};

function latexSection(section: SourcePosterLayout["sections"][number]): string {
  if (section.takeaway === true) return `  \\block{}{\\Huge ${escapeLatexText(section.text)}}`;
  const lines = [escapeLatexText(section.text), ...(LATEX_SECTION_PLACEHOLDERS[section.id ?? ""] ?? [])];
  return `  \\block{${escapeLatexText(section.title)}}{\n${lines.map((line) => `    ${line}`).join("\n")}\n  }`;
}

function latexLayoutPoster(title: string, paper: LatexPosterPaper, landscape: boolean, layout: SourcePosterLayout): string {
  const sum = layout.columns.reduce((total, ratio) => total + ratio, 0);
  const columns = layout.columns.map((ratio, column) => [
    `  \\column{${columnFraction(ratio, sum)}}`,
    ...layout.sections.filter((section) => section.column === column).map(latexSection),
  ].join("\n"));
  return `${tikzposterPreamble(title, paper, landscape, layout.typeScale, "Author names", "Institution")}
\\begin{columns}
${columns.join("\n\n")}
\\end{columns}

\\end{document}
`;
}

const typstPt = (value: number): string => `${Math.round(value * 100) / 100}pt`;

function typstLayoutPoster(title: string, size: DeckSize, layout: SourcePosterLayout): string {
  const ratios = layout.columns.map((ratio) => `${ratio}fr`);
  const cells = layout.columns.map((_, column) => {
    const parts = layout.sections.filter((section) => section.column === column).map((section) => (section.takeaway === true
      ? `    #text(size: 72pt, weight: "bold")[${escapeTypst(section.text)}]`
      : `    = ${escapeTypst(section.title)}\n    ${escapeTypst(section.text)}`));
    return `  [\n${parts.join("\n\n")}\n  ],`;
  });
  return `// labshelf: poster
#set page(width: ${typstLength(size, size.w)}, height: ${typstLength(size, size.h)}, margin: 3cm)
#set text(size: ${typstPt(32 * layout.typeScale)})
#show heading.where(level: 1): it => block(below: 0.6em, text(size: 54pt, fill: rgb("#1f5673"), it.body))

#align(center)[
  #text(size: 96pt, weight: "bold")[${escapeTypst(title)}]
]
#v(2cm)

#grid(columns: (${ratios.join(", ")}${ratios.length === 1 ? "," : ""}), gutter: 3cm,
${cells.join("\n")}
)
`;
}

/** The source of a new tikzposter (one \column per layout column, its sections as blocks) or Typst poster (a grid of the columns) laid out as given. */
export function scaffoldSourcePoster(format: SourceDeckFormat, title: string, shape: Extract<SourceDeckShape, { kind: "poster" }>, layout: SourcePosterLayout): string {
  return format === "latex" ? latexLayoutPoster(title, shape.paper ?? "a0", shape.landscape === true, layout) : typstLayoutPoster(title, shape.size, layout);
}

/** The starter source of a new talk with the title slide only. */
export function scaffoldBlankSourceTalk(format: SourceDeckFormat, title: string, aspect: "16:9" | "4:3"): string {
  return format === "latex" ? latexTalk(title, aspect, true) : typstTalk(title, aspect, true);
}

/** The starter source of a new talk (Beamer or a self-contained Typst page setup) or poster (tikzposter or a Typst page of the size). */
export function scaffoldSourceDeck(format: SourceDeckFormat, title: string, shape: SourceDeckShape): string {
  if (shape.kind === "talk") return format === "latex" ? latexTalk(title, shape.aspect) : typstTalk(title, shape.aspect);
  return format === "latex" ? latexPoster(title, shape.paper ?? "a0", shape.landscape === true) : typstPoster(title, shape.size);
}

/** One size a new source talk or poster can take, as a picker shows it. */
export interface SourceDeckShapeChoice { label: string; description?: string; shape: SourceDeckShape }

/** The sizes a new source talk or poster offers: 16:9 and 4:3 for talks, the A papers either way for tikzposter, the poster presets for Typst. */
export function listSourceDeckShapes(kind: DeckKind, format: SourceDeckFormat): SourceDeckShapeChoice[] {
  if (kind === "talk") return (["16:9", "4:3"] as const).map((aspect) => ({ label: aspect, shape: { kind: "talk", aspect } }));
  if (format === "latex") {
    return LATEX_POSTER_PAPERS.flatMap((paper) => [false, true].map((landscape): SourceDeckShapeChoice => {
      const [w, h] = PAPER_MM[paper];
      const size: DeckSize = { w: landscape ? h : w, h: landscape ? w : h, unit: "mm" };
      return { label: `${paper.toUpperCase()} ${landscape ? "landscape" : "portrait"}`, description: `${size.w} × ${size.h} mm`, shape: { kind: "poster", size, paper, landscape } };
    }));
  }
  return listDeckSizePresets("poster").map((preset) => ({ label: preset.label, shape: { kind: "poster", size: preset.size } }));
}
