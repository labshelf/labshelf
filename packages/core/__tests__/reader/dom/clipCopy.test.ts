/** @jest-environment jsdom */
import { CLIP_MIME, readClip } from "../../../src/clipboard/index.js";
import { bindReaderCopy } from "../../../src/reader/dom/clipCopy.js";
import type { ReaderContext } from "../../../src/reader/dom/readerSession.js";

const rect = (x: number, y: number, w: number, h: number): DOMRect => ({ x, y, width: w, height: h, left: x, top: y, right: x + w, bottom: y + h, toJSON: () => ({}) });

type Boot = Partial<ReaderContext["boot"]>;

function setup(boot: Boot): { copy: (from?: EventTarget) => Map<string, string> | undefined; select: (node: Node) => void } {
  document.body.innerHTML = `<div id="reader"><div id="viewer"><div class="page" data-page-number="7"><div class="textLayer"><span id="a">be-\nfore the end</span></div></div></div></div>`;
  const container = document.getElementById("reader")!;
  const page = container.querySelector<HTMLElement>(".page")!;
  Object.defineProperty(page, "clientWidth", { value: 200 });
  Object.defineProperty(page, "clientHeight", { value: 400 });
  page.getBoundingClientRect = () => rect(10, 20, 200, 400);
  Range.prototype.getBoundingClientRect = () => rect(30, 60, 100, 40);
  bindReaderCopy({ container, boot: { paperId: "p1", paperTitle: "Attention", preview: false, ...boot } } as unknown as ReaderContext);
  return {
    select: (node) => { const range = document.createRange(); range.selectNodeContents(node); const sel = document.getSelection()!; sel.removeAllRanges(); sel.addRange(range); },
    copy: (from = document) => {
      const store = new Map<string, string>();
      const event = new Event("copy", { cancelable: true, bubbles: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", { value: { setData: (type: string, data: string) => { store.set(type, data); }, getData: (type: string) => store.get(type) ?? "" } });
      from.dispatchEvent(event);
      return event.defaultPrevented ? store : undefined;
    },
  };
}

describe("bindReaderCopy", () => {
  it("writes the payload, the cited html and the prose for a paper with a cite key", () => {
    const { copy, select } = setup({ citeKey: "vaswani2017", paperAuthors: ["Ashish Vaswani", "Noam Shazeer", "Niki Parmar"], paperYear: 2017, paperDoi: "10.1/x" });
    select(document.getElementById("a")!);
    const store = copy()!;
    expect(store.get("text/plain")).toBe("before the end");
    expect(store.get("text/html")).toContain("<p>“before the end” (<a href=\"https://doi.org/10.1/x\">Vaswani et al., 2017</a>, p. 7)</p>");
    const clip = readClip({ getData: (type) => store.get(type) ?? "" });
    expect(clip?.items).toEqual([{
      kind: "quote", text: "before the end", page: 7, box: { x: 0.1, y: 0.1, w: 0.5, h: 0.1 },
      paper: { id: "p1", citeKey: "vaswani2017", title: "Attention", authors: ["Ashish Vaswani", "Noam Shazeer", "Niki Parmar"], year: 2017, doi: "10.1/x" },
    }]);
    expect(store.has(CLIP_MIME)).toBe(true);
  });

  it("writes only the prose without a cite key", () => {
    const { copy, select } = setup({});
    select(document.getElementById("a")!);
    const store = copy()!;
    expect([...store.keys()]).toEqual(["text/plain"]);
    expect(store.get("text/plain")).toBe("before the end");
  });

  it("writes only the prose in a build preview", () => {
    const { copy, select } = setup({ citeKey: "k", preview: true });
    select(document.getElementById("a")!);
    expect([...copy()!.keys()]).toEqual(["text/plain"]);
  });

  it("copies a selection over 2000 characters as normalized prose only, with no payload or citation", () => {
    const { copy, select } = setup({ citeKey: "vaswani2017", paperYear: 2017 });
    const span = document.getElementById("a")!;
    span.textContent = "word ".repeat(500).trim();
    select(span);
    const store = copy()!;
    expect([...store.keys()]).toEqual(["text/plain"]);
    expect(store.get("text/plain")).toBe(span.textContent);
  });

  it("still copies a selection of exactly 2000 characters as a quote", () => {
    const { copy, select } = setup({ citeKey: "vaswani2017", paperYear: 2017 });
    const span = document.getElementById("a")!;
    span.textContent = "x".repeat(2000);
    select(span);
    expect(copy()!.has(CLIP_MIME)).toBe(true);
  });

  // pdf.js binds a copy listener on every text layer div that sets text/plain from the raw selection and stops the event, so a listener
  // bound on the document in the bubble phase never hears a copy of the text layer.
  it("writes the payload and the normalized prose when pdf.js's text layer handler stops the copy", () => {
    const { copy, select } = setup({ citeKey: "vaswani2017", paperYear: 2017 });
    document.querySelector(".textLayer")!.addEventListener("copy", (event) => {
      (event as ClipboardEvent).clipboardData!.setData("text/plain", document.getSelection()!.toString());
      event.preventDefault();
      event.stopPropagation();
    });
    select(document.getElementById("a")!);
    const store = copy(document.getElementById("a")!)!;
    expect(store.has(CLIP_MIME)).toBe(true);
    expect(store.get("text/html")).toContain("data-labshelf-clip=");
    expect(store.get("text/plain")).toBe("before the end");
  });

  it("leaves a copy outside the text layer alone", () => {
    const { copy } = setup({ citeKey: "k" });
    document.getSelection()!.removeAllRanges();
    expect(copy()).toBeUndefined();
  });
});
