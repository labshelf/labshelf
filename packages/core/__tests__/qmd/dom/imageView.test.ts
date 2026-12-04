/** @jest-environment jsdom */
import { EditorState, Selection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { assetNameFor, createImageView, imageFilesPlugin } from "../../../src/qmd/dom/imageView.js";
import { bodyToDoc, docToBody } from "../../../src/qmd/editor/index.js";
import type { NoteFilesPort } from "../../../src/qmd/noteFiles.js";
import { qmdSchema } from "../../../src/qmd/editor/qmdSchema.js";

const make = (src: string, files?: NoteFilesPort, attributes: string | null = null) => {
  const node = qmdSchema.nodes["image"]!.create({ src, alt: "A graph", attributes });
  return createImageView(files)(node, {} as never, () => 0, [], {} as never) as { dom: HTMLElement; destroy(): void };
};
const port = (read: NoteFilesPort["read"]): NoteFilesPort => ({ read, write: async () => undefined, pickTextFile: async () => null });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => jest.restoreAllMocks());

describe("image view", () => {
  it("uses an absolute src as is", () => {
    expect(make("https://x.org/a.png").dom.querySelector("img")?.getAttribute("src")).toBe("https://x.org/a.png");
  });
  it("reads a relative src into a blob URL and revokes it on destroy", async () => {
    URL.createObjectURL = jest.fn(() => "blob:x");
    URL.revokeObjectURL = jest.fn();
    const read = jest.fn(async () => new Uint8Array([1]));
    const view = make("assets/a.png", port(read));
    await flush();
    expect(read).toHaveBeenCalledWith("assets/a.png");
    expect(view.dom.querySelector("img")?.getAttribute("src")).toBe("blob:x");
    view.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:x");
  });
  it("shows the alt text with the path when there is no file", async () => {
    const view = make("assets/a.png", port(async () => null));
    await flush();
    expect(view.dom.querySelector("img")).toBeNull();
    expect(view.dom.textContent).toBe("A graph · not found");
    expect(view.dom.querySelector("[title]")?.getAttribute("title")).toContain("assets/a.png");
    expect(make("assets/a.png").dom.textContent).toBe("A graph");
  });
  it.each([
    ["fig-root.png", "fig-root.png"],
    ["../figures/rel.png", "../figures/rel.png"],
    ["<assets/my fig é.png>", "assets/my fig é.png"],
    ["assets/my%20fig%20%C3%A9.png", "assets/my fig é.png"],
  ])("G26 F9/F10 reads %j through the files port as %j", async (src, path) => {
    URL.createObjectURL = jest.fn(() => "blob:y");
    URL.revokeObjectURL = jest.fn();
    const read = jest.fn(async () => new Uint8Array([1]));
    const view = make(src, port(read));
    await flush();
    expect(read).toHaveBeenCalledWith(path);
    expect(view.dom.querySelector("img")?.getAttribute("src")).toBe("blob:y");
  });
  it("G26 F11 shows a PDF figure as a labelled placeholder, not a broken img", async () => {
    const read = jest.fn(async () => new Uint8Array([1]));
    const view = make("assets/doc.pdf", port(read));
    await flush();
    expect(view.dom.querySelector("img")).toBeNull();
    expect(view.dom.textContent).toContain("PDF figure");
    expect(view.dom.textContent).toContain("doc.pdf");
  });
  it("G26 F9 says the image was not found next to its alt text", async () => {
    const view = make("../figures/none.png", port(async () => null));
    await flush();
    expect(view.dom.querySelector(".qmd-image-missing")?.textContent).toContain("not found");
  });
  it("G26 F12 shows the caption of a #fig- figure under the image", () => {
    const view = make("https://x.org/a.png", undefined, "#fig-pend width=50%");
    expect(view.dom.querySelector(".qmd-image-caption")?.textContent).toBe("A graph");
    expect(make("https://x.org/a.png").dom.querySelector<HTMLElement>(".qmd-image-caption")?.hidden).toBe(true);
  });
});

describe("pasting and dropping image files", () => {
  const files = (existing: string[] = []) => {
    const written = new Map<string, Uint8Array>();
    const port: NoteFilesPort = {
      read: async (path) => (existing.includes(path) || written.has(path) ? new Uint8Array([0]) : null),
      write: async (path, bytes) => { written.set(path, bytes); },
      pickTextFile: async () => null,
    };
    return { port, written };
  };
  const editor = (port: NoteFilesPort) => {
    const plugin = imageFilesPlugin(port);
    const view = new EditorView(document.createElement("div"), { state: EditorState.create({ doc: bodyToDoc("Hello"), plugins: [plugin] }) });
    return { view, plugin };
  };
  const pasteEvent = (file: File) => ({ clipboardData: { files: [file] }, preventDefault: jest.fn() }) as unknown as ClipboardEvent;
  const settle = async () => { for (let i = 0; i < 5; i++) await flush(); };

  it("G26 F8 names an asset from the file, kept safe and unique", () => {
    expect(assetNameFor("pasted shot.png", "image/png", [])).toBe("assets/pasted-shot.png");
    expect(assetNameFor("image.png", "image/png", ["assets/image.png"])).toBe("assets/image-2.png");
    expect(assetNameFor("", "image/jpeg", [])).toBe("assets/image.jpg");
    expect(assetNameFor("Ação é.PNG", "", [])).toBe("assets/Acao-e.png");
  });

  it("G26 F8 a pasted PNG is written under assets/ beside the note and inserted as ![](assets/…)", async () => {
    const { port, written } = files();
    const { view, plugin } = editor(port);
    const event = pasteEvent(new File([new Uint8Array([1, 2])], "pasted shot.png", { type: "image/png" }));
    view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
    expect(plugin.props.handlePaste!.call(plugin, view, event, {} as never)).toBe(true);
    await settle();
    expect([...written.keys()]).toEqual(["assets/pasted-shot.png"]);
    expect(docToBody(view.state.doc)).toBe("Hello![](assets/pasted-shot.png)");
    view.destroy();
  });

  it("G26 F8 a paste without image files is left to the editor", () => {
    const { port } = files();
    const { view, plugin } = editor(port);
    const event = { clipboardData: { files: [] }, preventDefault: jest.fn() } as unknown as ClipboardEvent;
    expect(plugin.props.handlePaste!.call(plugin, view, event, {} as never)).toBe(false);
    view.destroy();
  });
});
