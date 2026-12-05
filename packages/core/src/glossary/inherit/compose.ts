// Composes what a project or Space glossary shows: its own entries, adopted ones resolved against the live source entry, and the suggestions of its sources grouped by concept and ranked. Pure: the caller reads the files.
import type { Glossary, GlossaryTerm } from "../entry.js";
import { conceptKey, normalizeTerm } from "../entry.js";

/** A glossary the view inherits from: a paper of the project or Space, or a project linked to a Space (its own non-hidden entries). */
export interface InheritedSource { readonly kind: "paper" | "project"; readonly id: string; readonly label: string; readonly entries: readonly GlossaryTerm[] }

/** An own entry as shown; live when an adopted entry was resolved against its source entry. */
export interface ResolvedEntry { readonly entry: GlossaryTerm; readonly live: boolean }

export interface SuggestionGroup { readonly key: string; readonly label: string; readonly sources: readonly { readonly sourceId: string; readonly label: string; readonly entry: GlossaryTerm }[]; readonly symbols: readonly { readonly symbol: string; readonly count: number }[] }

export interface GlossaryView { readonly own: readonly ResolvedEntry[]; readonly suggestions: readonly SuggestionGroup[] }

type GroupSource = SuggestionGroup["sources"][number];

/** The own entry with term, symbol and definition taken from the live entry, except the fields it overrode. */
function resolveAdopted(stored: GlossaryTerm, live: GlossaryTerm): GlossaryTerm {
  const overridden = new Set(stored.overridden ?? []);
  const symbol = overridden.has("symbol") ? stored.symbol : live.symbol;
  const { symbol: _storedSymbol, ...rest } = stored;
  return {
    ...rest,
    term: overridden.has("term") ? stored.term : live.term,
    ...(symbol === undefined ? {} : { symbol }),
    definition: overridden.has("definition") ? stored.definition : live.definition,
  };
}

function resolveOwn(entry: GlossaryTerm, sourcesById: ReadonlyMap<string, InheritedSource>): ResolvedEntry {
  const termId = entry.source?.termId;
  if (entry.source === undefined || termId === undefined) { return { entry, live: false }; }
  const live = sourcesById.get(entry.source.paperId)?.entries.find((candidate) => candidate.id === termId);
  return live === undefined ? { entry, live: false } : { entry: resolveAdopted(entry, live), live: true };
}

/** The concept keys an entry is suggested under: its own, plus each alias's for an abbreviation. */
function groupKeys(entry: GlossaryTerm): string[] {
  const keys = [conceptKey(entry)];
  if (entry.kind === "abbreviation") {
    for (const alias of entry.aliases ?? []) {
      const key = normalizeTerm(alias) === "" ? undefined : conceptKey({ term: alias });
      if (key !== undefined && !keys.includes(key)) { keys.push(key); }
    }
  }
  return keys;
}

/** The most frequent original term, first seen on ties; entries whose own key is the group key are preferred over joined abbreviations. */
function groupLabel(key: string, sources: readonly GroupSource[]): string {
  const native = sources.filter((source) => conceptKey(source.entry) === key);
  const counts = new Map<string, number>();
  for (const source of native.length > 0 ? native : sources) { counts.set(source.entry.term, (counts.get(source.entry.term) ?? 0) + 1); }
  let label = "";
  let best = 0;
  for (const [term, count] of counts) { if (count > best) { label = term; best = count; } }
  return label;
}

/** Each symbol with the number of distinct sources using it, most used first, first seen on ties. */
function groupSymbols(sources: readonly GroupSource[]): { symbol: string; count: number }[] {
  const bySymbol = new Map<string, Set<string>>();
  for (const source of sources) {
    const symbol = source.entry.symbol;
    if (symbol === undefined || symbol === "") { continue; }
    const ids = bySymbol.get(symbol) ?? new Set<string>();
    ids.add(source.sourceId);
    bySymbol.set(symbol, ids);
  }
  return [...bySymbol].map(([symbol, ids]) => ({ symbol, count: ids.size })).sort((a, b) => b.count - a.count);
}

const distinctSources = (group: SuggestionGroup) => new Set(group.sources.map((source) => source.sourceId)).size;

export function composeGlossaryView(own: Glossary, sources: readonly InheritedSource[]): GlossaryView {
  const sourcesById = new Map<string, InheritedSource>();
  for (const source of sources) { if (!sourcesById.has(source.id)) { sourcesById.set(source.id, source); } }

  const ownList = own.terms.filter((entry) => entry.hidden !== true).map((entry) => resolveOwn(entry, sourcesById));

  const adopted = new Set<string>();
  const takenKeys = new Set<string>();
  for (const entry of own.terms) {
    takenKeys.add(conceptKey(entry));
    if (entry.source?.termId !== undefined) { adopted.add(JSON.stringify([entry.source.paperId, entry.source.termId])); }
  }

  const groups = new Map<string, GroupSource[]>();
  for (const source of sources) {
    for (const entry of source.entries) {
      if (entry.hidden === true || adopted.has(JSON.stringify([source.id, entry.id])) || takenKeys.has(conceptKey(entry))) { continue; }
      for (const key of groupKeys(entry)) {
        if (takenKeys.has(key)) { continue; }
        const members = groups.get(key) ?? [];
        members.push({ sourceId: source.id, label: source.label, entry });
        groups.set(key, members);
      }
    }
  }

  const suggestions: SuggestionGroup[] = [...groups].map(([key, members]) => ({
    key, label: groupLabel(key, members), sources: members, symbols: groupSymbols(members),
  }));
  suggestions.sort((a, b) => distinctSources(b) - distinctSources(a) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return { own: ownList, suggestions };
}
