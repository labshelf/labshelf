/** Verifies extractFromPages: Schwartz-Hearst abbreviations, definition patterns, Notation sections, ordering and determinism over per-page flat PDF text. */
import type { GlossaryCandidate } from "../../../src/glossary/extract/candidate";
import { extractFromPages } from "../../../src/glossary/extract/pdfHeuristics";

type Page = { readonly page: number; readonly text: string };

const one = (text: string, page = 1): GlossaryCandidate[] => extractFromPages([{ page, text }]);
const bySymbol = (list: readonly GlossaryCandidate[], symbol: string): GlossaryCandidate | undefined =>
  list.find((c) => c.symbol === symbol);

describe("extractFromPages abbreviations", () => {
  const sentence = "Recent work uses a Mixture of Experts (MoE) layer to scale models.";

  it("3.1a yields an abbreviation with its long form, alias, page and quote", () => {
    const list = one(`Transformers are common. ${sentence} Results follow.`, 2);
    const moe = list.find((c) => c.term === "MoE");
    expect(moe).toBeDefined();
    expect(moe?.kind).toBe("abbreviation");
    expect(moe?.definition).toBe("Mixture of Experts");
    expect(moe?.aliases).toEqual(["Mixture of Experts"]);
    expect(moe?.page).toBe(2);
    expect(moe?.quote).toBe(sentence);
    expect(moe?.confidence).toBe(0.9);
  });

  it("3.1a does not include the word before the long form", () => {
    const list = one("We study the Mixture of Experts (MoE) layer.");
    expect(list.find((c) => c.term === "MoE")?.definition).toBe("Mixture of Experts");
  });

  it("3.1a yields nothing for '(see Fig. 3)' and '(2019)'", () => {
    expect(one("This was shown earlier (see Fig. 3) and by Smith et al. (2019) on images.")).toEqual([]);
  });

  it("3.1a reads the 'SF (long form)' order", () => {
    const list = one("We use a CNN (convolutional neural network) as the encoder.");
    const cnn = list.find((c) => c.term === "CNN");
    expect(cnn?.kind).toBe("abbreviation");
    expect(cnn?.definition).toBe("convolutional neural network");
    expect(cnn?.aliases).toEqual(["convolutional neural network"]);
  });

  it("3.1a rejects a short form whose letters do not match the preceding words", () => {
    expect(one("The results were strong across all of the benchmarks tested (XQZ) in this study.")).toEqual([]);
  });

  it("3.1a keeps one candidate when the same abbreviation repeats on a page", () => {
    const list = one(
      "A Mixture of Experts (MoE) layer is used. Later a Mixture of Experts (MoE) layer is used again.",
    );
    expect(list.filter((c) => c.kind === "abbreviation" && c.term === "MoE")).toHaveLength(1);
  });

  it("3.1a keeps the same abbreviation separately on different pages", () => {
    const list = extractFromPages([
      { page: 1, text: sentence },
      { page: 2, text: sentence },
    ]);
    expect(list.filter((c) => c.term === "MoE").map((c) => c.page)).toEqual([1, 2]);
  });
});

describe("extractFromPages definition patterns", () => {
  it("3.1b maps 'Let η denote the learning rate.' to symbol \\eta", () => {
    const list = one("We train the model. Let η denote the learning rate. It is small.", 4);
    const eta = bySymbol(list, "\\eta");
    expect(eta).toBeDefined();
    expect(eta?.kind).toBe("symbol");
    expect(eta?.term).toBe("learning rate");
    expect(eta?.page).toBe(4);
    expect(eta?.quote).toBe("Let η denote the learning rate.");
    expect(eta?.confidence).toBeGreaterThanOrEqual(0.6);
    expect(eta?.confidence).toBeLessThanOrEqual(0.8);
  });

  it.each([
    ["α", "\\alpha"],
    ["λ", "\\lambda"],
    ["θ", "\\theta"],
  ])("3.1b writes the Greek letter %s as %s", (greek, command) => {
    expect(bySymbol(one(`Let ${greek} denote the scaling factor.`), command)?.kind).toBe("symbol");
  });

  it("3.1b reads 'where d is the hidden dimension'", () => {
    const list = one("Scores are scaled by a constant, where d is the hidden dimension.");
    const d = bySymbol(list, "d");
    expect(d).toBeDefined();
    expect(d?.kind).toBe("symbol");
    expect(d?.term).toBe("hidden dimension");
    expect(d?.definition).toContain("hidden dimension");
  });

  it("3.1b reads 'where X denotes Y'", () => {
    expect(bySymbol(one("The layer computes Wx, where W denotes the weight matrix."), "W")?.term).toBe("weight matrix");
  });

  it("3.1b reads 'let X be Y' with a subscripted symbol", () => {
    const x = bySymbol(one("Let x_i be the input token at position i."), "x_i");
    expect(x?.kind).toBe("symbol");
    expect(x?.definition).toContain("input token");
  });

  it("3.1b reads 'we denote Y as X'", () => {
    const h = bySymbol(one("We denote the hidden state as h_t."), "h_t");
    expect(h?.kind).toBe("symbol");
    expect(h?.term).toBe("hidden state");
  });

  it("3.1b reads 'X is defined as Y' for a symbol", () => {
    const l = bySymbol(one("L is defined as the mean squared error of the prediction."), "L");
    expect(l?.kind).toBe("symbol");
    expect(l?.definition).toContain("mean squared error");
  });

  it("3.1b gives a term candidate for a multi-word X", () => {
    const list = one("We refer to this procedure as curriculum learning.");
    const term = list.find((c) => c.kind === "term" && c.term === "curriculum learning");
    expect(term).toBeDefined();
    expect(term?.symbol).toBeUndefined();
    expect(term?.definition).toContain("this procedure");
  });

  it("3.1b gives a term candidate for 'X is defined as Y' with a word X", () => {
    const list = one("Attention is defined as a weighted sum of the values.");
    const term = list.find((c) => c.kind === "term" && c.term === "Attention");
    expect(term).toBeDefined();
    expect(term?.definition).toContain("weighted sum of the values");
  });

  it("3.1b reads 'X, i.e. Y' without cutting the sentence at the abbreviation dots", () => {
    const list = one("Dropout, i.e. randomly zeroing activations, regularizes the network.");
    const term = list.find((c) => c.kind === "term" && c.term === "Dropout");
    expect(term).toBeDefined();
    expect(term?.definition).toContain("randomly zeroing activations");
  });

  it("3.1b limits definition and quote to 300 characters", () => {
    const long = "very ".repeat(120).trim();
    const list = one(`Let x denote the ${long} vector.`);
    const x = bySymbol(list, "x");
    expect(x).toBeDefined();
    expect(x?.definition.length).toBeLessThanOrEqual(300);
    expect(x?.quote.length).toBeLessThanOrEqual(300);
  });

  it("3.1b yields nothing for prose without a definition pattern", () => {
    expect(one("This paper studies the effect of scaling on downstream tasks.")).toEqual([]);
  });

  it("3.1d reads the Portuguese 'Seja x o vetor de entrada'", () => {
    const x = bySymbol(one("Seja x o vetor de entrada.", 3), "x");
    expect(x).toBeDefined();
    expect(x?.kind).toBe("symbol");
    expect(x?.term).toContain("vetor");
    expect(x?.definition).toContain("vetor de entrada");
    expect(x?.page).toBe(3);
    expect(x?.quote).toBe("Seja x o vetor de entrada.");
  });

  it("3.1d reads the Portuguese 'onde d denota a dimensão oculta'", () => {
    const d = bySymbol(one("Os escores são escalados, onde d denota a dimensão oculta."), "d");
    expect(d?.kind).toBe("symbol");
    expect(d?.definition).toContain("dimensão oculta");
  });

  it("3.1d reads the Portuguese 'X é definido como Y'", () => {
    const list = one("Atenção é definido como uma soma ponderada dos valores.");
    const term = list.find((c) => c.kind === "term");
    expect(term?.term).toContain("Atenção");
    expect(term?.definition).toContain("soma ponderada");
  });
});

describe("extractFromPages notation sections", () => {
  const notationPage = [
    "2 Preliminaries",
    "Notation",
    "x — input vector",
    "y: target label",
    "W weight matrix",
    "3 Method",
    "z — latent code that must be ignored",
  ].join("\n");

  it("3.1c yields three candidates on the notation page", () => {
    const list = extractFromPages([
      { page: 1, text: "We introduce a model for images." },
      { page: 2, text: notationPage },
    ]);
    expect(list).toHaveLength(3);
    expect(list.every((c) => c.page === 2)).toBe(true);
    expect(list.map((c) => c.symbol)).toEqual(["x", "y", "W"]);
  });

  it("3.1c carries definition, quote and confidence 0.85", () => {
    const list = extractFromPages([{ page: 2, text: notationPage }]);
    const x = bySymbol(list, "x");
    expect(x?.definition).toBe("input vector");
    expect(x?.quote).toContain("input vector");
    expect(x?.confidence).toBe(0.85);
    expect(bySymbol(list, "y")?.definition).toBe("target label");
    expect(bySymbol(list, "W")?.definition).toBe("weight matrix");
  });

  it("3.1c ignores the lines after the next heading", () => {
    const list = extractFromPages([{ page: 2, text: notationPage }]);
    expect(bySymbol(list, "z")).toBeUndefined();
    expect(list.some((c) => c.definition.includes("latent code"))).toBe(false);
  });

  it.each(["Nomenclature", "List of symbols", "List of abbreviations", "Notação", "Lista de símbolos"])(
    "3.1c recognises the heading %s",
    (heading) => {
      const list = one(`${heading}\nx — input vector\ny — target label`, 5);
      expect(list.map((c) => c.symbol)).toEqual(["x", "y"]);
      expect(list.every((c) => c.page === 5)).toBe(true);
    },
  );

  it("3.1c reads at most 60 lines of a section", () => {
    const lines = Array.from({ length: 100 }, (_, i) => `s${i} — description number ${i}`);
    const list = one(["Notation", ...lines].join("\n"));
    expect(list.length).toBeGreaterThan(0);
    expect(list.length).toBeLessThanOrEqual(60);
  });
});

describe("extractFromPages ordering and determinism", () => {
  const pages: Page[] = [
    { page: 1, text: "Let η denote the learning rate." },
    { page: 2, text: "We add a Mixture of Experts (MoE) layer." },
    { page: 3, text: "Scores are scaled, where d is the hidden dimension." },
  ];

  it("3.1d returns candidates in order of first appearance across pages", () => {
    const list = extractFromPages(pages);
    expect(list.map((c) => c.symbol ?? c.term)).toEqual(["\\eta", "MoE", "d"]);
    expect(list.map((c) => c.page)).toEqual([1, 2, 3]);
  });

  it("3.1d orders by position within a page", () => {
    const list = one("Let d denote the depth. We use a Mixture of Experts (MoE) layer. Let m denote the width.");
    expect(list.map((c) => c.symbol ?? c.term)).toEqual(["d", "MoE", "m"]);
  });

  it("3.1d gives the same output for the same input", () => {
    expect(extractFromPages(pages)).toEqual(extractFromPages(pages));
  });

  it("3.1d does not modify its input", () => {
    const copy = JSON.parse(JSON.stringify(pages)) as Page[];
    extractFromPages(pages);
    expect(pages).toEqual(copy);
  });

  it("3.1d returns an empty list for no pages", () => {
    expect(extractFromPages([])).toEqual([]);
  });
});

describe("extractFromPages local heuristics overall", () => {
  it("A4 extracts abbreviations, definitions and notation symbols with page and quote", () => {
    const list = extractFromPages([
      { page: 1, text: "We add a Mixture of Experts (MoE) layer. Let η denote the learning rate." },
      { page: 2, text: "Notation\nx — input vector" },
    ]);
    expect(list.map((c) => c.kind)).toEqual(["abbreviation", "symbol", "symbol"]);
    for (const c of list) {
      expect(typeof c.page).toBe("number");
      expect(c.quote.length).toBeGreaterThan(0);
      expect(c.quote.length).toBeLessThanOrEqual(300);
      expect(c.confidence).toBeGreaterThan(0);
      expect(c.confidence).toBeLessThanOrEqual(1);
    }
  });
});
