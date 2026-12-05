/**
 * @jest-environment jsdom
 */
// Checks that a link's hover preview stays shut while the reader selects text, so it cannot cover the selection bubble.
import { HoverPreview } from "../../../src/reader/dom/hoverPreview";
import { GlossaryStore } from "../../../src/reader/dom/glossaryStore";

let mockRefTarget: ((run: Element) => unknown) | null = null;

jest.mock("../../../src/reader/dom/hoverTarget", () => ({
  FLOAT_TITLES: {},
  findDestAnchor: (e: MouseEvent) => (e.target as Element).closest("a"),
  createDestHoverAnchor: (link: Element) => ({ group: [link], ref: null, rect: () => link.getBoundingClientRect() }),
  DestContent: class { prepare = async () => ({ title: "Reference", body: document.createElement("div"), copyText: null, jump: () => undefined }); },
  TextAnchors: class { setEquationContexts(): void { /* none */ } targetAt(run: Element): unknown { return mockRefTarget?.(run) ?? null; } },
  renderTextContent: () => document.createElement("div"),
  runUnderPointer: (e: MouseEvent) => (e.target as Element).closest?.('span[role="presentation"]') ?? null,
}));
jest.mock("../../../src/reader/dom/statementResolver", () => ({ StatementResolver: class { warmUp(): void { /* none */ } }, deriveStatementCrop: async () => null }));

function setup() {
  document.body.innerHTML = `<div id="hover-popup"></div><div id="viewer"><div class="page"><span id="t">Einstein understood that</span><a id="ref" href="#cite.20">[20]</a></div></div>`;
  const ctx = { prefs: { hoverPreviews: true, hoverDelayMs: 0 }, container: document.createElement("div"), eventBus: { on: () => undefined }, host: { post: jest.fn() } };
  new HoverPreview(ctx as never, {} as never, {} as never, { cancel: () => undefined } as never, {} as never, {} as never);
  const popup = document.getElementById("hover-popup")!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  const over = (buttons: number) => document.getElementById("ref")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, buttons }));
  const select = () => {
    const range = document.createRange();
    range.setStart(document.getElementById("t")!.firstChild!, 0);
    range.setEnd(document.getElementById("ref")!.firstChild!, 4);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  };
  return { popup, settle, over, select };
}

afterEach(() => window.getSelection()!.removeAllRanges());

describe("HoverPreview over a selection", () => {
  it("opens a link's preview when nothing is selected", async () => {
    const { popup, settle, over } = setup();
    over(0);
    await settle();
    expect(popup.classList.contains("rd-visible")).toBe(true);
  });

  // QA 0.0.4 G54 H5: a selection dragged onto a citation link must leave the selection bubble usable.
  it("does not open while a drag that selects text ends on a link", async () => {
    const { popup, settle, over, select } = setup();
    over(1);
    select();
    await settle();
    expect(popup.classList.contains("rd-visible")).toBe(false);
  });

  it("does not open over a link while text in the pages is selected", async () => {
    const { popup, settle, over, select } = setup();
    select();
    over(0);
    await settle();
    expect(popup.classList.contains("rd-visible")).toBe(false);
  });
});

describe("HoverPreview over a glossary term", () => {
  // jsdom has no DOMRect; the popup only reads its fields.
  beforeAll(() => {
    (globalThis as { DOMRect?: unknown }).DOMRect ??= class {
      constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
      get left() { return this.x; } get top() { return this.y; } get right() { return this.x + this.width; } get bottom() { return this.y + this.height; }
    };
  });

  function setupTerm(options: { hoverPreviews?: boolean } = {}) {
    document.body.innerHTML = `<div id="hover-popup"></div><div id="viewer"><div class="page" data-page-number="5"><div class="textLayer"><span role="presentation" id="run">the MoE</span></div></div></div>`;
    const ctx = { prefs: { hoverPreviews: options.hoverPreviews ?? true, hoverDelayMs: 0 }, container: document.createElement("div"), eventBus: { on: () => undefined }, host: { post: jest.fn() }, linkService: { goToDestination: jest.fn() } };
    const store = new GlossaryStore();
    store.set({ aiAvailable: false, terms: [
      { id: "a", term: "mixture of experts", aliases: ["MoE"], kind: "abbreviation", definition: "Routes each token to a few experts.", anchor: { page: 3 }, extra: {} },
      { id: "b", term: "mixture of experts", aliases: ["MoE"], kind: "abbreviation", definition: "A later sense.", anchor: { page: 7 }, extra: {} },
    ] });
    const textCard = jest.fn(async () => ({ title: "Cite", body: Object.assign(document.createElement("div"), { textContent: "cited work" }), copyText: null, jump: () => undefined }));
    new HoverPreview(ctx as never, {} as never, {} as never, { cancel: () => undefined } as never, { textCard } as never, {} as never, store);
    const popup = document.getElementById("hover-popup")!;
    const run = document.getElementById("run")!;
    const move = () => run.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 0, clientX: 1, clientY: 1 }));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
    return { popup, run, move, settle, textCard };
  }

  afterEach(() => { mockRefTarget = null; });

  it("shows the definition valid at the page and a link to where it is defined", async () => {
    const { popup, move, settle } = setupTerm();
    move();
    await settle();
    expect(popup.classList.contains("rd-visible")).toBe(true);
    expect(popup.textContent).toContain("Routes each token to a few experts.");
    expect(popup.textContent).not.toContain("A later sense.");
    expect(popup.textContent).toContain("p. 3");
  });

  it("shows nothing with hover previews off", async () => {
    const { popup, move, settle } = setupTerm({ hoverPreviews: false });
    move();
    await settle();
    expect(popup.classList.contains("rd-visible")).toBe(false);
  });

  it("shows nothing while text in the pages is selected", async () => {
    const { popup, run, move, settle } = setupTerm();
    const range = document.createRange();
    range.selectNodeContents(run);
    window.getSelection()!.addRange(range);
    move();
    await settle();
    expect(popup.classList.contains("rd-visible")).toBe(false);
  });

  it("lets a citation in the same run win", async () => {
    const { popup, move, settle, textCard } = setupTerm();
    mockRefTarget = (run) => ({ group: [run], ref: { kind: "numeric", start: 0, end: 7, numbers: [1] }, rect: () => new DOMRect() });
    move();
    await settle();
    expect(textCard).toHaveBeenCalled();
    expect(popup.textContent).not.toContain("Routes each token");
  });
});
