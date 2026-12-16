// A list of fixed-height rows that draws only the ones near the viewport, with one focus stop and the keys of a tree or a listbox.
import { renderElement } from "../../ui/dom/index.js";

/** The height of a row in CSS pixels; source-viewer.css sets the same one on `.sv-row`. */
const ROW_HEIGHT = 22;
const OVERSCAN = 10;
/** What a list that has no layout yet is taken to show. */
const UNMEASURED_HEIGHT = 600;

export interface RowListOptions<T> {
  role: "tree" | "listbox";
  label: string;
  /** Fills the empty element of a row: its content, and attributes such as `aria-level`. */
  fill(row: HTMLElement, item: T): void;
  onActivate(item: T, index: number): void;
  /** A key the list does not use itself; true when it was handled. */
  onKey?(key: string, item: T, index: number): boolean;
}

export interface RowList<T> {
  el: HTMLElement;
  /** Replaces the rows; the active one stays at `active`, else at the same position. */
  set(items: readonly T[], active?: number): void;
  setActive(index: number): void;
}

let listCount = 0;

class WindowedRows<T> implements RowList<T> {
  readonly el: HTMLElement;
  private readonly id = `sv-list-${++listCount}`;
  private readonly body = renderElement("div", { class: "sv-rows", role: "presentation" });
  private items: readonly T[] = [];
  private active = 0;

  constructor(private readonly options: RowListOptions<T>) {
    this.el = renderElement("div", { class: "sv-list", role: options.role, "aria-label": options.label, tabindex: "0" }, this.body);
    this.el.addEventListener("scroll", () => this.draw());
    this.el.addEventListener("click", (event) => this.onClick(event));
    this.el.addEventListener("keydown", (event) => this.onKeydown(event));
  }

  set(items: readonly T[], active = this.active): void {
    this.items = items;
    this.active = this.clamp(active);
    this.draw();
  }

  setActive(index: number): void {
    this.active = this.clamp(index);
    const top = this.active * ROW_HEIGHT;
    if (top < this.el.scrollTop) this.el.scrollTop = top;
    else if (top + ROW_HEIGHT > this.el.scrollTop + this.height()) this.el.scrollTop = top + ROW_HEIGHT - this.height();
    this.draw();
  }

  private clamp(index: number): number { return Math.min(Math.max(index, 0), Math.max(this.items.length - 1, 0)); }
  private height(): number { return this.el.clientHeight || UNMEASURED_HEIGHT; }

  private draw(): void {
    const start = Math.max(0, Math.floor(this.el.scrollTop / ROW_HEIGHT) - OVERSCAN);
    const end = Math.min(this.items.length, Math.ceil((this.el.scrollTop + this.height()) / ROW_HEIGHT) + OVERSCAN);
    this.body.style.height = `${this.items.length * ROW_HEIGHT}px`;
    const rows: HTMLElement[] = [];
    for (let i = start; i < end; i++) rows.push(this.createRow(i));
    this.body.replaceChildren(...rows);
    if (this.active >= start && this.active < end) this.el.setAttribute("aria-activedescendant", `${this.id}-${this.active}`);
    else this.el.removeAttribute("aria-activedescendant");
  }

  private createRow(index: number): HTMLElement {
    const row = renderElement("div", {
      class: `sv-row${index === this.active ? " active" : ""}`, role: this.options.role === "tree" ? "treeitem" : "option", id: `${this.id}-${index}`, "data-index": index,
      "aria-setsize": this.items.length, "aria-posinset": index + 1, style: `top: ${index * ROW_HEIGHT}px`,
    });
    this.options.fill(row, this.items[index]!);
    return row;
  }

  private onClick(event: MouseEvent): void {
    const index = (event.target as Element).closest<HTMLElement>(".sv-row")?.dataset.index;
    if (index === undefined) return;
    this.setActive(Number(index));
    this.options.onActivate(this.items[this.active]!, this.active);
  }

  private onKeydown(event: KeyboardEvent): void {
    const item = this.items[this.active];
    if (item === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = this.keyTarget(event.key);
    if (target !== undefined) this.setActive(target);
    else if (event.key === "Enter" || event.key === " ") this.options.onActivate(item, this.active);
    else if (!this.options.onKey?.(event.key, item, this.active)) return;
    event.preventDefault();
  }

  private keyTarget(key: string): number | undefined {
    const page = Math.floor(this.height() / ROW_HEIGHT);
    const targets: Readonly<Record<string, number>> = {
      ArrowDown: this.active + 1, ArrowUp: this.active - 1, Home: 0, End: this.items.length - 1, PageDown: this.active + page, PageUp: this.active - page,
    };
    return targets[key];
  }
}

export function createRowList<T>(options: RowListOptions<T>): RowList<T> {
  return new WindowedRows(options);
}
