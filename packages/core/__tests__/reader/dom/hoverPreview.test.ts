/**
 * @jest-environment jsdom
 */
// Checks that a link's hover preview stays shut while the reader selects text, so it cannot cover the selection bubble.
import { HoverPreview } from "../../../src/reader/dom/hoverPreview";

jest.mock("../../../src/reader/dom/hoverTarget", () => ({
  FLOAT_TITLES: {},
  findDestAnchor: (e: MouseEvent) => (e.target as Element).closest("a"),
  createDestHoverAnchor: (link: Element) => ({ group: [link], ref: null, rect: () => link.getBoundingClientRect() }),
  DestContent: class { prepare = async () => ({ title: "Reference", body: document.createElement("div"), copyText: null, jump: () => undefined }); },
  TextAnchors: class { setEquationContexts(): void { /* none */ } targetAt(): null { return null; } },
  renderTextContent: () => document.createElement("div"),
  runUnderPointer: () => null,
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
