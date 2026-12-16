// The Outline tab: the declarations or headings of the open file, with the ones that are not proved marked in words.
import { renderElement } from "../../ui/dom/index.js";
import { outlineSymbols, type LineRange, type OutlineSymbol } from "../anchors/index.js";
import { createRowList } from "./rowList.js";

export interface OutlinePane {
  el: HTMLElement;
  /** Shows the outline of `file`; undefined when no text file is open. */
  setFile(file: { path: string; text: string } | undefined): void;
}

const MARK_TITLE = { sorry: "Its own text contains sorry or admit", axiom: "Assumed, not proved" } as const;

function indentOf(symbol: OutlineSymbol): number {
  return symbol.level === undefined ? 0 : symbol.level - 1;
}

export function createOutlinePane(onGo: (lines: LineRange) => void): OutlinePane {
  const status = renderElement("div", { class: "sv-pane-status", role: "status" });
  const list = createRowList<OutlineSymbol>({
    role: "listbox", label: "Outline",
    fill(el, symbol) {
      el.title = `${symbol.name}, line ${symbol.lines.start}`;
      el.setAttribute("aria-selected", "false");
      el.style.paddingInlineStart = `calc(var(--ls-space-4) + ${indentOf(symbol) * 12}px)`;
      const mark = symbol.unproved;
      el.append(
        renderElement("span", { class: "sv-row-name", text: symbol.name }),
        mark ? renderElement("span", { class: "sv-mark", text: mark, title: MARK_TITLE[mark] }) : "",
        symbol.kind === "heading" || mark === symbol.kind ? "" : renderElement("span", { class: "sv-row-kind", text: symbol.kind }),
      );
    },
    onActivate: (symbol) => onGo(symbol.lines),
  });
  return {
    el: renderElement("div", { class: "sv-pane-body" }, list.el, status),
    setFile(file) {
      const symbols = file ? outlineSymbols(file.path, file.text) : [];
      list.el.hidden = symbols.length === 0;
      list.set(symbols, 0);
      const unproved = symbols.filter((symbol) => symbol.unproved).length;
      if (!file) status.textContent = "Open a text file to see its outline.";
      else if (symbols.length === 0) status.textContent = "No declarations or headings were found in this file.";
      else status.textContent = `${symbols.length.toLocaleString("en")} in this file${unproved ? `, ${unproved} marked sorry or axiom` : ""}`;
    },
  };
}
