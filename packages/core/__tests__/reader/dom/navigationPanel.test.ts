/** @jest-environment jsdom */
// Checks the reader's navigation popover: it opens under its anchor with the last view shown, switches between the outline and the
// pages, and closes when an entry is followed, on a second toggle or from outside.
import { NavigationPanel } from "../../../src/reader/dom/navigationPanel";
import { closePopover, isPopoverOpen } from "../../../src/reader/dom/elements";
import type { ReaderContext } from "../../../src/reader/dom/readerSession";
import type { ThemeController } from "../../../src/reader/dom/theme";

class FakeIntersectionObserver {
  observe(): void { /* jsdom has no layout */ }
  unobserve(): void { /* nothing observed */ }
  disconnect(): void { /* nothing observed */ }
}

function setup(outline: unknown[] | null = [{ title: "Introduction", dest: "intro", items: [] }]) {
  document.body.innerHTML = '<button id="anchor"></button>';
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = FakeIntersectionObserver;
  // jsdom has no layout, so no scrollIntoView.
  Element.prototype.scrollIntoView = jest.fn();
  const goToDestination = jest.fn(async () => undefined);
  const pdfDocument = {
    numPages: 2,
    getOutline: jest.fn(async () => outline),
    getDestination: jest.fn(async () => [{ num: 1 }]),
    getPageIndex: jest.fn(async () => 0),
    getPage: jest.fn(async () => ({ getViewport: () => ({ width: 100, height: 140 }) })),
  };
  const ctx = {
    pdfDocument,
    pdfViewer: { currentPageNumber: 1 },
    linkService: { goToDestination },
    eventBus: { on: jest.fn() },
    host: { post: jest.fn() },
  } as unknown as ReaderContext;
  const theme = { onPageColorsChange: jest.fn(), pageColors: null } as unknown as ThemeController;
  const goToPage = jest.fn();
  const panel = new NavigationPanel(ctx, theme, goToPage);
  const anchor = document.getElementById("anchor")!;
  return { panel, anchor, goToDestination, goToPage, pdfDocument };
}

const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) { await Promise.resolve(); } };

afterEach(() => closePopover());

it("opens on the outline under its anchor and closes on a second toggle", async () => {
  const { panel, anchor } = setup();
  panel.toggle(anchor);
  expect(panel.isOpen).toBe(true);
  expect(isPopoverOpen()).toBe(true);
  expect(document.querySelector(".rd-popover")?.contains(panel.el)).toBe(true);
  expect(panel.shown).toBe("outline");
  await flush();
  expect(panel.el.querySelector(".rd-outline-title")?.textContent).toBe("Introduction");
  panel.toggle(anchor);
  expect(panel.isOpen).toBe(false);
  expect(document.querySelector(".rd-popover")).toBeNull();
});

it("follows an outline entry and closes", async () => {
  const { panel, anchor, goToDestination } = setup();
  panel.toggle(anchor);
  await flush();
  panel.el.querySelector<HTMLElement>(".rd-outline-item")!.click();
  expect(goToDestination).toHaveBeenCalledWith("intro");
  expect(panel.isOpen).toBe(false);
});

it("switches to the pages, jumps to a picked page, closes, and reopens on the pages", async () => {
  const { panel, anchor, goToPage } = setup();
  panel.toggle(anchor);
  panel.el.querySelector<HTMLButtonElement>('[role="tab"]:nth-child(2)')!.click();
  expect(panel.shown).toBe("pages");
  await flush();
  const thumbs = panel.el.querySelectorAll<HTMLElement>(".rd-thumb");
  expect(thumbs).toHaveLength(2);
  thumbs[1]!.click();
  expect(goToPage).toHaveBeenCalledWith(2);
  expect(panel.isOpen).toBe(false);
  panel.toggle(anchor);
  expect(panel.shown).toBe("pages");
  expect(panel.el.querySelector<HTMLElement>(".rd-thumbs")!.hidden).toBe(false);
});

it("closes when the reader clicks outside it", () => {
  const { panel, anchor } = setup();
  panel.toggle(anchor);
  document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  expect(panel.isOpen).toBe(false);
});
