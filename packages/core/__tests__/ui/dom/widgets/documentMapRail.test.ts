/** @jest-environment jsdom */
// Pins the document map rail in a split's sash: hidden until a layout, drawn from it, clicks sent back, buttons kept out of the sash's drag,
// the collapsed state kept, and the in-page channel's two ends.
import { attachSplitSash, createRailChannelPair, mountDocumentMapRail, SASH_RAIL_CLASS, type RailToReader, type ReaderToRail } from "../../../../src/ui/dom/index.js";

const LAYOUT: ReaderToRail = {
  type: "layout",
  headings: [
    { top: 0.1, depth: 0, number: 1, title: "Intro", file: "main.tex", line: 3 },
    { top: 0.4, depth: 1, title: "Setup", file: "sec/setup.tex", line: 1 },
  ],
  marks: [{ top: 0.5, kind: "comment", label: "Check this" }],
};

function mount(): { sash: HTMLElement; sent: RailToReader[]; reader: ReturnType<typeof createRailChannelPair>["reader"]; dispose(): void } {
  const host = document.body.appendChild(document.createElement("div"));
  const sash = host.appendChild(document.createElement("div"));
  sash.className = "ls-split-sash";
  attachSplitSash(sash, host);
  const { reader, rail } = createRailChannelPair();
  const sent: RailToReader[] = [];
  reader.onMessage((message) => sent.push(message));
  const view = mountDocumentMapRail(sash, rail);
  return { sash, sent, reader, dispose: () => view.dispose() };
}

beforeEach(() => { document.body.replaceChildren(); localStorage.clear(); });

describe("mountDocumentMapRail", () => {
  it("says hello and stays hidden, the sash keeping its grip, until a layout arrives", () => {
    const { sash, sent } = mount();
    expect(sent).toEqual([{ type: "hello" }]);
    expect(sash.querySelector<HTMLElement>(".ls-docmap")!.hidden).toBe(true);
    expect(sash.classList.contains(SASH_RAIL_CLASS)).toBe(false);
  });

  it("draws the layout's headings and marks in the sash, with nothing that follows the PDF's scroll", () => {
    const { sash, reader } = mount();
    reader.post(LAYOUT);
    expect(sash.classList.contains(SASH_RAIL_CLASS)).toBe(true);
    const headings = [...sash.querySelectorAll<HTMLElement>(".ls-docmap-heading")];
    expect(headings.map((node) => [node.dataset["depth"], node.style.top, node.textContent])).toEqual([["0", "10%", "1"], ["1", "40%", ""]]);
    const mark = sash.querySelector<HTMLElement>(".ls-docmap-mark")!;
    expect([mark.dataset["kind"], mark.dataset["tip"]]).toEqual(["comment", "Comment · Check this"]);
    expect(sash.querySelector(".ls-docmap-view, .ls-docmap-here, [data-current]")).toBeNull();
  });

  it("sends clicks back and keeps a press on a button out of the sash's drag, while the background still drags", () => {
    const { sash, reader, sent } = mount();
    reader.post(LAYOUT);
    const heading = sash.querySelectorAll<HTMLElement>(".ls-docmap-heading")[1]!;
    heading.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(sash.classList.contains("dragging")).toBe(false);
    heading.click();
    sash.querySelector<HTMLElement>(".ls-docmap-mark")!.click();
    const [toSource, toPdf] = [...sash.querySelectorAll<HTMLElement>(".ls-docmap-sync")];
    toSource!.click();
    toPdf!.click();
    expect(sent.slice(1)).toEqual([{ type: "go", entry: "heading", index: 1 }, { type: "go", entry: "mark", index: 0 }, { type: "toSource" }, { type: "toPdf" }]);
    const press = new Event("pointerdown", { bubbles: true });
    Object.assign(press, { button: 0, pointerId: 1 });
    sash.querySelector(".ls-docmap-track")!.dispatchEvent(press);
    expect(sash.classList.contains("dragging")).toBe(true);
  });

  it("keeps the collapsed state and gives the sash back on dispose", () => {
    const first = mount();
    first.sash.querySelector<HTMLElement>(".ls-docmap-toggle")!.click();
    expect(localStorage.getItem("labshelf.preview.documentMap.collapsed")).toBe("1");
    first.reader.post(LAYOUT);
    first.dispose();
    expect(first.sash.querySelector(".ls-docmap")).toBeNull();
    expect(first.sash.classList.contains(SASH_RAIL_CLASS)).toBe(false);
    expect(mount().sash.querySelector(".ls-docmap")!.hasAttribute("data-collapsed")).toBe(true);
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
