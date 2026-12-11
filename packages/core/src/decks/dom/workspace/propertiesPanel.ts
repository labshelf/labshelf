// The properties of a talk's selected slide in the workspace's right panel: its title, its layout and one row per element with the
// properties the source carries in a known form. Each change is written to the source when the field is committed or released.
import { renderElement, renderIcon, type IconName } from "../../../ui/dom/index.js";
import {
  SLIDE_LAYOUTS, describeSourceDeckNode, readSourceSlideLayout,
  type SlideLayout, type SourceDeckAlign, type SourceDeckFormat, type SourceDeckNode, type SourceDeckPath, type SourceDeckPropName,
} from "../../index.js";

export interface PropertiesHooks {
  format: SourceDeckFormat;
  /** Writes a property of the slide (an empty `path`) or of the element at `path` under it; false when the source refused the value. */
  write(path: SourceDeckPath, prop: SourceDeckPropName, value: string | number): boolean;
  /** Gives the slide another layout. */
  layout(layout: SlideLayout): void;
  /** Picks a new image for the figure at `path`; absent, the path is edited as text only. */
  replaceImage?(path: SourceDeckPath): void;
}

/** The selected slide with its tree index and the text of the file it is in, or why there is nothing to show. */
type PropertiesView = { slide: SourceDeckNode; index: number; text: string } | { hint: string };

export interface PropertiesPanel {
  element: HTMLElement;
  render(view: PropertiesView): void;
}

const NODE_KINDS: Record<SourceDeckNode["kind"], string> = {
  column: "Column", block: "Block", slide: "Slide", figure: "Figure", equation: "Equation", list: "List", table: "Table", columns: "Columns", text: "Text", code: "Code",
};
const ALIGNS: ReadonlyArray<{ value: SourceDeckAlign; label: string }> = [{ value: "left", label: "Left" }, { value: "center", label: "Center" }, { value: "right", label: "Right" }];
const NOT_SET = "not set in a form LabShelf can edit";
const NO_TITLE = "This slide has no title in a form LabShelf can edit";
const LAYOUT_NOTE = "Layout rewrites a slide whose body is still a starter layout; an edited slide keeps its code.";
const LABEL_LENGTH = 40;

/** What one panel keeps between draws. */
interface PanelState {
  hooks: PropertiesHooks;
  body: HTMLElement;
  title: HTMLElement;
  /** The slide and source the body was drawn from: the same ones keep the fields as they are, with a refused text and its message. */
  drawn: string | undefined;
  /** The slide the open rows belong to, and the paths of those rows. */
  slide: string | undefined;
  open: Set<string>;
}

/** A labelled control with the line that says why a value was refused; `key` finds the control again after a redraw. */
function field(key: string, label: string, control: HTMLElement, focusable: HTMLElement = control): { element: HTMLElement; refuse(reason: string): void } {
  focusable.dataset["field"] = key;
  const message = renderElement("span", { class: "dw-field-message", role: "status" });
  return {
    element: renderElement("label", { class: "dw-field" }, renderElement("span", { class: "dw-field-label", text: label }), control, message),
    refuse(reason) { message.textContent = reason; },
  };
}

/** A property the node does not carry in a known form: shown, never written. */
function notSet(label: string): HTMLElement {
  return renderElement("div", { class: "dw-field" }, renderElement("span", { class: "dw-field-label", text: label }), renderElement("span", { class: "dw-props-note", text: NOT_SET }));
}

/** A text input that writes on Enter or when it loses the focus with a changed value; a refused value stays in the field with the reason. */
function textField(key: string, label: string, value: string, write: (value: string) => boolean, reason: string, extra?: HTMLElement): HTMLElement {
  const input = renderElement("input", { type: "text", class: "dw-input", value });
  const made = field(key, label, extra ? renderElement("span", { class: "dw-input-row" }, input, extra) : input, input);
  input.addEventListener("change", () => made.refuse(input.value === value || write(input.value) ? "" : reason));
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") input.blur(); });
  return made.element;
}

/** A 10–100% slider of a fraction that writes when released. */
function fractionField(key: string, label: string, value: number, write: (value: number) => boolean): HTMLElement {
  const input = renderElement("input", { type: "range", class: "dw-range", min: "10", max: "100", step: "1", value: String(Math.round(value * 100)) });
  const shown = renderElement("span", { class: "dw-range-value", text: `${Math.round(value * 100)}%` });
  const made = field(key, label, renderElement("span", { class: "dw-range-row" }, input, shown), input);
  input.addEventListener("input", () => { shown.textContent = `${input.value}%`; });
  input.addEventListener("change", () => made.refuse(write(Number(input.value) / 100) ? "" : "A width goes from 10% to 100%."));
  return made.element;
}

function alignField(key: string, current: SourceDeckAlign | undefined, write: (value: SourceDeckAlign) => boolean): HTMLElement {
  const group = renderElement("span", { class: "dw-segmented", role: "radiogroup", "aria-label": "Align" });
  const message = renderElement("span", { class: "dw-field-message", role: "status" });
  for (const { value, label } of ALIGNS) {
    const button = renderElement("button", { type: "button", role: "radio", "aria-checked": String(current === value), text: label });
    button.dataset["field"] = `${key}.${value}`;
    button.addEventListener("click", () => { message.textContent = current === value || write(value) ? "" : "LabShelf cannot align this here. Edit it in code."; });
    group.append(button);
  }
  return renderElement("div", { class: "dw-field" }, renderElement("span", { class: "dw-field-label", text: "Align" }), group, message);
}

/** A floating-bar icon button that keeps the focus where it was. */
export function actionButton(icon: IconName, label: string, run: () => void, extra = ""): HTMLButtonElement {
  const button = renderElement("button", { type: "button", class: `dw-action ${extra}`.trim(), title: label, "aria-label": label, html: renderIcon(icon) });
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", run);
  return button;
}

const textReason = (format: SourceDeckFormat): string =>
  `Not written: the text must stay on one line and its ${format === "latex" ? "braces { }" : "brackets [ ]"} must pair up.`;

/** A few words that tell an element from its siblings: a figure's file, else the start of its source. */
function shortLabel(node: SourceDeckNode, text: string): string {
  if (node.kind === "figure" && node.props.src) return node.props.src.split("/").pop() ?? node.props.src;
  if (node.title) return node.title;
  const source = text.slice(node.bodyRange?.[0] ?? node.range[0], node.bodyRange?.[1] ?? node.range[1]).replace(/\s+/g, " ").trim();
  return source.length > LABEL_LENGTH ? `${source.slice(0, LABEL_LENGTH)}…` : source;
}

/** The fields of a figure: Source with Replace image, Width, Caption and Align. */
function figureFields(ps: PanelState, node: SourceDeckNode, path: SourceDeckPath): HTMLElement[] {
  const { hooks } = ps;
  const key = path.join(".");
  const write = (prop: SourceDeckPropName) => (value: string | number): boolean => hooks.write(path, prop, value);
  const replace = hooks.replaceImage ? renderElement("button", { type: "button", class: "dw-button", text: "Replace image…" }) : undefined;
  replace?.addEventListener("click", () => hooks.replaceImage?.(path));
  const braces = hooks.format === "latex" ? " or hold braces" : "";
  return [
    node.props.src === undefined ? notSet("Source") : textField(`${key}.src`, "Source", node.props.src, write("src"), `Not written: a path cannot be empty${braces}.`, replace),
    node.props.width === undefined ? notSet("Width") : fractionField(`${key}.width`, "Width", node.props.width, write("width")),
    node.props.caption === undefined ? notSet("Caption") : textField(`${key}.caption`, "Caption", node.props.caption, write("caption"), textReason(hooks.format)),
    alignField(`${key}.align`, node.props.align, write("align")),
  ];
}

/** The columns of a `columns` element: a Width each, then the elements each holds. */
function columnFields(ps: PanelState, node: SourceDeckNode, path: SourceDeckPath, text: string): HTMLElement[] {
  return (node.children ?? []).flatMap((column, c) => {
    if (column.kind !== "column") return [elementRow(ps, column, [...path, c], text)];
    const at = [...path, c];
    const label = `Column ${c + 1} width`;
    const width = column.props.columnWidth === undefined ? notSet(label)
      : fractionField(`${at.join(".")}.columnWidth`, label, column.props.columnWidth, (value) => ps.hooks.write(at, "columnWidth", value));
    return [width, ...(column.children ?? []).map((child, i) => elementRow(ps, child, [...at, i], text))];
  });
}

/** One element of the slide: its kind and a short label; a figure, a text and a `columns` element open to their fields. */
function elementRow(ps: PanelState, node: SourceDeckNode, path: SourceDeckPath, text: string): HTMLElement {
  const key = path.join(".");
  const names = [renderElement("span", { class: "dw-props-kind", text: NODE_KINDS[node.kind] }), renderElement("span", { class: "dw-el-label", text: shortLabel(node, text) })];
  const fields = (): HTMLElement[] =>
    node.kind === "figure" ? figureFields(ps, node, path)
      : node.kind === "text" ? [alignField(`${key}.align`, node.props.align, (value) => ps.hooks.write(path, "align", value))]
        : columnFields(ps, node, path, text);
  if (node.kind !== "figure" && node.kind !== "text" && node.kind !== "columns") {
    return renderElement("div", { class: "dw-el", "data-kind": node.kind }, renderElement("div", { class: "dw-el-head" }, ...names));
  }
  const open = ps.open.has(key);
  const head = renderElement("button", { type: "button", class: "dw-el-head", "aria-expanded": String(open), html: renderIcon("chevron-down") });
  head.dataset["field"] = `${key}.head`;
  head.append(...names);
  const body = renderElement("div", { class: "dw-el-body" }, ...(open ? fields() : []));
  body.hidden = !open;
  head.addEventListener("click", () => {
    const now = !ps.open.has(key);
    if (now) ps.open.add(key); else ps.open.delete(key);
    head.setAttribute("aria-expanded", String(now));
    body.hidden = !now;
    body.replaceChildren(...(now ? fields() : []));
  });
  return renderElement("div", { class: "dw-el", "data-kind": node.kind }, head, body);
}

function titleField(ps: PanelState, slide: SourceDeckNode, text: string): HTMLElement {
  if (slide.titleRange) return textField("title", "Title", text.slice(slide.titleRange[0], slide.titleRange[1]), (value) => ps.hooks.write([], "title", value), textReason(ps.hooks.format));
  const input = renderElement("input", { type: "text", class: "dw-input", disabled: true, "aria-label": "Title" });
  return renderElement("div", { class: "dw-field" }, renderElement("span", { class: "dw-field-label", text: "Title" }), input, renderElement("span", { class: "dw-props-note", text: NO_TITLE }));
}

/** The slide's layout among the starter layouts while its body is still one of them. */
function layoutField(ps: PanelState, slide: SourceDeckNode, text: string): HTMLElement {
  const current = readSourceSlideLayout(ps.hooks.format, text, slide);
  const select = renderElement("select", { class: "dw-input", ...(current === undefined ? { disabled: true } : {}) });
  if (current === undefined) select.append(renderElement("option", { text: "Edited in code", selected: true }));
  else for (const { id, label } of SLIDE_LAYOUTS) select.append(renderElement("option", { value: id, text: label, ...(id === current ? { selected: true } : {}) }));
  select.addEventListener("change", () => ps.hooks.layout(select.value as SlideLayout));
  const made = field("layout", "Layout", select);
  made.element.append(renderElement("span", { class: "dw-props-note", text: LAYOUT_NOTE }));
  return made.element;
}

function draw(ps: PanelState, view: PropertiesView): void {
  if (!("slide" in view)) {
    ps.title.replaceChildren(renderElement("span", { text: "Properties" }));
    ps.body.replaceChildren(renderElement("p", { class: "dw-props-note", text: view.hint }));
    return;
  }
  const { slide, index, text } = view;
  ps.title.replaceChildren(renderElement("span", { class: "dw-props-kind", text: NODE_KINDS.slide }), renderElement("span", { text: describeSourceDeckNode(slide, index) }));
  const elements = (slide.children ?? []).map((child, i) => elementRow(ps, child, [i], text));
  ps.body.replaceChildren(
    titleField(ps, slide, text), layoutField(ps, slide, text),
    renderElement("div", { class: "dw-panel-heading", text: "Elements" }),
    ...(elements.length ? elements : [renderElement("p", { class: "dw-props-note", text: "This slide has no elements yet." })]));
}

export function createPropertiesPanel(hooks: PropertiesHooks): PropertiesPanel {
  const body = renderElement("div", { class: "dw-props-body" });
  const title = renderElement("div", { class: "dw-props-title" });
  const element = renderElement("aside", { class: "dw-props", "aria-label": "Properties" }, title, body);
  const ps: PanelState = { hooks, body, title, drawn: undefined, slide: undefined, open: new Set() };

  return {
    element,
    render(view) {
      const slide = "slide" in view ? `${view.slide.file ?? ""}:${view.index}` : undefined;
      const drawn = "slide" in view ? `${slide}\n${view.text.slice(view.slide.range[0], view.slide.range[1])}` : `\n${view.hint}`;
      if (drawn === ps.drawn) return;
      if (slide !== ps.slide) ps.open.clear();
      ps.slide = slide;
      ps.drawn = drawn;
      // The field in use keeps the focus across the redraw its own write caused (a slider moved by the keys, a row just opened).
      const focused = element.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset["field"] : undefined;
      draw(ps, view);
      if (focused !== undefined) [...body.querySelectorAll<HTMLElement>("[data-field]")].find((control) => control.dataset["field"] === focused)?.focus();
    },
  };
}
