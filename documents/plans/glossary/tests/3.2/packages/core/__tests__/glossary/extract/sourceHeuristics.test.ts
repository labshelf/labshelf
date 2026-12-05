import { sourceCandidates } from "../../../src/glossary/extract/sourceHeuristics.js";
import type { SourceGlossaryFacts } from "../../../src/paperSource/glossaryFacts.js";

type Entry = SourceGlossaryFacts["entries"][number];

const facts = (entries: Entry[], macros: SourceGlossaryFacts["macros"] = []): SourceGlossaryFacts => ({ macros, entries });
const NO_PAGES: { page: number; text: string }[] = [];

describe("sourceCandidates", () => {
  it("3.2a turns a nomenclature fact into a symbol candidate with confidence 0.95", () => {
    const [candidate, ...rest] = sourceCandidates(facts([{ kind: "nomenclature", symbol: "\\eta", definition: "learning rate" }]), NO_PAGES);
    expect(rest).toEqual([]);
    expect(candidate).toMatchObject({ kind: "symbol", symbol: "\\eta", definition: "learning rate", confidence: 0.95 });
    expect(candidate!.quote.length).toBeGreaterThan(0);
  });

  it("3.2a turns an acronym fact into an abbreviation candidate with confidence 0.95", () => {
    const [candidate, ...rest] = sourceCandidates(facts([{ kind: "acronym", term: "MoE", definition: "Mixture of Experts" }]), NO_PAGES);
    expect(rest).toEqual([]);
    expect(candidate).toMatchObject({ kind: "abbreviation", term: "MoE", definition: "Mixture of Experts", confidence: 0.95 });
    expect(candidate!.quote.length).toBeGreaterThan(0);
  });

  it("3.2a gives a glossaryentry fact confidence 0.95", () => {
    const [candidate] = sourceCandidates(facts([{ kind: "glossaryentry", term: "learning rate", definition: "step size of the optimizer", symbol: "\\eta" }]), NO_PAGES);
    expect(candidate).toMatchObject({ definition: "step size of the optimizer", confidence: 0.95 });
  });

  it("3.2a gives where and let facts confidence 0.8 and formula facts 0.5", () => {
    const candidates = sourceCandidates(facts([
      { kind: "where", symbol: "d", definition: "the hidden size" },
      { kind: "let", symbol: "x", definition: "the input" },
      { kind: "formula", symbol: "N", definition: "for the number of layers" },
    ]), NO_PAGES);
    const confidence = (symbol: string) => candidates.find((candidate) => candidate.symbol === symbol)?.confidence;
    expect(confidence("d")).toBe(0.8);
    expect(confidence("x")).toBe(0.8);
    expect(confidence("N")).toBe(0.5);
    expect(candidates.find((candidate) => candidate.symbol === "d")).toMatchObject({ kind: "symbol", definition: "the hidden size" });
  });

  it("3.2a keeps the order of the facts", () => {
    const candidates = sourceCandidates(facts([
      { kind: "where", symbol: "b", definition: "second letter" },
      { kind: "where", symbol: "a", definition: "first letter" },
    ]), NO_PAGES);
    expect(candidates.map((candidate) => candidate.symbol)).toEqual(["b", "a"]);
  });

  it("3.2a produces no candidate from macros alone", () => {
    expect(sourceCandidates(facts([], [{ name: "R", body: "\\mathbb{R}", operator: false }, { name: "Tr", body: "Tr", operator: true }]), NO_PAGES)).toEqual([]);
  });

  it("3.2a keeps the body of a macro an entry uses in the candidate aliases", () => {
    const [candidate] = sourceCandidates(
      facts([{ kind: "where", symbol: "\\R", definition: "the real numbers" }], [{ name: "R", body: "\\mathbb{R}", operator: false }]),
      NO_PAGES,
    );
    expect(candidate!.aliases).toContain("\\mathbb{R}");
  });

  it("3.2a returns nothing for empty facts", () => {
    expect(sourceCandidates(facts([]), NO_PAGES)).toEqual([]);
  });

  it("3.2d sets page from the page text holding the first five words of the definition", () => {
    const pages = [
      { page: 1, text: "An introduction with no related content at all." },
      { page: 2, text: "Some other text. The model uses d as the hidden size of the network in every layer." },
      { page: 3, text: "Closing remarks." },
    ];
    const [candidate] = sourceCandidates(facts([{ kind: "where", symbol: "d", definition: "the hidden size of the network" }]), pages);
    expect(candidate!.page).toBe(2);
  });

  it("3.2d leaves page undefined when the definition's words are on no page", () => {
    const pages = [{ page: 1, text: "Completely unrelated words here." }, { page: 2, text: "More unrelated words there." }];
    const [candidate] = sourceCandidates(facts([{ kind: "where", symbol: "d", definition: "the hidden size of the network" }]), pages);
    expect(candidate).toBeDefined();
    expect(candidate!.page).toBeUndefined();
  });

  it("3.2d leaves page undefined when there are no pages", () => {
    const [candidate] = sourceCandidates(facts([{ kind: "acronym", term: "MoE", definition: "Mixture of Experts" }]), NO_PAGES);
    expect(candidate!.page).toBeUndefined();
  });

  it("3.2d sets pages independently per candidate", () => {
    const pages = [
      { page: 4, text: "Here Mixture of Experts layers are used." },
      { page: 7, text: "The learning rate schedule decays slowly." },
    ];
    const candidates = sourceCandidates(facts([
      { kind: "acronym", term: "MoE", definition: "Mixture of Experts" },
      { kind: "nomenclature", symbol: "\\eta", definition: "learning rate schedule" },
      { kind: "where", symbol: "d", definition: "something absent from every page" },
    ]), pages);
    expect(candidates.map((candidate) => candidate.page)).toEqual([4, 7, undefined]);
  });
});
