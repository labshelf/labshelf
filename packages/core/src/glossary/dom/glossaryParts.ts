// The pieces the Space Glossary tab and the project Glossary panel share: the origin badge, the suggestion group's label and the entry Adopt takes.
import { renderElement } from "../../ui/dom/index.js";
import type { GlossaryTerm } from "../entry.js";
import type { SuggestionGroup } from "../inherit/compose.js";

const ORIGIN_LABEL = { auto: "Auto", ai: "AI", user: "Yours" } as const;

export const renderOriginBadge = (term: GlossaryTerm): HTMLElement => renderElement("span", { class: "gl-badge", text: ORIGIN_LABEL[term.origin ?? "user"] });

/** True when the entry was adopted from a source entry it still points at. */
export const isAdoptedTerm = (term: GlossaryTerm): boolean => term.source?.termId !== undefined;

/** "learning rate — η in 12 papers, α in 3": the symbols with the number of sources using each; "sources" instead of "papers" when `papersOnly` is false. */
export function formatSuggestionLabel(group: SuggestionGroup, papersOnly: boolean): string {
  const ids = new Set(group.sources.map((source) => source.sourceId));
  const noun = (count: number): string => papersOnly ? (count === 1 ? "paper" : "papers") : (count === 1 ? "source" : "sources");
  const parts = group.symbols.length > 0
    ? group.symbols.map(({ symbol, count }, index) => `${symbol} in ${count}${index === 0 ? ` ${noun(count)}` : ""}`)
    : [`in ${ids.size} ${noun(ids.size)}`];
  return `${group.label} — ${parts.join(", ")}`;
}

/** The entry Adopt takes: the first one using the most common symbol, else the first. */
export function preferredSuggestionSource(group: SuggestionGroup): SuggestionGroup["sources"][number] | undefined {
  const top = group.symbols[0]?.symbol;
  return group.sources.find((source) => top !== undefined && source.entry.symbol === top) ?? group.sources[0];
}
