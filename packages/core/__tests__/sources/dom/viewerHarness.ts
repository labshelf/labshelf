// Mounts the source viewer in jsdom over a recorded port, with a small pinned repository to show.
import { TextEncoder as NodeTextEncoder } from "node:util";
import { EditorView } from "@codemirror/view";
import { mountSourceViewer } from "../../../src/sources/dom";
import type { HostToViewer, ViewerNote, ViewerSource, ViewerToHost } from "../../../src/sources/viewer/protocol";

if (typeof (globalThis as { TextEncoder?: unknown }).TextEncoder === "undefined") {
  Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
}
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });

export const SOURCE: ViewerSource = {
  id: "s1", kind: "repo", title: "pfr", citeKey: "pfr2023", commit: "abc1234567890", origin: "https://example.org/pfr", tag: "v1.0",
  otherVersions: [{ id: "s0", commit: "0ld9876543210", tag: "v0.9" }], updatable: true,
};
export const LEAN = "import Mathlib\n\ntheorem foo : 1 = 1 := by\n  sorry\n\naxiom bar : False\n";
export const note = (id: string, over: Partial<ViewerNote> = {}): ViewerNote => ({ id, path: "PFR/Main.lean", lines: { start: 3, end: 4 }, body: `Body of ${id}`, attached: true, ...over });

type Sent<K extends ViewerToHost["type"]> = Extract<ViewerToHost, { type: K }>;

export function mountViewer() {
  const root = document.createElement("div");
  document.body.append(root);
  const sent: ViewerToHost[] = [];
  let receive: (m: HostToViewer) => void = () => {};
  const viewer = mountSourceViewer(root, { post: (m) => { sent.push(m); }, onMessage: (cb) => { receive = cb; return () => { receive = () => {}; }; } });
  const all = <K extends ViewerToHost["type"]>(type: K): Sent<K>[] => sent.filter((m): m is Sent<K> => m.type === type);
  const last = <K extends ViewerToHost["type"]>(type: K): Sent<K> => {
    const found = all(type).at(-1);
    if (!found) throw new Error(`No ${type} was posted`);
    return found;
  };
  const harness = {
    root, sent, all, last, viewer,
    receive: (m: HostToViewer) => receive(m),
    query: <T extends HTMLElement = HTMLElement>(selector: string): T => {
      const el = document.querySelector<T>(selector);
      if (!el) throw new Error(`Missing ${selector}`);
      return el;
    },
    source: (over: Partial<Extract<HostToViewer, { type: "source" }>> = {}) =>
      receive({ type: "source", source: SOURCE, files: ["PFR/Main.lean", "docs/guide.md", "a.bin"].map((path) => ({ path, bytes: 10 })), truncated: false, ...over }),
    answer: (text: string) => { const { requestId, path } = last("file.read"); receive({ type: "file.content", requestId, path, content: { status: "text", text } }); },
    code: (): EditorView => {
      const view = EditorView.findFromDOM(harness.query(".sv-file .cm-editor"));
      if (!view) throw new Error("No code view");
      return view;
    },
    select: (from: number, to: number) => {
      const { doc } = harness.code().state;
      harness.code().dispatch({ selection: { anchor: doc.line(from).from, head: doc.line(to).to } });
    },
    row: (name: string): HTMLElement => {
      const row = [...root.querySelectorAll<HTMLElement>(".sv-row")].find((el) => el.querySelector(".sv-row-name")?.textContent === name);
      if (!row) throw new Error(`No row ${name}`);
      return row;
    },
  };
  return harness;
}

export const press = (el: Element, key: string): void => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); };
