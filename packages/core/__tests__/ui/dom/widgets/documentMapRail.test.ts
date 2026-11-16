/** @jest-environment jsdom */
// Pins the document map rail in a split's sash: hidden until a layout, the two bubbles with the stack and the panel drawn from it, clicks
// sent back, the bubbles and the panel kept out of the sash's drag, the panel opening under a resting pointer, the folded state kept,
// the sync keys of the code beside the sash, and the in-page channel's two ends.
import { attachSplitSash, createRailChannelPair, mountDocumentMapRail, SASH_RAIL_CLASS, type RailToReader, type ReaderToRail } from "../../../../src/ui/dom/index.js";

const LAYOUT: ReaderToRail = {
  type: "layout",
  headings: [
    { depth: 0, number: 1, title: "Intro", file: "main.tex", line: 3 },
    { depth: 1, title: "Setup", file: "sec/setup.tex", line: 1 },
  ],
  marks: [
    { under: -1, kind: "comment", label: "Ana: title?" },
    { under: 0, kind: "equation", count: 3 },
    { under: 1, kind: "figure", label: "The setup" },
    { under: 1, kind: "edit", label: "Ana: replace it" },
  ],
};

interface Mounted {
  sash: HTMLElement;
  code: HTMLElement;
  pane: HTMLElement;
  sent: RailToReader[];
  reader: ReturnType<typeof createRailChannelPair>["reader"];
  dispose(): void;
}

function mount(mac = true): Mounted {
  const host = document.body.appendChild(document.createElement("div"));
  const code = host.appendChild(document.createElement("div"));
  code.contentEditable = "true";
  code.textContent = "some code";
  const sash = host.appendChild(document.createElement("div"));
  sash.className = "ls-split-sash";
  const pane = host.appendChild(document.createElement("div"));
  attachSplitSash(sash, host);
  const { reader, rail } = createRailChannelPair();
  const sent: RailToReader[] = [];
  reader.onMessage((message) => sent.push(message));
  const view = mountDocumentMapRail(sash, rail, { mac });
  return { sash, code, pane, sent, reader, dispose: () => view.dispose() };
}

const all = (root: HTMLElement, selector: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(selector)];
/** Presses on `target` and says whether the sash took the press as its drag. */
const drags = (sash: HTMLElement, target: Element): boolean => {
  target.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), { button: 0, pointerId: 1 }));
  const dragging = sash.classList.contains("dragging");
  sash.dispatchEvent(new Event("pointerup"));
  return dragging;
};
const key = (target: Element, name: string, init: KeyboardEventInit = { ctrlKey: true }): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

beforeEach(() => { document.body.replaceChildren(); localStorage.clear(); jest.useRealTimers(); });

describe("mountDocumentMapRail", () => {
  it("says hello and stays hidden, the sash keeping its grip, until a layout arrives", () => {
    const { sash, sent } = mount();
    expect(sent).toEqual([{ type: "hello" }]);
    expect(sash.querySelector<HTMLElement>(".ls-docmap")!.hidden).toBe(true);
    expect(sash.classList.contains(SASH_RAIL_CLASS)).toBe(false);
  });

  it("draws the arrows' bubble and, under it, the outline's: a row for each heading, comment and suggested edit, and a line of the panel for everything", () => {
    const { sash, reader } = mount();
    reader.post(LAYOUT);
    // The sash only loses its grip: it never widens for the rail.
    expect(sash.className).toBe(`ls-split-sash ${SASH_RAIL_CLASS}`);
    const [arrows, outline] = [...sash.querySelector(".ls-docmap-bubbles")!.children] as HTMLElement[];
    expect(all(arrows!, "button").map((button) => button.getAttribute("aria-label"))).toEqual(["Show the editor's cursor in the PDF", "Show this place of the PDF in the code"]);
    expect([outline!.hidden, outline!.firstElementChild!.classList.contains("ls-docmap-toggle")]).toEqual([false, true]);
    expect(all(outline!, ".ls-docmap-row").map((row) => row.dataset["kind"] ?? `depth ${row.dataset["depth"]}`)).toEqual(["comment", "depth 0", "depth 1", "edit"]);
    expect(all(sash, ".ls-docmap-item").map((line) => line.textContent)).toEqual([
      "Comment · Ana: title?", "1Intro", "3 equations", "Setup", "Figure · The setup", "Suggested edit · Ana: replace it",
    ]);
    expect(sash.querySelector<HTMLElement>(".ls-docmap-item[data-depth='0']")!.title).toBe("main.tex:3");
    expect(sash.querySelector(".ls-docmap-view, .ls-docmap-here, [data-current]")).toBeNull();
  });

  it("sends clicks back and keeps a press on a bubble or in the panel out of the sash's drag, while the sash itself still drags", () => {
    const { sash, reader, sent } = mount();
    reader.post(LAYOUT);
    const row = all(sash, ".ls-docmap-row")[2]!;
    const kept = [row, sash.querySelector(".ls-docmap-to-pdf")!, sash.querySelector(".ls-docmap-outline")!, sash.querySelector(".ls-docmap-panel")!];
    expect(kept.map((target) => drags(sash, target))).toEqual([false, false, false, false]);
    row.click();
    all(sash, ".ls-docmap-item")[4]!.click();
    sash.querySelector<HTMLElement>(".ls-docmap-to-pdf")!.click();
    sash.querySelector<HTMLElement>(".ls-docmap-to-source")!.click();
    expect(sent.slice(1)).toEqual([{ type: "go", entry: "heading", index: 1 }, { type: "go", entry: "mark", index: 2 }, { type: "toPdf" }, { type: "toSource" }]);
    expect(drags(sash, sash.querySelector(".ls-docmap")!)).toBe(true);
  });

  it("opens the panel once the pointer rests on a row, lights a row with its line, and closes after the pointer left both", () => {
    jest.useFakeTimers();
    const { sash, reader } = mount();
    reader.post(LAYOUT);
    const stack = sash.querySelector<HTMLElement>(".ls-docmap-stack")!;
    const panel = sash.querySelector<HTMLElement>(".ls-docmap-panel")!;
    const lit = (): string[] => all(sash, "[data-active]").map((node) => `${node.className.replace("ls-docmap-", "")} ${node.dataset["at"]}`);
    // Crossing the bubble over a row opens nothing.
    all(sash, ".ls-docmap-row")[0]!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    stack.dispatchEvent(new Event("pointerleave"));
    jest.advanceTimersByTime(1000);
    expect(panel.hidden).toBe(true);
    all(sash, ".ls-docmap-row")[1]!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(panel.hidden).toBe(true);
    jest.advanceTimersByTime(200);
    expect(panel.hidden).toBe(false);
    expect(lit()).toEqual(["row 1", "item 1"]);
    // A mark without a dot of its own lights the row of the heading above it.
    all(sash, ".ls-docmap-item")[4]!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(lit()).toEqual(["row 3", "item 4"]);
    stack.dispatchEvent(new Event("pointerleave"));
    panel.dispatchEvent(new Event("pointerenter"));
    jest.advanceTimersByTime(1000);
    expect(panel.hidden).toBe(false);
    panel.dispatchEvent(new Event("pointerleave"));
    jest.advanceTimersByTime(1000);
    expect([panel.hidden, lit()]).toEqual([true, []]);
  });

  it("keeps the stack to the levels a glance takes in, with every heading still in the panel", () => {
    const { sash, reader } = mount();
    const headings = Array.from({ length: 45 }, (_, index) => ({ depth: index % 3, title: `H${index}`, file: "main.tex", line: index + 1 }));
    reader.post({ type: "layout", headings, marks: [{ under: 2, kind: "table" }] });
    expect(all(sash, ".ls-docmap-row").map((row) => row.dataset["depth"])).toEqual(Array.from({ length: 30 }, (_, index) => String(index % 2)));
    expect(all(sash, ".ls-docmap-item")).toHaveLength(46);
    // The third level and the mark under it stand behind the row of the heading above them.
    expect(all(sash, ".ls-docmap-item").slice(1, 4).map((line) => line.dataset["row"])).toEqual(["1", "1", "1"]);
  });

  it("keeps the outline folded down to its button across pages, and gives the sash back on dispose", () => {
    const first = mount();
    first.reader.post(LAYOUT);
    const toggle = first.sash.querySelector<HTMLElement>(".ls-docmap-toggle")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    toggle.click();
    expect(localStorage.getItem("labshelf.preview.documentMap.collapsed")).toBe("1");
    expect([first.sash.querySelector(".ls-docmap")!.hasAttribute("data-collapsed"), toggle.getAttribute("aria-expanded")]).toEqual([true, "false"]);
    first.dispose();
    expect(first.sash.querySelector(".ls-docmap")).toBeNull();
    expect(first.sash.className).toBe("ls-split-sash");
    const second = mount();
    expect(second.sash.querySelector(".ls-docmap")!.hasAttribute("data-collapsed")).toBe(true);
    // A document without headings or marks has no outline to show: only the arrows' bubble.
    second.reader.post({ type: "layout", headings: [], marks: [] });
    expect(all(second.sash, ".ls-docmap-bubble").map((bubble) => bubble.hidden)).toEqual([false, true]);
  });
});

describe("the sync keys of the code beside the sash", () => {
  it("on a Mac send Ctrl+→ to the PDF and Ctrl+← to the code, before the editor reads them", () => {
    const { code, reader, sent } = mount();
    const seen: string[] = [];
    code.addEventListener("keydown", (event) => seen.push(event.key));
    expect(key(code, "ArrowRight").defaultPrevented).toBe(false);
    reader.post(LAYOUT);
    expect([key(code, "ArrowRight").defaultPrevented, key(code, "ArrowLeft").defaultPrevented]).toEqual([true, true]);
    expect(sent.slice(1)).toEqual([{ type: "toPdf" }, { type: "toSource" }]);
    expect(seen).toEqual(["ArrowRight"]);
  });

  it("leave other chords, the PDF's pane and text fields alone", () => {
    const { code, pane, reader, sent } = mount();
    reader.post(LAYOUT);
    const field = code.appendChild(document.createElement("input"));
    const ignored = [
      key(code, "ArrowRight", { ctrlKey: true, shiftKey: true }), key(code, "ArrowRight", { metaKey: true }), key(code, "ArrowUp"),
      key(pane, "ArrowLeft"), key(field, "ArrowRight"),
    ];
    expect(ignored.map((event) => event.defaultPrevented)).toEqual([false, false, false, false, false]);
    expect(sent).toHaveLength(1);
  });

  it("off a Mac, where Ctrl+arrows move by word, send only Ctrl+→ and only while text is selected in the code", () => {
    const { code, reader, sent } = mount(false);
    reader.post(LAYOUT);
    expect([key(code, "ArrowRight").defaultPrevented, key(code, "ArrowLeft").defaultPrevented]).toEqual([false, false]);
    document.getSelection()!.selectAllChildren(code);
    expect([key(code, "ArrowRight").defaultPrevented, key(code, "ArrowLeft").defaultPrevented]).toEqual([true, false]);
    expect(sent.slice(1)).toEqual([{ type: "toPdf" }]);
  });

  it("stop with the rail", () => {
    const { code, reader, sent, dispose } = mount();
    reader.post(LAYOUT);
    dispose();
    expect(key(code, "ArrowRight").defaultPrevented).toBe(false);
    expect(sent).toHaveLength(1);
  });
});

describe("createRailChannelPair", () => {
  it("delivers each end's posts only to the other end, until it stops listening", () => {
    const { reader, rail } = createRailChannelPair();
    const atReader: unknown[] = [];
    const atRail: unknown[] = [];
    const off = reader.onMessage((message) => atReader.push(message));
    rail.onMessage((message) => atRail.push(message));
    rail.post({ type: "toPdf" });
    reader.post(LAYOUT);
    off();
    rail.post({ type: "hello" });
    expect(atReader).toEqual([{ type: "toPdf" }]);
    expect(atRail).toEqual([LAYOUT]);
  });
});
