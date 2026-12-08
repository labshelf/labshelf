// Shows an `image` node: an absolute src as is, a relative one (noteRelativePath: beside the note, `<…>` or percent-encoded)
// read through the note's files port into a blob URL, in a box sized by its `{width=…}` attribute and placed by its
// `fig-align` (centred by default), with the width field and the alignment buttons at the top right of its row in an editable
// editor. A PDF shows as a labelled placeholder, a missing file says so, and a `#fig-` figure shows its caption (the alt text).
// Image files pasted or dropped into an editable note are saved under assets/ beside it and inserted as `![](assets/…)`.
import type { Node as ProseNode } from "prosemirror-model";
import { Plugin, TextSelection } from "prosemirror-state";
import type { EditorView, NodeView, NodeViewConstructor } from "prosemirror-view";
import { formatError } from "../../errors/index.js";
import { renderElement, showToast } from "../../ui/dom/index.js";
import { qmdSchema, readAttrAlign, readAttrWidth, setAttrAlign, setAttrWidth } from "../editor/index.js";
import { noteRelativePath, type NoteFilesPort } from "../noteFiles.js";
import { mountMediaControls, showMediaLayout, type MediaControls } from "./mediaControls.js";

const MIME_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", pdf: "application/pdf" };

function mimeTypeOf(path: string): string {
  const dot = path.lastIndexOf(".");
  return (dot < 0 ? undefined : MIME_TYPES[path.slice(dot + 1).toLowerCase()]) ?? "application/octet-stream";
}

/** A Quarto figure label (`#fig-…`) among an image's attributes, which makes its alt text the caption. */
const FIGURE_LABEL = /(?:^|\s)#fig-\S/;

class ImageView implements NodeView {
  /** The full-width row; the controls sit in its corner. */
  readonly dom: HTMLElement = renderElement("span", { class: "qmd-image", contenteditable: "false" });
  /** The sized and aligned box around the image. */
  private readonly box: HTMLElement = renderElement("span", { class: "qmd-media-box" });
  private blobUrl: string | null = null;
  private loadId = 0;
  private readonly controls: MediaControls | null = null;
  /** The caption under a `#fig-` figure; hidden otherwise. */
  private readonly caption: HTMLElement = renderElement("span", { class: "qmd-image-caption" });

  constructor(private node: ProseNode, private readonly files: NoteFilesPort | undefined, view: EditorView | undefined, getPos: () => number | undefined) {
    this.dom.append(this.box, this.caption);
    if (view?.editable) {
      this.controls = mountMediaControls(this.dom, {
        width: () => readAttrWidth(this.attributes()),
        align: () => readAttrAlign(this.attributes()),
        preview: (width, align) => showMediaLayout(this.box, width, align),
        commit: (width, align) => {
          const pos = getPos();
          if (pos === undefined) return;
          const attributes = setAttrAlign(setAttrWidth(this.attributes() ?? "", width), align);
          view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, attributes: attributes.trim() === "" ? null : attributes }));
        },
      });
    }
    this.show(this.placeholder());
    this.load();
    this.showLayout();
  }

  private attributes(): string | null {
    return this.node.attrs.attributes as string | null;
  }

  private showLayout(): void {
    showMediaLayout(this.box, readAttrWidth(this.attributes()), readAttrAlign(this.attributes()));
    const isFigure = FIGURE_LABEL.test(this.attributes() ?? "") && (this.node.attrs.alt as string) !== "";
    this.caption.textContent = isFigure ? (this.node.attrs.alt as string) : "";
    this.caption.hidden = !isFigure;
    this.controls?.sync();
  }

  /** The alt text in a quiet box; `note` ("not found") follows it once the read has failed. */
  private placeholder(note?: string): HTMLElement {
    const path = this.node.attrs.src as string;
    const alt = this.node.attrs.alt as string;
    const text = note === undefined ? alt : `${alt === "" ? path : alt} · ${note}`;
    return renderElement("span", { class: "qmd-image-missing", title: note === undefined ? path : `Image ${note}: ${path}`, text });
  }

  private show(dom: HTMLElement): void {
    this.box.replaceChildren(dom);
    this.dom.classList.toggle("has-image", dom.tagName === "IMG");
  }

  private release(): void {
    if (this.blobUrl) { URL.revokeObjectURL(this.blobUrl); this.blobUrl = null; }
  }

  private load(): void {
    const id = ++this.loadId;
    const src = this.node.attrs.src as string;
    const alt = this.node.attrs.alt as string;
    this.release();
    if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(src) || src.startsWith("//")) {
      this.show(renderElement("img", { src, alt }));
      return;
    }
    const path = noteRelativePath(src);
    if (!this.files || path === null) { return; }
    const missing = (): void => { if (id === this.loadId) this.show(this.placeholder("not found")); };
    void this.files.read(path).then((bytes) => {
      if (id !== this.loadId) { return; }
      if (bytes === null) { missing(); return; }
      const type = mimeTypeOf(path);
      // PLATFORM: an img cannot draw a PDF; Quarto uses one as a vector figure for LaTeX output.
      if (type === "application/pdf") {
        this.show(renderElement("span", { class: "qmd-image-missing qmd-image-pdf", title: path, text: `PDF figure · ${path.split("/").pop() ?? path}` }));
        return;
      }
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
      this.blobUrl = url;
      this.show(renderElement("img", { src: url, alt }));
    }, missing);
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.node.type) { return false; }
    if (node.attrs.src !== this.node.attrs.src || node.attrs.alt !== this.node.attrs.alt) return false;
    this.node = node;
    this.showLayout();
    return true;
  }

  stopEvent(event: Event): boolean { return this.controls?.isControlEvent(event) ?? false; }
  ignoreMutation(): boolean { return true; }
  destroy(): void { this.loadId += 1; this.release(); }
}

/** A node view for `image`; `files` reads a relative src, without it (or when the read fails) the alt text shows in a quiet placeholder. An editable view gets the width and alignment controls. */
export function createImageView(files?: NoteFilesPort): NodeViewConstructor {
  return (node, view, getPos) => new ImageView(node, files, view, getPos);
}

/** The extension a saved image keeps: its own when it is an image one, else the one of its MIME type. */
function imageExtension(name: string, type: string): string | undefined {
  const dot = name.lastIndexOf(".");
  const own = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
  if (own in MIME_TYPES) return own === "jpeg" ? "jpg" : own;
  const byType = Object.entries(MIME_TYPES).find(([, mime]) => mime === type)?.[0];
  return byType === "jpeg" ? "jpg" : byType;
}

/** The image files a paste or drop carries. */
function imageFilesOf(data: DataTransfer | null): File[] {
  return data ? Array.from(data.files).filter((file) => imageExtension(file.name, file.type) !== undefined) : [];
}

/**
 * `assets/<name>.<ext>` for a pasted or dropped file: accents dropped, every run of other characters than letters, digits,
 * '.', '_' and '-' made one '-', "image" for a name with nothing left, and "-2", "-3"… until it is not in `taken`.
 */
export function assetNameFor(name: string, type: string, taken: readonly string[]): string {
  const extension = imageExtension(name, type) ?? "png";
  const dot = name.lastIndexOf(".");
  const stem = (dot < 0 ? name : name.slice(0, dot)).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "") || "image";
  let path = `assets/${stem}.${extension}`;
  for (let n = 2; taken.includes(path); n++) path = `assets/${stem}-${n}.${extension}`;
  return path;
}

/** The bytes of a pasted or dropped file, read through FileReader where File has no arrayBuffer. */
export async function bytesOf(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
  // PLATFORM: jsdom's File has no arrayBuffer.
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file"));
    reader.readAsArrayBuffer(file);
  });
}

/** Writes each file under a free assets/ name and inserts its image at `at` (the caret when undefined or the note changed meanwhile). */
async function saveAndInsert(view: EditorView, files: NoteFilesPort, picked: readonly File[], at: number | undefined): Promise<void> {
  const doc = view.state.doc;
  const paths: string[] = [];
  try {
    for (const file of picked) {
      // A name already used beside the note gets the next free suffix, so a paste never overwrites an asset.
      const taken = [...paths];
      let path = assetNameFor(file.name, file.type, taken);
      while (await files.read(path) !== null) { taken.push(path); path = assetNameFor(file.name, file.type, taken); }
      await files.write(path, await bytesOf(file));
      paths.push(path);
    }
  } catch (error) {
    showToast(`Could not save the image: ${formatError(error)}`, "error");
  }
  if (paths.length === 0 || view.isDestroyed) return;
  const tr = view.state.tr;
  if (at !== undefined && view.state.doc === doc) tr.setSelection(TextSelection.near(doc.resolve(at)));
  for (const src of paths) tr.replaceSelectionWith(qmdSchema.nodes.image!.create({ src, alt: "", attributes: null }), false);
  view.dispatch(tr.scrollIntoView());
}

/** Saves image files pasted or dropped into an editable note under assets/ through `files`, then inserts them; other pastes and drops go on as before. */
export function imageFilesPlugin(files: NoteFilesPort): Plugin {
  return new Plugin({
    props: {
      handlePaste(view, event) {
        const picked = imageFilesOf(event.clipboardData);
        if (picked.length === 0) return false;
        event.preventDefault();
        void saveAndInsert(view, files, picked, undefined);
        return true;
      },
      handleDrop(view, event) {
        const picked = imageFilesOf(event.dataTransfer);
        if (picked.length === 0) return false;
        event.preventDefault();
        void saveAndInsert(view, files, picked, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
    },
  });
}
