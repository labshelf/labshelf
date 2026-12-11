/** @jest-environment jsdom */
// Package G: the Grid mode of an HTML talk (shell/html/grid.ts over slideGridCells.ts), driven through openDeckWorkspace.
// Acceptance ids: G.1 the toggle and the kept mode, G.2 cells and open, G.3 edits as one undo step, G.5 lazy thumbnails.
import { closeMenu } from "../../../../../src/ui/dom/index";
import { parseDeck } from "../../../../../src/decks/deckParse";
import { createHtmlGrid, needsThumb, slideThumbSource } from "../../../../../src/decks/dom/shell/html/grid";
import type { ShellContext } from "../../../../../src/decks/dom/shell/html/types";
import { DECK, POSTER, THEME, MOD, host, workspace, settle, openWs, root, headerButton, press, lastChange, stage } from "./shellHarness";

const slide = (name: string): string => `<section data-slide>\n<div data-block="${name}" style="left: 120px; top: 320px; width: 1680px; height: 600px;"><p>${name}</p></div>\n</section>`;
// Three slides, each named by its one block: the order of the names is the order of the slides.
const THREE = DECK.replace(/<section data-slide>[\s\S]*<\/section>/, [slide("one"), slide("two"), slide("three")].join("\n"));
const order = (html: string): string[] => parseDeck(html).model!.slides.map((s) => s.blocks[0]!.id.replace(/-\d+$/, ""));

const grid = (): HTMLElement => host.querySelector<HTMLElement>(".dw-slide-grid")!;
const cells = (): HTMLElement[] => [...grid().querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];
const selected = (): number => cells().findIndex((cell) => cell.getAttribute("aria-selected") === "true");
const fire = (el: Element, type: string, init: MouseEventInit = {}): void => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init })); };
const menuItem = (label: string): HTMLButtonElement => [...document.querySelectorAll<HTMLButtonElement>(".ls-menu .ls-menu-item")].find((item) => item.textContent?.trim() === label)!;

async function openGrid(html: string = THREE, extra: Parameters<typeof openWs>[1] = {}) {
  const onChange = await openWs(html, extra);
  headerButton("Grid")!.click();
  await settle();
  return onChange;
}

afterEach(() => { closeMenu(); });

describe("the Grid toggle of an HTML talk", () => {
  it("G.1 a talk has a Grid tab that names its shortcut; a poster has none", async () => {
    await openWs();
    expect(headerButton("Grid")!.title).toBe("Grid (G)");
    workspace!.destroy();
    await openWs(POSTER);
    expect(headerButton("Grid")).toBeNull();
    expect(host.querySelector(".dw-slide-grid")).toBeNull();
    press("g");
    expect(root().dataset["mode"]).toBe("visual");
  });

  it("G.1 the tab shows the grid in place of the stage, and pressed again goes back to Visual", async () => {
    await openGrid();
    expect(root().dataset["mode"]).toBe("grid");
    expect(root().dataset["grid"]).toBe("true");
    expect(headerButton("Grid")!.getAttribute("aria-selected")).toBe("true");
    expect(grid().parentElement!.classList.contains("dw-stage-column")).toBe(true);
    expect(document.activeElement).toBe(cells()[0]);
    headerButton("Grid")!.click();
    expect(root().dataset["mode"]).toBe("visual");
    expect(root().dataset["grid"]).toBe("false");
  });

  it("G.1 G toggles the grid and Escape leaves it", async () => {
    await openWs(THREE);
    press("g");
    expect(root().dataset["mode"]).toBe("grid");
    press("Escape", {}, cells()[0]!);
    expect(root().dataset["mode"]).toBe("visual");
    press("g");
    press("g", {}, cells()[0]!);
    expect(root().dataset["mode"]).toBe("visual");
  });

  it("G.1 Grid and Code are exclusive", async () => {
    await openGrid();
    headerButton("Code")!.click();
    await settle();
    expect(root().dataset["mode"]).toBe("code");
    expect(root().dataset["grid"]).toBe("false");
    expect(host.querySelector("[aria-label='Deck source']")).not.toBeNull();
    headerButton("Grid")!.click();
    await settle();
    expect(root().dataset["mode"]).toBe("grid");
    expect(headerButton("Code")!.getAttribute("aria-selected")).toBe("false");
    expect(host.querySelector("[aria-label='Deck source']")!.closest("[hidden]")).not.toBeNull();
  });

  it("G.1 the mode is written to the mode port and a kept Grid opens in Grid", async () => {
    const written: string[] = [];
    await openGrid(THREE, { mode: { read: () => undefined, write: (mode) => written.push(mode) } });
    expect(written).toEqual(["grid"]);
    workspace!.destroy();
    await openWs(THREE, { mode: { read: () => "grid", write: () => undefined } });
    expect(root().dataset["mode"]).toBe("grid");
    expect(cells()).toHaveLength(3);
  });

  it("G.1 the stage's keys are off in Grid: Delete outside a cell deletes nothing", async () => {
    const onChange = await openWs();
    workspace!.selectBlocks(["a"]);
    headerButton("Grid")!.click();
    press("Delete", {}, root());
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("the grid's cells", () => {
  it("G.2 one numbered cell per slide in order, named Slide n of m, the current one marked", async () => {
    await openWs(THREE);
    workspace!.selectSlide(1);
    headerButton("Grid")!.click();
    expect(cells().map((cell) => cell.querySelector(".dsh-grid-number")!.textContent)).toEqual(["1", "2", "3"]);
    expect(cells().map((cell) => cell.getAttribute("aria-label"))).toEqual(["Slide 1 of 3", "Slide 2 of 3", "Slide 3 of 3"]);
    expect(selected()).toBe(1);
    expect(cells().map((cell) => cell.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("G.2 arrows, Home and End move the current slide and the focus with it", async () => {
    await openGrid();
    press("ArrowRight", {}, cells()[0]!);
    expect(selected()).toBe(1);
    expect(document.activeElement).toBe(cells()[1]);
    press("End", {}, cells()[1]!);
    expect(workspace!.currentSlide()).toBe(2);
    press("Home", {}, cells()[2]!);
    expect(document.activeElement).toBe(cells()[0]);
  });

  it("G.2 ArrowDown moves by a row of the laid-out cells", async () => {
    await openGrid();
    // Two cells a row: the third starts the second row.
    cells().forEach((cell, index) => { cell.parentElement!.getBoundingClientRect = () => ({ top: index < 2 ? 0 : 100 }) as DOMRect; });
    press("ArrowDown", {}, cells()[0]!);
    expect(workspace!.currentSlide()).toBe(2);
    press("ArrowUp", {}, cells()[2]!);
    expect(workspace!.currentSlide()).toBe(0);
  });

  it("G.2 Enter and a double-click open the slide in Visual", async () => {
    await openGrid();
    press("Enter", {}, cells()[2]!);
    expect(root().dataset["mode"]).toBe("visual");
    expect(workspace!.currentSlide()).toBe(2);
    expect(document.activeElement).toBe(stage());
    headerButton("Grid")!.click();
    fire(cells()[1]!, "dblclick");
    expect(root().dataset["mode"]).toBe("visual");
    expect(workspace!.currentSlide()).toBe(1);
  });
});

describe("the grid's edits", () => {
  it("G.3 Alt+ArrowRight moves the slide as one undo step and keeps it current and focused", async () => {
    const onChange = await openGrid();
    press("ArrowRight", { altKey: true }, cells()[0]!);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(order(lastChange(onChange).html)).toEqual(["two", "one", "three"]);
    expect(workspace!.currentSlide()).toBe(1);
    expect(document.activeElement).toBe(cells()[1]);
    press("z", MOD, cells()[1]!);
    expect(order(lastChange(onChange).html)).toEqual(["one", "two", "three"]);
    expect(root().dataset["mode"]).toBe("grid");
  });

  it("G.3 dragging the first cell onto the far half of the last moves it there", async () => {
    const onChange = await openGrid();
    const last = cells()[2]!.parentElement!;
    last.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 60, right: 100, bottom: 60, x: 0, y: 0, toJSON: () => ({}) });
    fire(cells()[0]!.parentElement!, "dragstart");
    fire(last, "dragover", { clientX: 90 });
    expect(last.classList.contains("is-drop-after")).toBe(true);
    fire(last, "drop", { clientX: 90 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(order(lastChange(onChange).html)).toEqual(["two", "three", "one"]);
    expect(workspace!.currentSlide()).toBe(2);
  });

  it("G.3 Mod+D duplicates the cell's slide and Delete deletes it, each once", async () => {
    const onChange = await openGrid();
    press("d", MOD, cells()[1]!);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(order(lastChange(onChange).html)).toEqual(["one", "two", "two", "three"]);
    expect(document.activeElement).toBe(cells()[2]);
    press("Delete", {}, cells()[2]!);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(order(lastChange(onChange).html)).toEqual(["one", "two", "three"]);
    expect(document.activeElement).toBe(cells()[selected()]);
  });

  it("G.3 the last slide is never deleted, by key or by menu", async () => {
    const onChange = await openGrid(DECK.replace(/<section data-slide>[\s\S]*<\/section>/, slide("one")));
    press("Delete", {}, cells()[0]!);
    press("Backspace", {}, cells()[0]!);
    expect(onChange).not.toHaveBeenCalled();
    fire(cells()[0]!, "contextmenu");
    expect(menuItem("Delete").disabled).toBe(true);
  });

  it("G.3 the cell menu duplicates, deletes, moves and adds a slide after", async () => {
    const onChange = await openGrid();
    const more = (index: number): HTMLElement => cells()[index]!.parentElement!.querySelector<HTMLElement>(".dsh-grid-actions")!;
    more(0).click();
    expect(menuItem("Move left").disabled).toBe(true);
    menuItem("Move right").click();
    expect(order(lastChange(onChange).html)).toEqual(["two", "one", "three"]);
    expect(document.activeElement).toBe(cells()[1]);
    more(2).click();
    menuItem("Delete").click();
    expect(order(lastChange(onChange).html)).toEqual(["two", "one"]);
    more(0).click();
    menuItem("Duplicate").click();
    expect(order(lastChange(onChange).html)).toEqual(["two", "two", "one"]);
    const before = onChange.mock.calls.length;
    more(0).click();
    menuItem("New slide after").click();
    document.querySelector<HTMLButtonElement>(".ls-menu .ls-menu-item")!.click();
    expect(onChange).toHaveBeenCalledTimes(before + 1);
    const slides = parseDeck(lastChange(onChange).html).model!.slides;
    expect(slides).toHaveLength(4);
    expect(order(lastChange(onChange).html).filter((name) => name === "two" || name === "one")).toEqual(["two", "two", "one"]);
    expect(slides[0]!.blocks[0]!.id).toBe("two");
    expect(workspace!.currentSlide()).toBe(1);
    expect(document.activeElement).toBe(cells()[1]);
  });
});

describe("the grid's thumbnails", () => {
  it("G.5 a thumbnail is drawn only in view and only when its slide changed", () => {
    expect(needsThumb({ visible: false, drawn: undefined }, "a")).toBe(false);
    expect(needsThumb({ visible: true, drawn: undefined }, "a")).toBe(true);
    expect(needsThumb({ visible: true, drawn: "a" }, "a")).toBe(false);
    expect(needsThumb({ visible: true, drawn: "a" }, "b")).toBe(true);
  });

  it("G.5 a slide's source is its own HTML, the theme and the size: another slide's edit leaves it", () => {
    const view = (html: string, theme = THEME) => ({ html, theme, model: parseDeck(html).model });
    const edited = THREE.replace("<p>one</p>", "<p>changed</p>");
    expect(slideThumbSource(view(edited), 0)).not.toBe(slideThumbSource(view(THREE), 0));
    expect(slideThumbSource(view(edited), 1)).toBe(slideThumbSource(view(THREE), 1));
    expect(slideThumbSource(view(THREE, "body{}"), 1)).not.toBe(slideThumbSource(view(THREE), 1));
  });

  it("G.5 with an observer, only the cells it reports in view ask for a thumbnail, and again only after their slide changes", async () => {
    const observers: Array<{ run: IntersectionObserverCallback; targets: Element[] }> = [];
    const original = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class { targets: Element[] = []; constructor(public run: IntersectionObserverCallback) { observers.push(this); } observe(el: Element) { this.targets.push(el); } unobserve() { /* not needed */ } disconnect() { /* not needed */ } } as unknown as typeof IntersectionObserver;
    try {
      const view = { html: THREE, theme: THEME, model: parseDeck(THREE).model, slide: 0, readOnly: false };
      const ctx = { view, options: {}, editor: { selectSlide: () => undefined } } as unknown as ShellContext;
      const asked: number[] = [];
      const made = createHtmlGrid(ctx, { thumbnail: async (index) => { asked.push(index); return `data:image/png;base64,${index}${asked.length}`; }, srcdoc: async () => null }, () => undefined);
      document.body.append(made.element);
      made.render();
      const boxes = [...made.element.querySelectorAll<HTMLElement>(".dsh-grid-thumb")];
      expect(observers[0]!.targets).toEqual(boxes);
      expect(boxes.map((box) => box.style.aspectRatio)).toEqual(["1920 / 1080", "1920 / 1080", "1920 / 1080"]);
      expect(asked).toEqual([]);
      const report = (index: number, isIntersecting: boolean): void => observers[0]!.run([{ target: boxes[index]!, isIntersecting } as unknown as IntersectionObserverEntry], observers[0] as unknown as IntersectionObserver);
      report(1, true);
      await settle();
      expect(asked).toEqual([1]);
      expect(made.element.querySelectorAll("img")).toHaveLength(1);
      expect(boxes[1]!.querySelector("img")!.getAttribute("src")).toBe("data:image/png;base64,11");
      made.render();
      expect(asked).toEqual([1]);
      const html = THREE.replace("<p>two</p>", "<p>changed</p>");
      Object.assign(view, { html, model: parseDeck(html).model });
      made.render();
      await settle();
      expect(asked).toEqual([1, 1]);
      // The rebuilt cell keeps its box, and so its image, until the new one is drawn over it.
      expect(made.element.querySelectorAll<HTMLElement>(".dsh-grid-thumb")[1]).toBe(boxes[1]);
      expect(boxes[1]!.querySelector("img")!.getAttribute("src")).toBe("data:image/png;base64,12");
      report(1, false);
      Object.assign(view, { theme: "body{}" });
      made.render();
      expect(asked).toEqual([1, 1]);
      made.destroy();
    } finally {
      globalThis.IntersectionObserver = original;
    }
  });
});
