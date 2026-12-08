/** @jest-environment jsdom */
import { Slice } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { CLIP_MIME, readClip, serializeClip, type ClipItem } from "../../../src/clipboard/payload.js";
import { clipboardPlugin } from "../../../src/qmd/dom/clipboardPlugin.js";
import { bodyToDoc, docToBody } from "../../../src/qmd/editor/index.js";
import { createSendBody } from "../../../src/qmd/sendTo.js";

const paper = { citeKey: "smith2020", title: "A paper", authors: ["Smith"] };

/** A clipboard holding `types`, which records what a copy writes. */
const clipboard = (types: Record<string, string> = {}) => {
  const store = new Map(Object.entries(types));
  return { getData: (type: string) => store.get(type) ?? "", setData: (type: string, value: string) => { store.set(type, value); }, files: [], store };
};
const payload = (...items: ClipItem[]) => clipboard({ [CLIP_MIME]: serializeClip({ v: 1, items }) });

/** An editor over `body` with the caret at `caret` (the end of the document when undefined). */
const mount = (body: string, caret?: number, editable = true, otherBodies?: () => string[]) => {
  const doc = bodyToDoc(body);
  const plugin = clipboardPlugin({ editable, ...(otherBodies ? { otherBodies } : {}), loadMathml: () => new Promise(() => {}) });
  const state = EditorState.create({ doc, plugins: [plugin], selection: TextSelection.atEnd(doc) });
  const view = new EditorView(document.createElement("div"), { state: caret === undefined ? state : state.apply(state.tr.setSelection(TextSelection.create(doc, caret))), editable: () => editable });
  return view;
};
/** An empty note's body ends with a line ending once it holds text. */
const EOL = "\n";
const paste = (view: EditorView, data: ReturnType<typeof clipboard>) => {
  const event = { clipboardData: data, preventDefault: jest.fn() } as unknown as ClipboardEvent;
  const handled = view.someProp("handlePaste", (handle) => handle(view, event, Slice.empty)) ?? false;
  return { handled, event };
};
const copy = (view: EditorView, kind: "copy" | "cut" = "copy") => {
  const data = clipboard();
  const event = { clipboardData: data, preventDefault: jest.fn() } as unknown as ClipboardEvent;
  const handled = view.someProp("handleDOMEvents", (handlers) => handlers[kind]?.(view, event)) ?? false;
  return { handled, data, event };
};
const selectAll = (view: EditorView) => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 0, view.state.doc.content.size)));

describe("clipboard plugin paste", () => {
  it("C1 a reader quote inserts the quote block createSendBody writes, with the box in the link", () => {
    const view = mount("");
    const { handled, event } = paste(view, payload({ kind: "quote", paper, text: "First line\nsecond", page: 4 }));
    expect(handled).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(docToBody(view.state.doc)).toBe(createSendBody({ kind: "quote", key: "smith2020", page: 4, text: "First line\nsecond" }, "x") + EOL);
    const boxed = mount("");
    paste(boxed, payload({ kind: "quote", paper, text: "Q", page: 2, box: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } }));
    expect(docToBody(boxed.state.doc)).toBe("> Q\n\n[smith2020, p. 2](labshelf:smith2020#p2:0.1,0.2,0.3,0.4)" + EOL);
  });
  it("C1 a quote pasted after a paragraph sits one blank line below it", () => {
    const view = mount("Before");
    paste(view, payload({ kind: "quote", paper, text: "Q", page: 1 }));
    expect(docToBody(view.state.doc)).toBe("Before\n\n> Q\n\n[smith2020, p. 1](labshelf:smith2020#p1)");
  });
  it("a paper inserts a citation inline, several papers one citation", () => {
    const view = mount("See  here", 5);
    paste(view, payload({ kind: "paper", paper }, { kind: "paper", paper: { ...paper, citeKey: "doe" } }));
    expect(docToBody(view.state.doc)).toBe("See [@smith2020; @doe] here");
  });
  it("an equation inserts a labelled display block and the paper's page link", () => {
    const view = mount("");
    paste(view, payload({ kind: "equation", tex: "E = mc^2", label: "eq:energy", paper, page: 3 }));
    expect(docToBody(view.state.doc)).toBe("$$\nE = mc^2\n$$ {#eq-energy}\n\n[smith2020, p. 3](labshelf:smith2020#p3)" + EOL);
    const bare = mount("");
    paste(bare, payload({ kind: "equation", tex: "x" }));
    expect(docToBody(bare.state.doc)).toBe("$$\nx\n$$" + EOL);
  });
  it("C2 a note fragment keeps citations and math and renames a label the note already has, its references too", () => {
    const view = mount("$$\na\n$$ {#eq-x}\n\nText", undefined, true, () => ["$$\nb\n$$ {#eq-x-2}"]);
    paste(view, payload({ kind: "markdown", markdown: "$$\nc\n$$ {#eq-x}\n\nBy @eq-x and [@k], $y$." }));
    expect(docToBody(view.state.doc)).toBe("$$\na\n$$ {#eq-x}\n\nText\n\n$$\nc\n$$ {#eq-x-3}\n\nBy @eq-x-3 and [@k], $y$.");
  });
  it("C4 a LaTeX source inserts its Markdown", () => {
    const view = mount("");
    paste(view, payload({ kind: "source", format: "latex", text: "\\section{Intro}\nSee \\cite{a,b}." }));
    expect(docToBody(view.state.doc)).toBe("# Intro\n\nSee [@a; @b]." + EOL);
  });
  it("a Typst source inserts its text, not read as Markdown", () => {
    const view = mount("");
    paste(view, payload({ kind: "source", format: "typst", text: "*bold*" }));
    expect(view.state.doc.textContent).toBe("*bold*");
  });
  it("a lone paper link pasted as text becomes a link reading key and page", () => {
    const view = mount("Text ");
    expect(paste(view, clipboard({ "text/plain": "labshelf:smith2020#p7" })).handled).toBe(true);
    expect(docToBody(view.state.doc)).toBe("Text [smith2020, p. 7](labshelf:smith2020#p7)");
  });
  it("leaves other pastes, and every paste of a read-only view, to the editor", () => {
    expect(paste(mount("x"), clipboard({ "text/plain": "hello" })).handled).toBe(false);
    expect(paste(mount("x", undefined, false), payload({ kind: "paper", paper })).handled).toBe(false);
  });
});

describe("clipboard plugin copy", () => {
  it("C3 writes the Markdown as plain text, the payload and word-processor HTML", () => {
    const view = mount("# Title\n\nSome *soft* and **bold** with $x^2$ [@k].\n\n- one\n- two");
    selectAll(view);
    const { handled, data, event } = copy(view);
    expect(handled).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    const markdown = "# Title\n\nSome *soft* and **bold** with $x^2$ [@k].\n\n- one\n- two";
    expect(data.store.get("text/plain")).toBe(markdown);
    expect(readClip(data)).toEqual({ v: 1, items: [{ kind: "markdown", markdown }] });
    const html = data.store.get("text/html")!;
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<em>soft</em>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<ul><li><p>one</p></li><li><p>two</p></li></ul>");
    expect(html).toContain("<code>$x^2$</code>");
  });
  it("C2 copy then paste into another note keeps the fragment, the clashing label renamed", () => {
    const source = mount("$$\na\n$$ {#eq-x}\n\nSee @eq-x [@k].");
    selectAll(source);
    const { data } = copy(source);
    const target = mount("$$\nb\n$$ {#eq-x}\n\nText");
    paste(target, data);
    expect(docToBody(target.state.doc)).toBe("$$\nb\n$$ {#eq-x}\n\nText\n\n$$\na\n$$ {#eq-x-2}\n\nSee @eq-x-2 [@k].");
  });
  it("copies a range inside a paragraph as inline Markdown and pastes it inline", () => {
    const view = mount("- one **two** three");
    // Inside the item's paragraph: from "two" to before " three".
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 7, 10)));
    expect(copy(view).data.store.get("text/plain")).toBe("**two**");
  });
  it("a cut deletes the selection; a read-only view still copies", () => {
    const view = mount("Keep gone");
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 6, 10)));
    expect(copy(view, "cut").data.store.get("text/plain")).toBe("gone");
    expect(docToBody(view.state.doc)).toBe("Keep ");
    const readOnly = mount("Read", undefined, false);
    selectAll(readOnly);
    expect(copy(readOnly).data.store.get("text/plain")).toBe("Read");
  });
});
