// The kinds of box a note can hold (a callout, a theorem-like block, a proof, columns): their words, glyphs and families, the Quarto fences a new box
// is written with, and how a box changes kind within its family by rewriting its opener.
import type { IconName } from "../../ui/icons/index.js";

type BoxFamily = "callout" | "theorem" | "proof" | "columns";

export interface BoxKind { readonly id: string; readonly label: string; readonly icon: IconName; readonly family: BoxFamily }

const kind = (id: string, label: string, icon: IconName, family: BoxFamily): BoxKind => ({ id, label, icon, family });

/** Every kind in the order the Format tab and the kind menu list them. */
export const BOX_KINDS: readonly BoxKind[] = [
  kind("note", "Note", "info", "callout"),
  kind("tip", "Tip", "target", "callout"),
  kind("important", "Important", "pin", "callout"),
  kind("warning", "Warning", "warning", "callout"),
  kind("caution", "Caution", "warning", "callout"),
  kind("definition", "Definition", "book", "theorem"),
  kind("theorem", "Theorem", "sigma", "theorem"),
  kind("lemma", "Lemma", "sigma", "theorem"),
  kind("proposition", "Proposition", "sigma", "theorem"),
  kind("corollary", "Corollary", "sigma", "theorem"),
  kind("example", "Example", "edit", "theorem"),
  kind("proof", "Proof", "check-square", "proof"),
  kind("columns", "Columns", "grid", "columns"),
  kind("column", "Column", "grid", "columns"),
];

export function boxKind(id: string): BoxKind | undefined {
  return BOX_KINDS.find((entry) => entry.id === id);
}

/** The id prefix Quarto numbers each theorem-like kind by. */
const THEOREM_PREFIX: Readonly<Record<string, string>> = { theorem: "thm", lemma: "lem", corollary: "cor", proposition: "prp", definition: "def", example: "exm" };

/** A short id for a new theorem-like block, unique enough within a note. */
function newLabel(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).slice(-4)}${Math.floor(Math.random() * 36 * 36).toString(36)}`;
}

/** The Markdown of a new box of `id` around `body` (Markdown blocks); two columns hold `body` and an empty column. */
export function boxMarkdown(id: string, body: string): string {
  const inner = body.replace(/\s+$/, "");
  if (id === "columns") return `:::: {.columns}\n::: {.column width="50%"}\n${inner}\n:::\n\n::: {.column width="50%"}\n\n:::\n::::\n`;
  if (id === "proof") return `::: {.proof}\n${inner}\n:::\n`;
  const prefix = THEOREM_PREFIX[id];
  if (prefix) return `::: {#${newLabel(prefix)}}\n${inner}\n:::\n`;
  return `::: {.callout-${id}}\n${inner}\n:::\n`;
}

/** `opener` rewritten from kind `from` to kind `to` of the same family: a callout's class, or a theorem-like block's id prefix (its name kept). */
export function switchOpener(opener: string, from: string, to: string): string {
  if (boxKind(from)?.family === "callout") return opener.replace(`.callout-${from}`, `.callout-${to}`);
  const was = THEOREM_PREFIX[from];
  const next = THEOREM_PREFIX[to];
  return was && next ? opener.replace(`#${was}-`, `#${next}-`) : opener;
}
