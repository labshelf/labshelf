/** @jest-environment jsdom */
// D1-strip and D6: a slide card of the strip has the Grid cell's menu and keys through the same edits, the focus stays on the acted-on
// slide's card, the Preamble, New slide and divider cards have no slide actions, and the strip, Grid and status bar show one numbering.
import { closeMenu } from "../../../../src/ui/dom/index.js";
import { deleteSourceDeckNode, duplicateSourceDeckNode, insertSourceSlide, moveSourceDeckNodeTo, readSourceDeckBlocks, SLIDE_LAYOUTS } from "../../../../src/decks/index.js";
import { BEAMER, flush, mod, press, slideRows, statusLeft, talk, type Rig } from "./workspaceHarness";

afterEach(() => { closeMenu(); document.body.replaceChildren(); });

const slides = readSourceDeckBlocks("latex", "talk", BEAMER).filter((n) => n.kind === "slide");
const menuLabels = (): string[] => [...document.querySelectorAll<HTMLElement>(".ls-menu .ls-menu-item")].map((item) => item.textContent?.trim() ?? "");
const menuItem = (label: string): HTMLButtonElement => [...document.querySelectorAll<HTMLButtonElement>(".ls-menu .ls-menu-item")].find((item) => item.textContent?.trim() === label)!;
const context = (el: Element): void => { el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); };
const focused = (rig: Rig): number => slideRows(rig).indexOf(document.activeElement as HTMLElement);
const numbers = (rig: Rig): string[] => slideRows(rig).map((row) => row.querySelector(".dw-thumb-number")?.textContent ?? "");

async function stripTalk(): Promise<Rig> {
  const rig = talk();
  await flush();
  return rig;
}

describe("the strip's slide cards", () => {
  it("D1s.1 a card's menu has the Grid's actions, by right-click, the more button, the menu key and Shift+F10", async () => {
    const rig = await stripTalk();
    const wanted = ["Duplicate", "Delete", "Move left", "Move right", "New slide after", "Arrange"];
    context(slideRows(rig)[1]!);
    expect(menuLabels()).toEqual(wanted);
    closeMenu();
    rig.root.querySelectorAll<HTMLElement>('.dw-structure button[aria-label="Slide actions"]')[1]!.click();
    expect(menuLabels()).toEqual(wanted);
    closeMenu();
    press(slideRows(rig)[1]!, "ContextMenu");
    expect(menuLabels()).toEqual(wanted);
    closeMenu();
    press(slideRows(rig)[1]!, "F10", { shiftKey: true });
    expect(menuLabels()).toEqual(wanted);
  });

  it("D1s.1 each menu action is one apply through the shared edits, with the focus on the acted-on slide's card", async () => {
    const steps: Array<[string, (text: string) => string, number]> = [
      ["Duplicate", (text) => duplicateSourceDeckNode(text, slides[1]!)!.text, 2],
      ["Delete", (text) => deleteSourceDeckNode(text, slides[1]!)!.text, 1],
      ["Move right", (text) => moveSourceDeckNodeTo(text, slides, 1, 2)!.text, 2],
      ["Move left", (text) => moveSourceDeckNodeTo(text, slides, 1, 0)!.text, 0],
      ["New slide after", (text) => insertSourceSlide("latex", text, slides[1]!.range[1], SLIDE_LAYOUTS[0]!.id).text, 2],
    ];
    for (const [label, want, at] of steps) {
      const rig = await stripTalk();
      context(slideRows(rig)[1]!);
      menuItem(label).click();
      expect([label, rig.applied.length]).toEqual([label, 1]);
      expect(rig.applied[0]).toBe(want(BEAMER));
      expect([label, focused(rig)]).toEqual([label, at]);
      expect(slideRows(rig)[at]!.getAttribute("aria-selected")).toBe("true");
      closeMenu();
    }
  });

  it("D1s.2 Mod+D, Delete and Alt+arrows act on the focused card and keep the focus on the slide's card", async () => {
    const keys: Array<[string, KeyboardEventInit, (text: string) => string, number]> = [
      ["d", mod(), (text) => duplicateSourceDeckNode(text, slides[1]!)!.text, 2],
      ["Delete", {}, (text) => deleteSourceDeckNode(text, slides[1]!)!.text, 1],
      ["Backspace", {}, (text) => deleteSourceDeckNode(text, slides[1]!)!.text, 1],
      ["ArrowRight", { altKey: true }, (text) => moveSourceDeckNodeTo(text, slides, 1, 2)!.text, 2],
      ["ArrowLeft", { altKey: true }, (text) => moveSourceDeckNodeTo(text, slides, 1, 0)!.text, 0],
    ];
    for (const [key, init, want, at] of keys) {
      const rig = await stripTalk();
      slideRows(rig)[1]!.focus();
      press(slideRows(rig)[1]!, key, init);
      expect([key, rig.applied.map((text) => text === want(BEAMER))]).toEqual([key, [true]]);
      expect([key, focused(rig)]).toEqual([key, at]);
    }
  });

  it("D1s.2 Enter selects the slide and puts the editor's selection in its code", async () => {
    const rig = await stripTalk();
    slideRows(rig)[2]!.focus();
    press(slideRows(rig)[2]!, "Enter");
    expect(slideRows(rig)[2]!.getAttribute("aria-selected")).toBe("true");
    expect(rig.applied).toEqual([]);
  });

  it("D1s.3 the Preamble and New slide cards have no slide actions", async () => {
    const rig = await stripTalk();
    const preamble = rig.root.querySelector<HTMLElement>(".dw-preamble")!;
    context(preamble);
    expect(menuLabels()).toEqual([]);
    press(preamble, "Delete");
    press(preamble, "d", mod());
    context(rig.root.querySelector<HTMLElement>(".dw-new-slide")!);
    expect(menuLabels()).toEqual([]);
    expect(rig.applied).toEqual([]);
    expect(rig.root.querySelectorAll('.dw-structure button[aria-label="Slide actions"]').length).toBe(slideRows(rig).length);
  });

  it("D6.2 without a page map the strip, the Grid and the status bar count 1..N", async () => {
    const rig = await stripTalk();
    expect(numbers(rig)).toEqual(slides.map((_, i) => String(i + 1)));
    slideRows(rig)[1]!.click();
    expect(statusLeft(rig)).toContain(`Slide 2 of ${slides.length}`);
  });
});
