/** @jest-environment jsdom */
// Checks the reader's Glossary tab: order and badges, edit, hide, add, Regenerate, Refine with AI, read-only and empty states, and the draft a selection proposes.
import { GlossaryTab, deriveGlossaryDraft, deriveSentenceAround } from "../../../src/reader/dom/glossaryTab";
import { GlossaryStore, type GlossaryState } from "../../../src/reader/dom/glossaryStore";
import type { GlossaryTerm } from "../../../src/glossary/entry";

jest.mock("../../../src/qmd/dom/index.js", () => ({ loadCoreMath: jest.fn(), renderMathInto: jest.fn(async (el: HTMLElement, tex: string) => { el.textContent = tex; return null; }) }));

const term = (id: string, name: string, page: number | undefined, origin?: GlossaryTerm["origin"]): GlossaryTerm => ({
  id, term: name, definition: `${name} means something.`, extra: {},
  ...(origin ? { origin } : {}), ...(page !== undefined ? { anchor: { page, quote: `${name} is` } } : {}),
} as GlossaryTerm);

function setup(state?: Partial<GlossaryState>) {
  document.body.innerHTML = "";
  const post = jest.fn();
  const handlers = new Map<string, (msg: unknown) => void>();
  const host = { post, on: jest.fn((type: string, fn: (msg: unknown) => void) => { handlers.set(type, fn); }) };
  const store = new GlossaryStore();
  const goToPage = jest.fn();
  const tab = new GlossaryTab(host as never, store, goToPage);
  document.body.append(...tab.actions, tab.el);
  if (state) { store.set({ terms: [], aiAvailable: false, ...state }); }
  return { post, store, tab, goToPage, handlers };
}

const rows = () => [...document.querySelectorAll<HTMLElement>(".rd-glossary-row")];
const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const textButton = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);

describe("GlossaryTab list", () => {
  it("lists terms by page, then file order, with the origin badge in words and a page link", () => {
    const { goToPage } = setup({ terms: [term("a", "loss", 4, "auto"), term("b", "learning rate", 2, "ai"), term("c", "batch", 4), term("d", "free", undefined, "user")] });
    expect(rows().map((r) => r.querySelector(".rd-glossary-term")?.textContent)).toEqual(["learning rate", "loss", "batch", "free"]);
    expect(rows().map((r) => r.querySelector(".rd-glossary-badge")?.textContent)).toEqual(["AI", "Auto", "Yours", "Yours"]);
    textButton("p. 2")!.click();
    expect(goToPage).toHaveBeenCalledWith(2);
  });

  it("posts glossaryHide from Hide and glossaryEdit from a saved edit", () => {
    const { post } = setup({ terms: [term("a", "loss", 1)] });
    button("Hide loss")!.click();
    expect(post).toHaveBeenCalledWith({ command: "glossaryHide", termId: "a" });
    button("Edit loss")!.click();
    const form = document.querySelector<HTMLFormElement>('form[aria-label="Edit loss"]')!;
    form.querySelector("textarea")!.value = "The objective.";
    form.requestSubmit();
    expect(post).toHaveBeenCalledWith({ command: "glossaryEdit", termId: "a", term: "loss", definition: "The objective." });
    expect(document.querySelector("form")).toBeNull();
  });

  it("keeps an edit in progress through the host's updates", () => {
    const { store } = setup({ terms: [term("a", "loss", 1)] });
    button("Edit loss")!.click();
    document.querySelector("textarea")!.value = "half typed";
    store.set({ terms: [term("a", "loss", 1), term("b", "gain", 2)], aiAvailable: false });
    expect(document.querySelector("textarea")!.value).toBe("half typed");
  });

  it("opens an entry for editing when the store asks to reveal it", () => {
    const { tab } = setup({ terms: [term("a", "loss", 1)] });
    tab.reveal("a");
    expect(document.querySelector('form[aria-label="Edit loss"]')).not.toBeNull();
  });
});

describe("GlossaryTab header actions", () => {
  it("posts glossaryRegenerate, and offers Refine with AI only when AI is available", () => {
    const { post, store } = setup({ terms: [term("a", "loss", 1)] });
    button("Regenerate")!.click();
    expect(post).toHaveBeenCalledWith({ command: "glossaryRegenerate" });
    expect(button("Refine with AI")!.hidden).toBe(true);
    store.set({ terms: [term("a", "loss", 1)], aiAvailable: true });
    expect(button("Refine with AI")!.hidden).toBe(false);
    button("Refine with AI")!.click();
    expect(post).toHaveBeenCalledWith({ command: "glossaryRefine" });
  });

  it("disables Refine with AI with a busy label while refining", () => {
    setup({ terms: [], aiAvailable: true, busy: "refining" });
    const refine = button("Refining…")!;
    expect(refine.disabled).toBe(true);
    expect(document.querySelector(".rd-glossary-status")?.textContent).toBe("Refining with AI…");
  });

  it("posts glossaryAdd from Add term with the typed term and definition", () => {
    const { post } = setup({ terms: [] });
    button("Add term")!.click();
    const form = document.querySelector<HTMLFormElement>('form[aria-label="Add term"]')!;
    form.querySelector<HTMLInputElement>("input")!.value = "epoch";
    form.querySelector("textarea")!.value = "One pass over the data.";
    form.requestSubmit();
    expect(post).toHaveBeenCalledWith({ command: "glossaryAdd", term: "epoch", definition: "One pass over the data." });
  });
});

describe("GlossaryTab states", () => {
  it("shows No terms yet with Regenerate when empty", () => {
    const { post } = setup({ terms: [] });
    expect(document.querySelector(".rd-glossary-list")?.textContent).toContain("No terms yet");
    textButton("Regenerate")!.click();
    expect(post).toHaveBeenCalledWith({ command: "glossaryRegenerate" });
  });

  it("shows a read-only glossary's reason and no edit actions", () => {
    setup({ terms: [term("a", "loss", 1)], readOnlyReason: "glossary.json is newer than this version" });
    expect(document.querySelector(".rd-glossary-notice")?.textContent).toBe("glossary.json is newer than this version");
    expect(button("Edit loss")).toBeNull();
    expect(button("Hide loss")).toBeNull();
    expect(button("Add term")!.hidden).toBe(true);
    expect(button("Regenerate")!.hidden).toBe(true);
  });
});

describe("Add to glossary drafts", () => {
  const page = "We train with SGD. The learning rate controls the step size of each update. It decays over time.";

  it("takes a short selection as the term, defined by its sentence, with the page and quote", () => {
    expect(deriveGlossaryDraft(" learning rate ", 3, page)).toEqual({
      term: "learning rate", definition: "The learning rate controls the step size of each update.", page: 3,
      quote: "The learning rate controls the step size of each update.",
    });
  });

  it("takes a long selection as the definition of a term still to be named", () => {
    const text = "controls the step size of each update";
    expect(deriveGlossaryDraft(text, 3, page)).toEqual({ term: "", definition: text, page: 3, quote: text });
  });

  it("finds no sentence when the page does not hold the phrase", () => {
    expect(deriveSentenceAround(page, "momentum")).toBe("");
  });

  it("opens the add form prefilled with the draft and posts it with the page and quote; Suggest definition asks the host", () => {
    const { post, store, tab, handlers } = setup({ terms: [] });
    store.onAdd((draft) => tab.openAdd(draft));
    store.requestAdd(deriveGlossaryDraft("learning rate", 3, page));
    const form = document.querySelector<HTMLFormElement>('form[aria-label="Add term"]')!;
    expect(form.querySelector<HTMLInputElement>("input")!.value).toBe("learning rate");
    expect(form.querySelector("textarea")!.value).toBe("The learning rate controls the step size of each update.");
    textButton("Suggest definition")!.click();
    expect(post).toHaveBeenCalledWith({ command: "glossarySummarize", term: "learning rate" });
    handlers.get("glossarySummary")!({ type: "glossarySummary", term: "learning rate", definition: "How far each step moves.", by: "ai" });
    expect(form.querySelector("textarea")!.value).toBe("How far each step moves.");
    form.requestSubmit();
    expect(post).toHaveBeenCalledWith({
      command: "glossaryAdd", term: "learning rate", definition: "How far each step moves.", page: 3,
      quote: "The learning rate controls the step size of each update.",
    });
  });
});
