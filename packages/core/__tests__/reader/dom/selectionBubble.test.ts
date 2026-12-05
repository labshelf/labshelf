/**
 * @jest-environment jsdom
 */
// Checks that the bubble's highlight action sends the selection's page rectangle, and that View in source and Comment show only while the shown root maps to its source.
import { SelectionBubble } from "../../../src/reader/dom/selectionBubble";
import type { ReaderContext } from "../../../src/reader/dom/readerSession";
import { closePopover } from "../../../src/reader/dom/elements";
import { Toolbar, type ToolbarActions } from "../../../src/reader/dom/toolbar";
import { AnnotationsTab } from "../../../src/reader/dom/sidebar";
import { GlossaryStore, type GlossaryDraft } from "../../../src/reader/dom/glossaryStore";

function setup(commentOn?: () => void, openCite?: (citation: { page: number; quote: string }) => void, addToNote?: () => void, preview = commentOn !== undefined, glossary?: GlossaryStore) {
  document.body.innerHTML = `<div id="selection-toolbar"></div>
    <div id="viewer"><div class="page" data-page-number="3"><div class="textLayer"><span id="s">Chain-of-thought prompting has several</span></div></div></div>`;
  const post = jest.fn();
  // A 1000 x 1000 px page showing a 500 x 500 pt PDF page (scale 2), the y axis flipped as in PDF space.
  const pageView = { viewport: {
    viewBox: [0, 0, 500, 500],
    convertToPdfPoint: (x: number, y: number) => [x / 2, 500 - y / 2],
    convertToViewportPoint: (x: number, y: number) => [x * 2, (500 - y) * 2],
  } };
  const ctx = { boot: { isMac: true, preview }, host: { post }, container: document.createElement("div"), pdfViewer: { currentPageNumber: 1, getPageView: () => pageView } } as unknown as ReaderContext;
  const bubble = new SelectionBubble(ctx, commentOn, addToNote, openCite, glossary);
  const text = document.getElementById("s")!.firstChild!;
  const range = document.createRange();
  range.selectNodeContents(text);
  const box = { left: 100, top: 200, right: 600, bottom: 230, width: 500, height: 30, x: 100, y: 200, toJSON: () => ({}) } as DOMRect;
  range.getBoundingClientRect = () => box;
  range.getClientRects = () => [box] as unknown as DOMRectList;
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  const page = document.querySelector<HTMLElement>(".page")!;
  Object.defineProperty(page, "clientWidth", { value: 1000 });
  Object.defineProperty(page, "clientHeight", { value: 1000 });
  page.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  return { post, bubble, ctx };
}

describe("SelectionBubble highlight", () => {
  it("sends the selected rectangle in page coordinates with the highlight", () => {
    const { post } = setup();
    document.querySelector<HTMLButtonElement>('button[title="Highlight yellow"]')!.click();
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      command: "createAnnotation",
      color: "yellow",
      position: { x: 0.1, y: 0.2, width: 0.5, height: 0.03 },
    }));
  });

  // QA 0.0.4 G18 F1 / H1: pdf.js ends a line with a <br>, which Range.toString() drops; the stored text kept "be-tween" and glued lines.
  it("stores the selected lines as prose: a line-end hyphen joined, lines separated by a space", () => {
    const { post } = setup();
    document.querySelector(".textLayer")!.innerHTML =
      '<span id="a">gap be-</span><br role="presentation"><span>tween page one.</span><br role="presentation"><span id="b">Echo fifth</span>';
    const range = document.createRange();
    range.setStart(document.getElementById("a")!.firstChild!, 0);
    const end = document.getElementById("b")!.firstChild as Text;
    range.setEnd(end, end.length);
    const box = { left: 100, top: 200, right: 600, bottom: 230, width: 500, height: 30, x: 100, y: 200, toJSON: () => ({}) } as DOMRect;
    range.getBoundingClientRect = () => box;
    range.getClientRects = () => [box] as unknown as DOMRectList;
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.querySelector<HTMLButtonElement>('button[title="Highlight yellow"]')!.click();
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ command: "createAnnotation", content: "gap between page one. Echo fifth" }));
  });
});

describe("SelectionBubble comment", () => {
  const commentButton = () => document.querySelector<HTMLButtonElement>('button[aria-label="Comment on the source"]')!;

  it("hides Comment until the shown root maps to its source", () => {
    const { bubble } = setup(jest.fn());
    expect(commentButton().hidden).toBe(true);
    bubble.setSourceLinked(true);
    expect(commentButton().hidden).toBe(false);
    bubble.setSourceLinked(false);
    expect(commentButton().hidden).toBe(true);
  });
});

describe("SelectionBubble view in source", () => {
  const sourceButton = () => document.querySelector<HTMLButtonElement>('button[aria-label="View in source"]');
  const separators = () => [...document.querySelectorAll<HTMLElement>("#selection-toolbar .ls-pill-sep")];

  it("is hidden until the shown root has source links, before Comment, and hides again", () => {
    const { bubble } = setup(jest.fn());
    const comment = document.querySelector('button[aria-label="Comment on the source"]')!;
    expect(sourceButton()!.hidden).toBe(true);
    expect(separators().at(-1)!.hidden).toBe(true);
    expect(sourceButton()!.nextElementSibling).toBe(comment);
    bubble.setSourceLinked(true);
    expect(sourceButton()!.hidden).toBe(false);
    expect(separators().at(-1)!.hidden).toBe(false);
    bubble.setSourceLinked(false);
    expect(sourceButton()!.hidden).toBe(true);
  });

  it("posts showSource with the point at the start of the selection, then clears it and hides the bubble", () => {
    const { bubble, post } = setup(jest.fn());
    bubble.setSourceLinked(true);
    document.getElementById("selection-toolbar")!.classList.add("rd-visible");
    sourceButton()!.click();
    // The first line starts at x 100 (+1), y 215 on the page: half of that in PDF points, the y measured from the top.
    expect(post).toHaveBeenCalledWith({ command: "showSource", point: { page: 3, x: 50.5, y: 107.5 } });
    expect(window.getSelection()!.toString()).toBe("");
    expect(document.getElementById("selection-toolbar")!.classList.contains("rd-visible")).toBe(false);
  });

  it("is absent outside a build preview", () => {
    setup();
    expect(sourceButton()).toBeNull();
  });
});


describe("SelectionBubble header tools", () => {
  it("underlines an existing selection with a persisted style", () => {
    const { post, bubble } = setup();
    bubble.setTool("underline");
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ command: "createAnnotation", style: "underline", pageNumber: 3 }));
  });

  it("clears the active tool on Escape", () => {
    const { bubble } = setup();
    window.getSelection()?.removeAllRanges();
    bubble.onToolChange = jest.fn();
    bubble.setTool("highlight");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(bubble.onToolChange).toHaveBeenLastCalledWith(null);
  });
});


it.each(["highlight", "underline"] as const)("uses the chosen colour for the header %s tool", (tool) => {
  const { post, bubble } = setup();
  bubble.setColor("pink");
  bubble.setTool(tool);
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ command: "createAnnotation", color: "pink", ...(tool === "underline" ? { style: "underline" } : {}) }));
});


it("places an unhighlighted note by clicking the page with Add note active", async () => {
  const { bubble, ctx, post } = setup();
  window.getSelection()?.removeAllRanges();
  ctx.container.append(document.getElementById("viewer")!);
  document.body.append(ctx.container);
  bubble.onPlaceNote = jest.fn();
  bubble.setTool("note");
  document.querySelector(".page")!.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0, clientX: 700, clientY: 400 }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(bubble.onPlaceNote).toHaveBeenCalledWith(3, 0.7, 0.4);
  expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ command: "createAnnotation" }));
});


describe("SelectionBubble cite", () => {
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("#selection-toolbar button")].filter((b) => !b.classList.contains("rd-color-btn"));

  it("shows Add to note and one quote button, with no Send to and no book-plus button", () => {
    setup(undefined, jest.fn(), jest.fn());
    expect(buttons().map((b) => b.getAttribute("aria-label"))).toEqual(["Add to note", "Cite…"]);
    expect(document.querySelector("#selection-toolbar")!.textContent).not.toMatch(/send to/i);
    expect(document.querySelectorAll("#selection-toolbar .ls-pill-sep")).toHaveLength(2);
  });

  const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>(".rd-popover .rd-menu-item")];
  const menuItem = (label: string) => menuItems().find((b) => b.textContent?.includes(label))!;

  afterEach(() => closePopover());

  it("shows a two-item menu when the quote button is clicked, without opening the popup yet", () => {
    const openCite = jest.fn();
    const { post } = setup(undefined, openCite);
    buttons().at(-1)!.click();
    expect(menuItems().map((b) => b.textContent?.trim())).toEqual(["Copy with citation", "Cite in a project…"]);
    expect(menuItems().every((b) => b.querySelector("svg"))).toBe(true);
    expect(openCite).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("copies the selection with its citation from the menu and hides the bubble", () => {
    const openCite = jest.fn();
    const { post } = setup(undefined, openCite);
    document.getElementById("selection-toolbar")!.classList.add("rd-visible");
    buttons().at(-1)!.click();
    menuItem("Copy with citation").click();
    expect(post).toHaveBeenCalledWith({ command: "copyWithCitation", text: "Chain-of-thought prompting has several", pageNumber: 3 });
    expect(openCite).not.toHaveBeenCalled();
    expect(document.querySelector(".rd-popover")).toBeNull();
    expect(document.getElementById("selection-toolbar")!.classList.contains("rd-visible")).toBe(false);
  });

  it("opens the cite popup with the page and passage from the menu", () => {
    const openCite = jest.fn();
    const { post } = setup(undefined, openCite);
    buttons().at(-1)!.click();
    menuItem("Cite in a project…").click();
    expect(openCite).toHaveBeenCalledWith({ page: 3, quote: "Chain-of-thought prompting has several" });
    expect(post).not.toHaveBeenCalled();
  });

  it("uses the selection captured at the click even when it is gone by the time an item is chosen", () => {
    const openCite = jest.fn();
    setup(undefined, openCite);
    buttons().at(-1)!.click();
    window.getSelection()!.removeAllRanges();
    menuItem("Cite in a project…").click();
    expect(openCite).toHaveBeenCalledWith({ page: 3, quote: "Chain-of-thought prompting has several" });
  });

  it("closes the menu on Escape and keeps the quote button usable", () => {
    const { post } = setup(undefined, jest.fn());
    buttons().at(-1)!.click();
    menuItem("Copy with citation").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".rd-popover")).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it("does not show the bubble again after an item is chosen with the mouse", async () => {
    setup(undefined, jest.fn());
    buttons().at(-1)!.click();
    const item = menuItem("Copy with citation");
    item.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    item.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.getElementById("selection-toolbar")!.classList.contains("rd-visible")).toBe(false);
  });

  it("copies with citation when there is no cite opener", () => {
    const { post } = setup();
    expect(buttons()).toHaveLength(1);
    buttons()[0]!.click();
    expect(post).toHaveBeenCalledWith({ command: "copyWithCitation", text: "Chain-of-thought prompting has several", pageNumber: 3 });
  });
});


describe("the same quote menu on the toolbar and on a highlight", () => {
  const items = () => [...document.querySelectorAll<HTMLButtonElement>(".rd-popover .rd-menu-item")];
  const item = (label: string) => items().find((b) => b.textContent?.includes(label))!;
  afterEach(() => closePopover());

  function toolbarWith(extra: Partial<ToolbarActions>) {
    document.body.innerHTML = `<div id="pdf-shell"><div id="toolbar"></div></div>`;
    const noop = () => undefined;
    const actions: ToolbarActions = { toggleSidebar: noop, toggleNavigation: noop, previousPage: noop, nextPage: noop, toggleDetails: noop, selectTool: noop, selectColor: noop, openFind: noop, toggleBoxTool: noop, openAppearance: noop, openCheatsheet: noop, ...extra };
    new Toolbar(document.createElement("div"), false, true, actions);
    return document.querySelector<HTMLButtonElement>('#toolbar button[aria-label="Cite…"]')!;
  }

  it("toolbar: Cite… shows Copy citation and Cite in a project…", () => {
    const copyCitation = jest.fn();
    const citeInProject = jest.fn();
    const button = toolbarWith({ copyCitation, citeInProject });
    button.click();
    expect(items().map((b) => b.textContent?.trim())).toEqual(["Copy citation", "Cite in a project…"]);
    expect(citeInProject).not.toHaveBeenCalled();
    item("Copy citation").click();
    expect(copyCitation).toHaveBeenCalledTimes(1);
    expect(citeInProject).not.toHaveBeenCalled();
    button.click();
    item("Cite in a project…").click();
    expect(citeInProject).toHaveBeenCalledTimes(1);
  });

  it("highlight: Cite… shows the menu with the highlight's page and text", () => {
    const post = jest.fn();
    const openCite = jest.fn();
    const tab = new AnnotationsTab({ post } as never, jest.fn(), openCite);
    document.body.append(tab.el);
    tab.setAnnotations([{ id: "a1", type: "highlight", pageNumber: 5, color: "yellow", content: "Shelves bend." } as never]);
    const button = tab.el.querySelector<HTMLButtonElement>('button[title="Cite…"]')!;
    button.click();
    expect(items().map((b) => b.textContent?.trim())).toEqual(["Copy with citation", "Cite in a project…"]);
    expect(openCite).not.toHaveBeenCalled();
    item("Copy with citation").click();
    expect(post).toHaveBeenCalledWith({ command: "copyWithCitation", text: "Shelves bend.", pageNumber: 5 });
    button.click();
    item("Cite in a project…").click();
    expect(openCite).toHaveBeenCalledWith(5, "Shelves bend.");
  });
});


// QA 0.0.4 G09 H4: a highlight whose selection crosses a page break gives each page only its own selected lines and text.
describe("SelectionBubble highlight across a page break", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    delete (Range.prototype as Partial<Range>).getClientRects;
    delete (Range.prototype as Partial<Range>).getBoundingClientRect;
  });

  type Box = { left: number; top: number; right: number; bottom: number };

  const toRect = (b: Box): DOMRect => ({ ...b, x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top, toJSON: () => ({}) }) as DOMRect;

  /**
   * A fake layout of two 1000 x 1000 px pages 10 px apart, as pdf.js lays them out: a page's canvas wrapper and
   * annotation layer cover the whole page, and so does the text layer's `endOfContent` box while a selection is made.
   * A range's client rects are the boxes of the laid-out elements it touches, as in a browser, so a range that runs from
   * page 1 into page 2 includes page 1's annotation layer and page 2's canvas wrapper.
   */
  function setupAcrossPages() {
    document.body.innerHTML = `<div id="selection-toolbar"></div>
      <div id="viewer">
        <div class="page" data-page-number="1"><div class="canvasWrapper"></div><div class="textLayer"><span id="p1a">Earlier lines of the page.</span><span id="p1b">Subsequent research broadened</span><div class="endOfContent"></div></div><div class="annotationLayer"></div></div>
        <div class="page" data-page-number="2"><div class="canvasWrapper"></div><div class="textLayer"><span id="p2a">Related configurations, such as</span><span id="p2b">later lines of the page.</span><div class="endOfContent"></div></div><div class="annotationLayer"></div></div>
      </div>`;
    const layout = new Map<Element, Box>();
    const place = (selector: string, box: Box) => { layout.set(document.querySelector(selector)!, box); };
    const pages = [...document.querySelectorAll<HTMLElement>(".page")];
    pages.forEach((page, i) => {
      Object.defineProperty(page, "clientWidth", { value: 1000 });
      Object.defineProperty(page, "clientHeight", { value: 1000 });
      const top = i * 1010;
      layout.set(page, { left: 0, top, right: 1000, bottom: top + 1000 });
      for (const layer of page.querySelectorAll(".canvasWrapper, .endOfContent, .annotationLayer")) { layout.set(layer, { left: 0, top, right: 1000, bottom: top + 1000 }); }
    });
    place("#p1a", { left: 100, top: 100, right: 600, bottom: 120 });
    place("#p1b", { left: 100, top: 700, right: 600, bottom: 720 });
    place("#p2a", { left: 100, top: 1110, right: 600, bottom: 1130 });
    place("#p2b", { left: 100, top: 1200, right: 600, bottom: 1220 });
    const leaves = [...document.querySelectorAll("#viewer span, #viewer .canvasWrapper, #viewer .endOfContent, #viewer .annotationLayer")];
    jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return toRect(layout.get(this) ?? { left: 0, top: 0, right: 0, bottom: 0 });
    });
    const clientRects = (range: Range): DOMRect[] => leaves.filter((el) => range.intersectsNode(el)).map((el) => toRect(layout.get(el)!));
    // jsdom lays nothing out and has no Range.getClientRects; afterEach removes these.
    Range.prototype.getClientRects = function (this: Range) { return clientRects(this) as unknown as DOMRectList; };
    Range.prototype.getBoundingClientRect = function (this: Range) {
      const rects = clientRects(this);
      if (rects.length === 0) { return toRect({ left: 0, top: 0, right: 0, bottom: 0 }); }
      return toRect({
        left: Math.min(...rects.map((r) => r.left)), top: Math.min(...rects.map((r) => r.top)),
        right: Math.max(...rects.map((r) => r.right)), bottom: Math.max(...rects.map((r) => r.bottom)),
      });
    };
    const post = jest.fn();
    const ctx = { boot: { isMac: true, preview: false }, host: { post }, container: document.createElement("div"), pdfViewer: { currentPageNumber: 1 } } as unknown as ReaderContext;
    new SelectionBubble(ctx);
    // From the start of the last line of page 1 to the end of the first line of page 2.
    const range = document.createRange();
    range.setStart(document.getElementById("p1b")!.firstChild!, 0);
    const end = document.getElementById("p2a")!.firstChild as Text;
    range.setEnd(end, end.length);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    return { post };
  }


  it("highlights a selection across a page break as one highlight per page, each with its own lines and text", () => {
    const { post } = setupAcrossPages();
    document.querySelector<HTMLButtonElement>('button[title="Highlight blue"]')!.click();
    const created = post.mock.calls.map(([msg]) => msg).filter((msg) => msg.command === "createAnnotation");
    const close = (n: number) => expect.closeTo(n, 5);
    expect(created).toEqual([
      expect.objectContaining({
        pageNumber: 1, color: "blue", content: "Subsequent research broadened",
        position: { x: close(0.1), y: close(0.7), width: close(0.5), height: close(0.02) },
      }),
      expect.objectContaining({
        pageNumber: 2, color: "blue", content: "Related configurations, such as",
        position: { x: close(0.1), y: close(0.1), width: close(0.5), height: close(0.02) },
      }),
    ]);
  });
});


// QA 0.0.4 G54 H2: a click or right-click on a highlight opens its menu: recolour, copy, cite, delete.
describe("SelectionBubble on a highlight", () => {
  const ann = { id: "a1", paperId: "p", type: "highlight", pageNumber: 3, content: "Shelves bend.", color: "yellow", createdAt: "", updatedAt: "" } as const;
  const menuItem = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".ls-menu-item")].find((b) => b.textContent?.trim() === label);

  function onHighlight(openCite?: (citation: { page: number; quote: string }) => void) {
    const env = setup(undefined, openCite);
    window.getSelection()!.removeAllRanges();
    env.ctx.container.append(document.getElementById("viewer")!);
    document.body.append(env.ctx.container);
    env.bubble.highlightAt = (x, y) => (x === 300 && y === 210 ? { ...ann } : null);
    return env;
  }

  afterEach(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));

  it("opens the highlight's menu on a click, and a colour recolours it in place", async () => {
    const { post } = onHighlight(jest.fn());
    document.getElementById("s")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 300, clientY: 210 }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(menuItem("Yellow")?.getAttribute("aria-checked")).toBe("true");
    expect(menuItem("Copy")).toBeDefined();
    expect(menuItem("Cite in a project…")).toBeDefined();
    menuItem("Blue")!.click();
    expect(post).toHaveBeenCalledWith({ command: "updateAnnotation", id: "a1", color: "blue" });
    expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ command: "createAnnotation" }));
  });

  it("opens nothing on a click beside a highlight", async () => {
    onHighlight();
    document.getElementById("s")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 300, clientY: 400 }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(menuItem("Blue")).toBeUndefined();
  });

  it("offers the highlight's rows on a right click, and deletes it from there", () => {
    const { post } = onHighlight();
    document.getElementById("s")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 300, clientY: 210 }));
    menuItem("Delete highlight")!.click();
    expect(post).toHaveBeenCalledWith({ command: "deleteAnnotation", id: "a1" });
  });
});


// QA 0.0.4 G54 L11: the bubble sits below the selected lines, not over the line above them.
it("places the selection bubble below the selection with a gap", async () => {
  setup();
  document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  const bubble = document.getElementById("selection-toolbar")!;
  expect(bubble.classList.contains("rd-visible")).toBe(true);
  expect(parseFloat(bubble.style.top)).toBeGreaterThanOrEqual(230 + 6);
});

describe("SelectionBubble add to glossary", () => {
  const glossaryButton = () => document.querySelector<HTMLButtonElement>('#selection-toolbar button[aria-label="Add to glossary"]');

  it("follows the quote button when the paper has a glossary, and is absent in a build preview", () => {
    setup(undefined, jest.fn(), jest.fn(), false, new GlossaryStore());
    const labels = [...document.querySelectorAll<HTMLButtonElement>("#selection-toolbar button")].filter((b) => !b.classList.contains("rd-color-btn")).map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(["Add to note", "Cite…", "Add to glossary"]);
    setup(undefined, jest.fn(), jest.fn(), true, new GlossaryStore());
    expect(glossaryButton()).toBeNull();
  });

  it("opens the add form with the selected term, its sentence on the page, the page and the quote", () => {
    const store = new GlossaryStore();
    const drafts: GlossaryDraft[] = [];
    store.onAdd((draft) => drafts.push(draft));
    setup(undefined, undefined, undefined, false, store);
    const span = document.getElementById("s")!;
    span.textContent = "We use SGD. The learning rate sets the step size. It decays.";
    const range = document.createRange();
    range.setStart(span.firstChild!, 16);
    range.setEnd(span.firstChild!, 29);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    glossaryButton()!.click();
    expect(drafts).toEqual([{ term: "learning rate", definition: "The learning rate sets the step size.", page: 3, quote: "The learning rate sets the step size." }]);
  });
});
