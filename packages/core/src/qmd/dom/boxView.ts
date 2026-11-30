// The view of a box (a div_block): a head with the kind's glyph and word, which opens a menu to change the kind within its family or take the box
// away keeping its content, over the editable body. Columns and a column have no head: the row of columns lays its columns side by side.
import type { Node as ProseNode } from "prosemirror-model";
import type { EditorView, NodeView, NodeViewConstructor } from "prosemirror-view";
import { renderElement } from "../../ui/dom/index.js";
import { showMenu, type MenuEntry } from "../../ui/dom/widgets/index.js";
import { renderIcon } from "../../ui/icons/index.js";
import { BOX_KINDS, boxKind, switchOpener } from "./boxKinds.js";

/** Takes the box at `pos` away, its blocks staying where it was. */
function unwrapBox(view: EditorView, pos: number): void {
  const node = view.state.doc.nodeAt(pos);
  if (node?.type.name !== "div_block") return;
  view.dispatch(view.state.tr.replaceWith(pos, pos + node.nodeSize, node.content).scrollIntoView());
}

/** Turns the box at `pos` into kind `to`, rewriting its opener. */
function setBoxKind(view: EditorView, pos: number, to: string): void {
  const node = view.state.doc.nodeAt(pos);
  if (node?.type.name !== "div_block") return;
  const from = node.attrs.kind as string;
  view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, kind: to, opener: switchOpener(node.attrs.opener as string, from, to) }));
}

class BoxView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private readonly head: HTMLElement;

  constructor(private node: ProseNode, private readonly view: EditorView, private readonly getPos: () => number | undefined) {
    this.head = renderElement("div", { class: "qmd-box-head", contenteditable: "false" });
    this.contentDOM = renderElement("div", { class: "qmd-box-body" });
    this.dom = renderElement("div", { class: "qmd-box" }, this.head, this.contentDOM);
    this.render();
  }

  update(next: ProseNode): boolean {
    if (next.type !== this.node.type) return false;
    const changed = next.attrs.kind !== this.node.attrs.kind;
    this.node = next;
    if (changed) this.render();
    return true;
  }

  /** The head is the view's own: its changes and events never reach the editor. */
  ignoreMutation(mutation: MutationRecord | { type: "selection"; target: Node }): boolean {
    return mutation.type !== "selection" && this.head.contains(mutation.target);
  }
  stopEvent(event: Event): boolean {
    return event.target instanceof Node && this.head.contains(event.target);
  }

  private render(): void {
    const id = this.node.attrs.kind as string;
    const kind = boxKind(id);
    this.dom.className = `qmd-box is-${id} is-${kind?.family ?? "callout"}`;
    this.dom.dataset.kind = id;
    const headless = kind?.family === "columns";
    this.head.hidden = headless;
    if (headless || !kind) { this.head.replaceChildren(); return; }
    const button = renderElement("button", { class: "qmd-box-kind", type: "button", title: "Change or remove this box", "aria-haspopup": "menu" },
      renderElement("span", { class: "qmd-box-icon", html: renderIcon(kind.icon), "aria-hidden": "true" }),
      renderElement("span", { class: "qmd-box-label" }, kind.label));
    button.disabled = !this.view.editable;
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => showMenu(button, this.menu(kind.family, id)));
    this.head.replaceChildren(button);
  }

  private menu(family: string, current: string): MenuEntry[] {
    const at = (): number | undefined => this.getPos();
    const kinds: MenuEntry[] = BOX_KINDS.filter((entry) => entry.family === family && family !== "proof").map((entry) => ({
      label: entry.label, icon: entry.icon, checked: entry.id === current, radio: true,
      onSelect: () => { const pos = at(); if (pos !== undefined) setBoxKind(this.view, pos, entry.id); },
    }));
    return [...kinds, ...(kinds.length > 0 ? ["separator" as const] : []), {
      label: "Remove box, keep its content", icon: "x", onSelect: () => { const pos = at(); if (pos !== undefined) unwrapBox(this.view, pos); },
    }];
  }
}

export function createBoxView(): NodeViewConstructor {
  return (node, view, getPos) => new BoxView(node, view, getPos);
}
