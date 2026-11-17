// The Tools column's Format tab: what makes a note look good with the least effort. Style picks the note's look in one click; Review lists what is
// untidy and fixes it; Structure shapes the note by its headings; Blocks adds a callout, a theorem-like block, a proof or two columns where the caret
// is, around the selected blocks when there are some.
import { renderElement, showToast } from "../../../ui/dom/index.js";
import { renderIcon } from "../../../ui/icons/index.js";
import { boxKind } from "../boxKinds.js";
import type { IssueRule } from "../formatReview.js";
import type { NoteBarEditor } from "../noteBar.js";
import { NOTE_STYLES, type NoteStyle } from "../../noteViewState.js";
import { formatSection, keepFocus } from "./formatParts.js";
import { reviewSection } from "./reviewSection.js";
import { structureSection } from "./structureSection.js";

export interface FormatContext {
  editors(): readonly NoteBarEditor[];
  /** Where a new box goes: after the caret of the editor last focused, else at the end of the last item. */
  target(): { handle: NoteBarEditor["handle"]; at: "caret" | "end" } | undefined;
  style(): NoteStyle;
  setStyle(style: NoteStyle): void;
}

/** What the tab keeps while the column lives: the Review groups left open. */
export interface FormatMemory { readonly expanded: Set<IssueRule> }
export const createFormatMemory = (): FormatMemory => ({ expanded: new Set() });

const STYLE_WORDS: Readonly<Record<NoteStyle, { name: string; about: string }>> = {
  clean: { name: "Clean", about: "Sans-serif and airy: the default look" },
  article: { name: "Article", about: "Serif type and numbered headings: reads like a paper" },
  compact: { name: "Compact", about: "Tighter spacing and smaller type: more of the note on screen" },
};

/** A style's card: a small drawing of a page in that look, then its name. */
function styleCard(style: NoteStyle, pressed: boolean, onPick: () => void): HTMLButtonElement {
  const line = (cls: string): HTMLElement => renderElement("span", { class: `qmd-style-line ${cls}` });
  const preview = renderElement("span", { class: `qmd-style-preview is-${style}`, "aria-hidden": "true" },
    renderElement("span", { class: "qmd-style-heading" }, style === "article" ? "1  Aa" : "Aa"), line("is-full"), line("is-full"), line("is-short"),
    ...(style === "compact" ? [line("is-full"), line("is-full"), line("is-short")] : []));
  const card = keepFocus(renderElement("button", { class: "qmd-style-card", type: "button", "aria-pressed": String(pressed), title: STYLE_WORDS[style].about },
    preview, renderElement("span", { class: "qmd-style-name" }, STYLE_WORDS[style].name)));
  card.addEventListener("click", onPick);
  return card;
}

function styleSection(ctx: FormatContext): HTMLElement {
  const cards = renderElement("div", { class: "qmd-style-cards", role: "group", "aria-label": "Note style" });
  const about = renderElement("p", { class: "qmd-format-note" });
  const render = (): void => {
    const current = ctx.style();
    cards.replaceChildren(...NOTE_STYLES.map((style) => styleCard(style, style === current, () => { ctx.setStyle(style); render(); })));
    about.textContent = STYLE_WORDS[current].about;
  };
  render();
  return formatSection("Style", [], cards, about);
}

/** The boxes Blocks offers, each with the line that says what it is for. */
const BLOCKS: readonly [string, string][] = [
  ["note", "A side remark"], ["tip", "A helpful hint"], ["warning", "Watch out"], ["important", "Don't miss this"],
  ["definition", "Numbered"], ["theorem", "Numbered, in italics"], ["example", "Numbered"], ["proof", "Ends with ∎"], ["columns", "Side by side"],
];

function blocksSection(ctx: FormatContext): HTMLElement {
  const grid = renderElement("div", { class: "qmd-blocks" }, ...BLOCKS.map(([id, about]) => {
    const kind = boxKind(id)!;
    const button = keepFocus(renderElement("button", { class: `qmd-block-card is-${id} is-${kind.family}`, type: "button", title: `Add ${id === "columns" ? "two columns" : `a ${kind.label.toLowerCase()}`} after the caret, or around the selected blocks` },
      renderElement("span", { class: "qmd-block-icon", html: renderIcon(kind.icon), "aria-hidden": "true" }),
      renderElement("span", { class: "qmd-block-text" },
        renderElement("span", { class: "qmd-block-name" }, id === "columns" ? "Two columns" : kind.label), renderElement("span", { class: "qmd-block-about" }, about))));
    button.addEventListener("click", () => {
      const target = ctx.target();
      if (target && target.handle.insertBox(id, target.at)) { target.handle.focus(); return; }
      showToast("Switch the note to the visual editor to add a box.", "info");
    });
    return button;
  }));
  return formatSection("Blocks", [renderElement("span", { class: "qmd-format-hint" }, "Select text to wrap it")], grid);
}

/** Mounts the Format tab into `panel`; refresh() re-reads the review and the structure, rebuilding only what changed. */
export function mountFormatTab(panel: HTMLElement, ctx: FormatContext, memory: FormatMemory): { refresh(): void; destroy(): void } {
  const review = reviewSection(ctx.editors, memory.expanded);
  const structure = structureSection(ctx.editors);
  const el = renderElement("div", { class: "qmd-format" }, styleSection(ctx), review.el, structure.el, blocksSection(ctx));
  panel.append(el);
  const refresh = (): void => { review.render(); structure.render(); };
  refresh();
  return { refresh, destroy: () => el.remove() };
}
