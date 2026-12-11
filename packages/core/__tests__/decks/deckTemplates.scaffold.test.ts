/** @jest-environment jsdom */
// Pins scaffoldDeckFromTemplate for HTML, LaTeX and Typst decks: the files written and the sizes chosen.
// These tests run Typst decks, which are off in the product.
jest.mock("../../src/decks/typstDecks", () => ({ TYPST_DECKS_ENABLED: true }));
import { scaffoldDeck } from "../../src/decks/deckProject.js";
import { type DeckSize } from "../../src/decks/deckSizes.js";
import { readPosterSettings } from "../../src/decks/posterSections.js";
import { scaffoldSourceDeck } from "../../src/decks/sourceDeckScaffold.js";
import { detectSourceDeckKind, sourceDeckMainFile } from "../../src/decks/sourceDecks.js";
import { readSourceDeckStyle } from "../../src/decks/deckStyleSource.js";
import { readSourceDeckBlocks } from "../../src/decks/sourceDeckBlocks.js";
import { readSourcePosterLayout } from "../../src/decks/sourceDeckPoster.js";
import { POSTER_SECTION_TEMPLATES, listDeckTemplates, listTemplateSizes, type DeckTemplateChoice } from "../../src/decks/deckTemplates.js";
import { A0, A0_LANDSCAPE, FOREST, NAME, TALK_16_9, TALK_4_3, TITLE, choice, columnOf, count, fileText, files, htmlDeck, sectionChunks, sizeOfDeck, validate } from "./deckTemplatesHarness.js";

describe("scaffoldDeckFromTemplate: HTML", () => {
  it("5.1b writes deck.html then theme.css", () => {
    expect(files(choice("talk", "html", "blank")).map((f) => f.path)).toEqual(["deck.html", "theme.css"]);
  });

  it("5.1b makes a Blank talk equal to scaffoldDeck byte for byte", () => {
    const expected = scaffoldDeck("talk", NAME, TALK_16_9, TITLE);
    expect(htmlDeck(choice("talk", "html", "blank"))).toEqual(expected);
  });

  it("5.1b makes a Generic poster equal to scaffoldDeck byte for byte", () => {
    expect(htmlDeck(choice("poster", "html", "generic"))).toEqual(scaffoldDeck("poster", NAME, A0, TITLE));
  });

  it("5.1b keeps the scaffoldDeck equality at another size", () => {
    const size: DeckSize = { w: 48, h: 36, unit: "in" };
    expect(htmlDeck(choice("poster", "html", "generic", { size }))).toEqual(scaffoldDeck("poster", NAME, size, TITLE));
  });

  it("5.1b shows the typed title, not the folder name, as the title and h1 of every HTML template", () => {
    const title = "Phase-controlled pendulums: stability under self-referential forcing (θ̈ + γθ̇ = F(θ)) <Ω> & 🎯";
    const escaped = "Phase-controlled pendulums: stability under self-referential forcing (θ̈ + γθ̇ = F(θ)) &lt;Ω&gt; &amp; 🎯";
    for (const [kind, template] of [["talk", "blank"], ["talk", "generic"], ["poster", "blank"], ["poster", "generic"], ["poster", "better-poster"], ["poster", "billboard"]] as const) {
      const { html } = htmlDeck(choice(kind, "html", template, { title }), "phase-controlled-pendulums-stability-und");
      expect(html).toContain(`<title>${escaped}</title>`);
      expect(html).toContain(`<h1>${escaped}</h1>`);
      expect(html).not.toContain("phase-controlled-pendulums-stability-und");
    }
  });

  it("5.1b adds three slides to a Generic talk, each with a heading, a text block and empty notes", () => {
    const { html } = htmlDeck(choice("talk", "html", "generic"));
    expect(count(html, "<section data-slide>")).toBe(4);
    expect(count(html, "<aside data-notes></aside>")).toBe(4);
    const ids = [...html.matchAll(/data-block="([^"]+)"/g)].map((m) => m[1]!);
    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(ids.length);
    const blank = htmlDeck(choice("talk", "html", "blank")).html;
    expect(count(blank, "<section data-slide>")).toBe(1);
  });

  it("5.1b gives Better Poster columns 1 2 1 in the Poster Settings, reflowed to the header fraction", () => {
    const { html, theme } = htmlDeck(choice("poster", "html", "better-poster"));
    const { width, height } = sizeOfDeck(html);
    const settings = readPosterSettings(theme, width, height);
    expect(settings.columns).toEqual([1, 2, 1]);
    expect(settings.headerHeight).toBeCloseTo(0.08 * height, 1);
    expect(settings.typeScale).toBe(readPosterSettings("", width, height).typeScale);
  });

  it("5.1b puts the Better Poster takeaway in column 1 without a heading, with one theme rule", () => {
    const { html, theme } = htmlDeck(choice("poster", "html", "better-poster"));
    const sections = sectionChunks(html);
    expect(sections).toHaveLength(7);
    expect(sections.map(columnOf)).toEqual([0, 0, 0, 1, 2, 2, 2]);
    const takeaways = sections.filter((chunk) => chunk.includes('<p class="poster-takeaway">'));
    expect(takeaways).toHaveLength(1);
    expect(columnOf(takeaways[0]!)).toBe(1);
    expect(takeaways[0]).not.toContain("<h2>");
    expect(takeaways[0]).toContain(POSTER_SECTION_TEMPLATES.find((s) => s.id === "main-finding")!.text);
    expect(html).not.toContain("data-weight");
    const rule = ".poster-takeaway { font-size: var(--poster-font-title, 96px); font-weight: 700; line-height: 1.15; }";
    expect(count(theme, rule)).toBe(1);
  });

  it("5.1b writes ordinary sections as h2 and paragraph and no takeaway rule for Generic", () => {
    const { html, theme } = htmlDeck(choice("poster", "html", "better-poster"));
    const methods = POSTER_SECTION_TEMPLATES.find((s) => s.id === "methods")!;
    expect(html).toContain(`<h2>${methods.title}</h2><p>${methods.text}</p>`);
    expect(theme).toContain(".poster-takeaway");
    expect(htmlDeck(choice("poster", "html", "generic")).theme).not.toContain("poster-takeaway");
  });

  it("5.1b gives Billboard columns 2 1, type scale 1.25 and a weighted takeaway", () => {
    const { html, theme } = htmlDeck(choice("poster", "html", "billboard"));
    const { width, height } = sizeOfDeck(html);
    const settings = readPosterSettings(theme, width, height);
    expect(settings.columns).toEqual([2, 1]);
    expect(settings.typeScale).toBe(1.25);
    expect(settings.headerHeight).toBeCloseTo(0.16 * height, 1);
    const sections = sectionChunks(html);
    expect(sections.map(columnOf)).toEqual([0, 0, 1, 1, 1]);
    expect(sections[0]).toContain('data-weight="2"');
    expect(sections[0]).toContain("poster-takeaway");
    expect(count(html, "data-weight")).toBe(1);
  });

  it.each([
    ["talk", "blank"], ["talk", "generic"], ["poster", "blank"], ["poster", "generic"], ["poster", "better-poster"], ["poster", "billboard"],
  ] as const)("5.1b passes validateDeck for the %s %s template", (kind, template) => {
    expect(validate(htmlDeck(choice(kind, "html", template)))).toEqual([]);
  });

  it("5.1b passes validateDeck for the poster templates in a landscape inch size and with a style", () => {
    const size: DeckSize = { w: 48, h: 36, unit: "in" };
    for (const template of ["blank", "better-poster", "billboard"]) {
      expect(validate(htmlDeck(choice("poster", "html", template, { size, style: FOREST })))).toEqual([]);
    }
  });
});

describe("scaffoldDeckFromTemplate: LaTeX and Typst", () => {
  it.each(["latex", "typst"] as const)("5.1c writes one %s main file", (format) => {
    const out = files(choice("talk", format, "generic", { size: TALK_16_9 }));
    expect(out.map((f) => f.path)).toEqual([sourceDeckMainFile(format)]);
  });

  it.each(["latex", "typst"] as const)("5.1c makes a %s Generic talk equal to scaffoldSourceDeck at 16:9", (format) => {
    expect(fileText(choice("talk", format, "generic", { size: TALK_16_9 }))).toBe(scaffoldSourceDeck(format, TITLE, { kind: "talk", aspect: "16:9" }));
  });

  it.each(["latex", "typst"] as const)("5.1c makes a %s Generic talk equal to scaffoldSourceDeck at 4:3", (format) => {
    expect(fileText(choice("talk", format, "generic", { size: TALK_4_3 }))).toBe(scaffoldSourceDeck(format, TITLE, { kind: "talk", aspect: "4:3" }));
  });

  it("5.1c gives a LaTeX Generic poster the three equal columns its card names: Introduction, Methods and Results, portrait and landscape", () => {
    for (const size of [A0, A0_LANDSCAPE]) {
      const text = fileText(choice("poster", "latex", "generic", { size }));
      expect(text).toContain(`\\documentclass[25pt, a0paper, ${size === A0 ? "portrait" : "landscape"}]{tikzposter}`);
      expect([...text.matchAll(/\\column\{([^}]+)\}/g)].map((m) => m[1])).toEqual(["0.33", "0.33", "0.33"]);
      expect([...text.matchAll(/\\block\{([^}]*)\}/g)].map((m) => m[1])).toEqual(["Introduction", "Methods", "Results"]);
      expect(text).toContain("\\author{Author names}\n\\institute{Institution}");
    }
  });

  it.each([
    ["talk", "generic"], ["talk", "blank"], ["poster", "generic"], ["poster", "billboard"],
  ] as const)("G14 loads inputenc and fontenc only under pdflatex and fontspec under XeLaTeX or LuaLaTeX in a LaTeX %s (%s), before the style block", (kind, template) => {
    const text = fileText(choice(kind, "latex", template, { style: FOREST, ...(kind === "poster" ? { size: A0 } : {}) }));
    const engine = "\\iftutex\n  \\usepackage{fontspec}\n\\else\n  \\usepackage[utf8]{inputenc}\n  \\usepackage[T1]{fontenc}\n  \\IfFileExists{textgreek.sty}{\\usepackage{textgreek}}{}\n\\fi\n";
    expect(text).toContain(engine);
    expect(count(text, "inputenc")).toBe(1);
    expect(text.indexOf(engine)).toBeLessThan(text.indexOf("% labshelf:style"));
  });

  it("5.1c makes a Typst Generic poster equal to scaffoldSourceDeck", () => {
    expect(fileText(choice("poster", "typst", "generic", { size: A0 }))).toBe(scaffoldSourceDeck("typst", TITLE, { kind: "poster", size: A0 }));
    const inches: DeckSize = { w: 36, h: 48, unit: "in" };
    expect(fileText(choice("poster", "typst", "generic", { size: inches }))).toBe(scaffoldSourceDeck("typst", TITLE, { kind: "poster", size: inches }));
  });

  it("5.1c makes a Blank LaTeX talk with the title slide only", () => {
    const blank = fileText(choice("talk", "latex", "blank"));
    expect(blank).toContain("% labshelf: talk");
    expect(blank).toContain("\\documentclass[aspectratio=169]{beamer}");
    expect(blank).toContain(`\\title{${TITLE}}`);
    expect(count(blank, "\\begin{frame}")).toBe(1);
    expect(blank).toContain("\\titlepage");
    expect(detectSourceDeckKind("latex", blank)).toBe("talk");
  });

  it("5.1c makes a Blank Typst talk with the title slide only", () => {
    const blank = fileText(choice("talk", "typst", "blank"));
    expect(blank).toContain("// labshelf: talk");
    expect(blank).toContain(TITLE);
    expect(blank).not.toContain("== ");
    expect(detectSourceDeckKind("typst", blank)).toBe("talk");
  });

  it("5.1c gives a tikzposter Better Poster the columns 0.25, 0.5 and 0.25 with the sections in order", () => {
    const text = fileText(choice("poster", "latex", "better-poster"));
    expect(text).toContain("% labshelf: poster");
    expect(text).toContain("\\begin{columns}");
    const columns = [...text.matchAll(/\\column\{([^}]+)\}/g)].map((m) => m[1]);
    expect(columns).toEqual(["0.25", "0.5", "0.25"]);
    const order = ["Introduction", "Methods", "Results"].map((title) => text.indexOf(`\\block{${title}}`));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text.indexOf("\\block{Introduction}")).toBeGreaterThan(text.indexOf("\\column{0.25}"));
    expect(text).toContain("\\block{}{\\Huge ");
    expect(text).toContain(POSTER_SECTION_TEMPLATES.find((s) => s.id === "main-finding")!.text);
    expect(detectSourceDeckKind("latex", text)).toBe("poster");
  });

  it("5.1c gives a tikzposter Billboard the columns 0.67 and 0.33", () => {
    const columns = [...fileText(choice("poster", "latex", "billboard")).matchAll(/\\column\{([^}]+)\}/g)].map((m) => m[1]);
    expect(columns).toEqual(["0.67", "0.33"]);
  });

  it("5.1c gives a Typst Better Poster a grid of columns 1fr 2fr 1fr with the sections as headings", () => {
    const text = fileText(choice("poster", "typst", "better-poster"));
    expect(text).toContain("// labshelf: poster");
    expect(text).toContain("#grid(columns: (1fr, 2fr, 1fr), gutter: 3cm,");
    expect(text).toContain("= Introduction");
    expect(text).toContain("= Methods");
    expect(text).toContain('#text(size: 72pt, weight: "bold")[');
    expect(text).toContain(POSTER_SECTION_TEMPLATES.find((s) => s.id === "main-finding")!.text);
    expect(detectSourceDeckKind("typst", text)).toBe("poster");
  });

  it("5.1c gives a Typst Billboard columns 2fr 1fr and a base text size multiplied by its type scale", () => {
    const text = fileText(choice("poster", "typst", "billboard"));
    expect(text).toContain("columns: (2fr, 1fr)");
    expect(text).toContain("#set text(size: 40pt)");
  });

  it("5.1c keeps the Typst base text size of the other posters", () => {
    expect(fileText(choice("poster", "typst", "better-poster"))).toContain("#set text(size: 32pt)");
  });

  it("5.1c makes a Blank poster with one section in every source format", () => {
    const latex = fileText(choice("poster", "latex", "blank"));
    expect(count(latex, "\\column{")).toBe(1);
    expect(latex).toContain("\\column{1}");
    expect(count(latex, "\\block{")).toBe(1);
    const typst = fileText(choice("poster", "typst", "blank"));
    expect(typst).toMatch(/columns: \(1fr,?\)/);
    expect(typst).toContain("= Introduction");
  });
});


describe("the type and the placeholders of a new LaTeX poster", () => {
  const sizes = listTemplateSizes("poster", "latex");
  const latexPoster = (template: string, presetId: string, over: Partial<DeckTemplateChoice> = {}): string =>
    fileText(choice("poster", "latex", template, { size: sizes.find((preset) => preset.id === presetId)!.size, ...over }));
  const classOptions = (text: string): string => /\\documentclass\[([^\]]*)\]\{tikzposter\}/.exec(text)![1]!;

  it.each([
    ["blank", "a0", "25pt"], ["blank", "a1", "17pt"], ["blank", "a2", "12pt"],
    ["generic", "a0", "25pt"], ["generic", "a1", "17pt"], ["generic", "a2", "12pt"],
    ["better-poster", "a0", "25pt"], ["better-poster", "a1", "17pt"], ["better-poster", "a2", "12pt"],
    ["billboard", "a0", "25pt"], ["billboard", "a1", "20pt"], ["billboard", "a2", "14pt"],
  ] as const)("B19 sizes the type of a %s poster on %s with the class option %s, portrait and landscape", (template, paper, option) => {
    for (const orientation of ["portrait", "landscape"]) {
      expect(classOptions(latexPoster(template, `${paper}-${orientation}`))).toBe(`${option}, ${paper}paper, ${orientation}`);
    }
  });

  it("B19 writes the sizes of an A0 Billboard at 1.25 times the 25pt option, which the class cannot give, and no sizes where an option fits", () => {
    const billboard = latexPoster("billboard", "a0-portrait");
    expect(billboard).toContain("\\renewcommand{\\normalsize}{\\fontsize{31.1}{37.5}\\selectfont}");
    expect(billboard).toContain("\\renewcommand{\\large}{\\fontsize{37.33}{46.25}\\selectfont}");
    expect(billboard).toContain("\\renewcommand{\\Huge}{\\fontsize{77.4}{96.25}\\selectfont}");
    expect(count(billboard, "\\renewcommand{\\")).toBe(11);
    for (const [template, preset] of [["generic", "a0-portrait"], ["generic", "a1-landscape"], ["billboard", "a1-portrait"], ["billboard", "a2-landscape"]] as const) {
      expect(latexPoster(template, preset)).not.toContain("\\fontsize");
    }
    // The 12pt option sets \Huge no larger than \huge, so the title gets one more step.
    expect(latexPoster("generic", "a2-portrait")).toContain("\\renewcommand{\\Huge}{\\fontsize{29.86}{36}\\selectfont}");
  });

  it("B19 lets the title wrap in a band that follows the page, and B21 turns the class watermark off, on every template", () => {
    for (const template of listDeckTemplates("poster", "latex")) {
      const text = latexPoster(template.id, "a2-portrait");
      const preamble = text.slice(0, text.indexOf("\\begin{document}"));
      expect(preamble).toContain("\\tikzposterlatexaffectionproofoff\n");
      expect(preamble).toContain("\\renewcommand{\\title}[1]{\\gdef\\@title{#1}}");
      expect(preamble).toContain("\\usetitlestyle[width=0.72\\textwidth]{Default}\n");
      expect(preamble).not.toContain("600mm");
    }
  });

  it("B19 gives each section a placeholder: a list for Methods, a framed box for the Key figure, and never a file that does not exist", () => {
    const text = latexPoster("better-poster", "a0-portrait");
    const block = (title: string): string => text.slice(text.indexOf(`\\block{${title}}`), text.indexOf("\n  }", text.indexOf(`\\block{${title}}`)));
    expect(block("Methods")).toContain("\\begin{itemize}");
    expect(count(block("Methods"), "\\item ")).toBe(3);
    expect(block("Key figure")).toContain("\\fbox{\\parbox[c][0.5\\linewidth][c]{0.8\\linewidth}{\\centering Figure}}");
    for (const section of ["Introduction", "Methods", "Results", "Key figure", "References", "Contact"]) {
      expect(block(section)).toContain(POSTER_SECTION_TEMPLATES.find((entry) => entry.title === section)!.text);
      expect(block(section).split("\n").length).toBeGreaterThan(2);
    }
    for (const template of listDeckTemplates("poster", "latex")) {
      const poster = latexPoster(template.id, "a1-landscape");
      expect(poster).not.toMatch(/\\includegraphics|\\input\{|\\bibliography/);
    }
  });

  it("B19 keeps the layout readable and the style block after the preamble lines, before the title", () => {
    for (const template of listDeckTemplates("poster", "latex")) {
      const text = latexPoster(template.id, "a2-landscape", { style: FOREST });
      const layout = readSourcePosterLayout("latex", text)!;
      expect(layout.template).toBe("tikzposter");
      expect(layout.landscape).toBe(true);
      expect(layout.ratios).toHaveLength(template.poster!.columns.length);
      expect(text.indexOf("\\usetitlestyle[")).toBeLessThan(text.indexOf("% labshelf:style\n"));
      expect(text.indexOf("% labshelf:style end\n")).toBeLessThan(text.indexOf("\\title{Cell migration}"));
      expect(readSourceDeckStyle("latex", text)!.style).toEqual(FOREST);
      expect(readSourceDeckBlocks("latex", "poster", text).map((node) => node.kind)).not.toHaveLength(0);
    }
  });
});
