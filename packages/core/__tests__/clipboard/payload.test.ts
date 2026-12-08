import { CLIP_HTML_ATTRIBUTE, CLIP_MIME, parseClip, readClip, writeClipFlavours, type ClipboardDataLike, type LabshelfClip } from "../../src/clipboard/index.js";

const paper = { id: "p1", citeKey: "vaswani2017", title: "Attention", authors: ["Ashish Vaswani"], year: 2017, doi: "10.1/x" };
const clip: LabshelfClip = { v: 1, items: [{ kind: "quote", paper, text: "a “quoted” <passage>", page: 3, box: { x: 0.1, y: 0.2, w: 0.3, h: 0.04 } }] };

/** A DataTransfer that drops every type outside `kept`, as a browser without custom clipboard types does. */
function fakeData(kept: readonly string[] = [CLIP_MIME, "text/html", "text/plain"]): ClipboardDataLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getData: (type) => (kept.includes(type) ? store.get(type) ?? "" : ""),
    setData: (type, data) => { store.set(type, data); },
  };
}

describe("writeClipFlavours and readClip", () => {
  it("writes the private payload, the html and the plain text, and reads the payload back", () => {
    const data = fakeData();
    writeClipFlavours(data, { clip, html: "<p>x</p>", plain: "x" });
    expect(data.store.get("text/plain")).toBe("x");
    expect(data.store.get("text/html")).toContain("<p>x</p>");
    expect(readClip(data)).toEqual(clip);
  });

  it("falls back to the payload carried on the html when the browser drops the custom type", () => {
    const data = fakeData(["text/html", "text/plain"]);
    writeClipFlavours(data, { clip, html: "<p>x</p>", plain: "x" });
    expect(data.getData(CLIP_MIME)).toBe("");
    expect(data.store.get("text/html")).toContain(`${CLIP_HTML_ATTRIBUTE}="`);
    expect(readClip(data)).toEqual(clip);
  });

  it("reads nothing from a clipboard without a payload", () => {
    const data = fakeData();
    data.setData("text/plain", "just text");
    data.setData("text/html", "<p>just html</p>");
    expect(readClip(data)).toBeUndefined();
  });

  it("rejects malformed payloads", () => {
    const bad = [
      "not json",
      "null",
      JSON.stringify({ v: 2, items: clip.items }),
      JSON.stringify({ v: 1, items: [] }),
      JSON.stringify({ v: 1, items: [{ kind: "unknown" }] }),
      JSON.stringify({ v: 1, items: [{ kind: "quote", paper: { ...paper, citeKey: "" }, text: "t" }] }),
      JSON.stringify({ v: 1, items: [{ kind: "quote", paper, text: "t", box: { x: 0 } }] }),
      JSON.stringify({ v: 1, items: [{ kind: "source", text: "t", format: "word" }] }),
    ];
    for (const text of bad) {
      expect(parseClip(text)).toBeUndefined();
      const data = fakeData();
      data.setData(CLIP_MIME, text);
      expect(readClip(data)).toBeUndefined();
    }
  });

  it("rejects a malformed payload carried on the html", () => {
    const data = fakeData(["text/html"]);
    data.setData("text/html", `<div ${CLIP_HTML_ATTRIBUTE}="%E0%A4%A">x</div>`);
    expect(readClip(data)).toBeUndefined();
    data.setData("text/html", `<div ${CLIP_HTML_ATTRIBUTE}="${encodeURIComponent("{}")}">x</div>`);
    expect(readClip(data)).toBeUndefined();
  });
});
