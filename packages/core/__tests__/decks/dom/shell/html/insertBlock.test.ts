/** @jest-environment jsdom */
// What inserting a block does in the HTML deck shell (QA B1, B6, B8): a new text block opens for typing with its placeholder selected and takes
// the deck's body size from the base CSS, new blocks do not stack on one spot, and an equation's TeX is edited in the properties.
import { parseDeck, type DeckRect } from "../../../../../src/decks/deckParse";
import { deckCanvasPx } from "../../../../../src/decks/deckSizes";
import { DECK, POSTER, host, workspace, settle, openWs, named, press, stage, lastChange } from "./shellHarness";

const SECTIONED = POSTER.replace("\n</section>", '\n<div data-block="intro" data-poster="section" data-column="0" style="left: 0px; top: 0px; width: 100px; height: 100px;"><h2>Intro</h2><p>Body</p></div>\n</section>');

const frameDoc = (): Document => host.querySelector<HTMLIFrameElement>("iframe.deck-editor-frame")!.contentDocument!;
const editorRoot = (): HTMLElement => host.querySelector<HTMLElement>(".deck-editor")!;
const rectOf = (html: string, id: string): DeckRect => parseDeck(html).model!.slides[0]!.blocks.find((block) => block.id === id)!.rect!;
const sourceOf = (html: string, id: string): string => { const block = parseDeck(html).model!.slides[0]!.blocks.find((b) => b.id === id)!; return html.slice(block.range.from, block.range.to); };
const texField = (): HTMLTextAreaElement | null => host.querySelector<HTMLTextAreaElement>("textarea.dsh-tex");
async function insert(label: string): Promise<void> {
  named(label)!.click();
  await settle();
}
function doubleClick(id: string, at = { x: 0, y: 0 }): void {
  host.querySelector(`[data-block-box="${id}"]`)!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: at.x, clientY: at.y }));
}

describe("inserting a text block (B1, B6)", () => {
  it("B6.1 opens the new block's leaf with the placeholder selected, and plain keys do not reach the shell", async () => {
    const onChange = await openWs();
    await insert("Text");
    expect(lastChange(onChange).label).toBe("Insert block");
    const leaf = frameDoc().querySelector<HTMLElement>('[data-block="text-1"] p')!;
    expect(leaf.getAttribute("contenteditable")).toBe("true");
    expect(frameDoc().getSelection()!.toString()).toBe("Text");
    expect(editorRoot().classList.contains("is-editing")).toBe(true);
    press("h");
    expect(editorRoot().classList.contains("is-hand")).toBe(false);
    // An untouched placeholder commits nothing; the key works again once the leaf is closed.
    const calls = onChange.mock.calls.length;
    workspace!.selectBlocks(["text-1"]);
    expect(onChange.mock.calls.length).toBe(calls);
    press("h");
    expect(editorRoot().classList.contains("is-hand")).toBe(true);
  });

  it("B6.1 typed text is one more step: undo takes it back, another undo removes the block", async () => {
    const onChange = await openWs();
    await insert("Text");
    frameDoc().querySelector<HTMLElement>('[data-block="text-1"] p')!.textContent = "Hello";
    workspace!.selectBlocks([]);
    expect(lastChange(onChange).label).toBe("Edit text");
    workspace!.undo();
    expect(sourceOf(lastChange(onChange).html, "text-1")).toContain("<p>Text</p>");
    workspace!.undo();
    expect(lastChange(onChange).html).toBe(DECK);
  });

  it.each([["a talk", DECK, ':where([data-deck="talk"] body){font-size:36px}'], ["a poster without sections", POSTER, ':where([data-deck="poster"] body){font-size:var(--poster-font-body,'], ["a sectioned poster", SECTIONED, ':where([data-deck="poster"] body){font-size:var(--poster-font-body,']])(
    "B1.2 on %s new text and equation blocks carry no size and the frame's base CSS sizes them", async (_name, deck, rule) => {
      const onChange = await openWs(deck);
      await insert("Text");
      await insert("Equation");
      const html = lastChange(onChange).html;
      expect(sourceOf(html, "text-1")).not.toContain("font-size");
      expect(html).toMatch(/<div data-math="display">E = mc\^2<\/div>/);
      expect(html.slice(html.indexOf("<body>"))).not.toContain("font-size");
      expect(frameDoc().querySelector("style[data-deck-base]")!.textContent).toContain(rule);
      expect(frameDoc().documentElement.hasAttribute("data-deck")).toBe(true);
    });
});

describe("where a new block lands (B8)", () => {
  it.each([["a talk", DECK], ["a poster", POSTER]])("B8.1 three inserts in a row on %s give three positions inside the canvas", async (_name, deck) => {
    const onChange = await openWs(deck);
    await insert("Text");
    await insert("Text");
    await insert("Text");
    const html = lastChange(onChange).html;
    const canvas = deckCanvasPx(parseDeck(html).model!.size!);
    const rects = ["text-1", "text-2", "text-3"].map((id) => rectOf(html, id));
    expect(new Set(rects.map((rect) => `${rect.left},${rect.top}`)).size).toBe(3);
    for (const rect of rects) {
      expect(rect.left).toBeGreaterThanOrEqual(0);
      expect(rect.top).toBeGreaterThanOrEqual(0);
      expect(rect.left + rect.width).toBeLessThanOrEqual(canvas.width);
      expect(rect.top + rect.height).toBeLessThanOrEqual(canvas.height);
    }
    expect(rects[1]!.left - rects[0]!.left).toBe(deck === DECK ? 24 : Math.round((canvas.width * 24) / 1080));
  });

  it("B8.1 a zoomed stage inserts at the centre of what it shows", async () => {
    const onChange = await openWs();
    workspace!.setZoom(1);
    const box = (left: number, top: number): DOMRect => ({ left, top, right: left, bottom: top, width: 0, height: 0, x: left, y: top, toJSON: () => ({}) });
    const viewport = workspace!.viewport;
    viewport.getBoundingClientRect = () => box(0, 0);
    stage().getBoundingClientRect = () => box(-1000, -500);
    Object.defineProperty(viewport, "clientWidth", { value: 800 });
    Object.defineProperty(viewport, "clientHeight", { value: 600 });
    await insert("Text");
    // The stage shows x 1000..1800 and y 500..1080 of the canvas; the block is 768 x 130.
    expect(rectOf(lastChange(onChange).html, "text-1")).toEqual({ left: 1016, top: 725, width: 768, height: 130 });
  });
});

describe("editing an equation's TeX (B1.3)", () => {
  function commitTex(value: string): void {
    const area = texField()!;
    area.value = value;
    area.dispatchEvent(new Event("change", { bubbles: true }));
  }

  it.each([["a talk", DECK], ["a poster without sections", POSTER]])("B1.3 on %s a double-click on a free equation block opens its TeX field, which commits one step", async (_name, deck) => {
    const onChange = await openWs(deck);
    await insert("Equation");
    workspace!.selectBlocks([]);
    expect(texField()).toBeNull();
    doubleClick("equation-1");
    expect(document.activeElement).toBe(texField());
    expect(texField()!.value).toBe("E = mc^2");
    const calls = onChange.mock.calls.length;
    commitTex("a^2 + b^2");
    expect(onChange.mock.calls.length).toBe(calls + 1);
    expect(lastChange(onChange).label).toBe("Edit equation");
    expect(sourceOf(lastChange(onChange).html, "equation-1")).toContain('<div data-math="display">a^2 + b^2</div>');
  });

  it("B1.3 on a sectioned poster the equation of a section is edited from the section's properties and by a double-click on it", async () => {
    const onChange = await openWs(SECTIONED);
    await insert("Equation");
    expect(sourceOf(lastChange(onChange).html, "intro")).toContain('<div data-math="display">E = mc^2</div>');
    expect(texField()!.value).toBe("E = mc^2");
    named("Poster")!.click();
    const math = frameDoc().querySelector<HTMLElement>('[data-block="intro"] [data-math]')!;
    math.getBoundingClientRect = () => ({ left: 10, top: 200, right: 110, bottom: 260, width: 100, height: 60, x: 10, y: 200, toJSON: () => ({}) });
    doubleClick("intro", { x: 50, y: 230 });
    expect(document.activeElement).toBe(texField());
    expect(texField()!.closest<HTMLElement>(".dw-props")!.hidden).toBe(false);
    commitTex("x = 1");
    expect(lastChange(onChange).label).toBe("Edit equation");
    expect(sourceOf(lastChange(onChange).html, "intro")).toContain('<h2>Intro</h2><p>Body</p><div data-math="display">x = 1</div>');
  });

  it("B1.3 a double-click on a section's text still edits the text", async () => {
    await openWs(SECTIONED);
    await insert("Equation");
    doubleClick("intro", { x: 50, y: 20 });
    expect(frameDoc().querySelector('[data-block="intro"] h2')!.getAttribute("contenteditable")).toBe("true");
  });
});
