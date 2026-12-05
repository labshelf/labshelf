// The runtime-neutral project glossary service both apps share: the composed view of the project file and its papers' glossaries, the user's
// actions on it (each one serial update of the project file) and the own entries the editor's hover and symbol table read.
import type { Glossary, GlossaryTerm } from "./entry.js";
import { createEntryId } from "./autoId.js";
import { composeGlossaryView, type GlossaryView, type InheritedSource } from "./inherit/compose.js";
import { addOwnEntry, adoptSuggestion, hideSuggestion, overrideEntry } from "./inherit/mutations.js";
import type { GlossaryStore } from "./paperGlossaryStore.js";

/** What the project Glossary panel asks for: adopt a paper's entry, hide a suggestion group, edit, add or remove an own entry. */
export type ProjectGlossaryAction =
  | { readonly kind: "adopt"; readonly sourceId: string; readonly termId: string }
  | { readonly kind: "hide"; readonly key: string; readonly label: string }
  | { readonly kind: "edit"; readonly termId: string; readonly patch: { readonly term?: string; readonly symbol?: string; readonly definition?: string } }
  | { readonly kind: "add"; readonly term: string; readonly definition: string; readonly symbol?: string }
  | { readonly kind: "remove"; readonly termId: string };

const newIdFor = (glossary: Glossary): string => createEntryId(new Set(glossary.terms.map((entry) => entry.id)));

/**
 * Builds the project glossary service over one project's store, bound to that project (its key is unused).
 * Sources are the project's papers, cited first, each labelled by its title; a paper whose glossary is null is no source.
 */
export function createProjectGlossaryRuntime(deps: { readonly projectStore: GlossaryStore<void>; readonly paperIds: () => Promise<{ readonly cited: readonly string[]; readonly others: readonly string[] }>; readonly paperGlossary: (paperId: string) => Promise<import("./entry.js").Glossary | null>; readonly paperTitle: (paperId: string) => string | undefined }): { view(): Promise<{ readonly view: import("./inherit/compose.js").GlossaryView; readonly readOnlyReason?: string }>; act(action: ProjectGlossaryAction): Promise<void>; ownEntries(): Promise<readonly import("./entry.js").GlossaryTerm[]> } {
  const sources = async (): Promise<InheritedSource[]> => {
    const { cited, others } = await deps.paperIds();
    const ids = [...new Set([...cited, ...others])];
    const glossaries = await Promise.all(ids.map((id) => deps.paperGlossary(id)));
    return ids.flatMap((id, index) => {
      const glossary = glossaries[index];
      return glossary ? [{ kind: "paper" as const, id, label: deps.paperTitle(id) ?? id, entries: glossary.terms }] : [];
    });
  };

  const view = async (): Promise<{ readonly view: GlossaryView; readonly readOnlyReason?: string }> => {
    const [read, inherited] = await Promise.all([deps.projectStore.read(), sources()]);
    const composed = composeGlossaryView(read.glossary, inherited);
    return read.readOnlyReason === undefined ? { view: composed } : { view: composed, readOnlyReason: read.readOnlyReason };
  };

  const act = async (action: ProjectGlossaryAction): Promise<void> => {
    switch (action.kind) {
      case "adopt": {
        const entry = (await deps.paperGlossary(action.sourceId))?.terms.find((candidate) => candidate.id === action.termId);
        if (entry === undefined) { return; }
        await deps.projectStore.update(undefined, (glossary) => adoptSuggestion(glossary, action.sourceId, entry, newIdFor(glossary)));
        return;
      }
      case "hide":
        await deps.projectStore.update(undefined, (glossary) => hideSuggestion(glossary, action.key, action.label, newIdFor(glossary)));
        return;
      case "edit":
        await deps.projectStore.update(undefined, (glossary) => overrideEntry(glossary, action.termId, action.patch));
        return;
      case "add": {
        const input = { term: action.term, definition: action.definition, ...(action.symbol === undefined ? {} : { symbol: action.symbol }) };
        await deps.projectStore.update(undefined, (glossary) => addOwnEntry(glossary, input, newIdFor(glossary)));
        return;
      }
      case "remove":
        await deps.projectStore.update(undefined, (glossary) => ({ ...glossary, terms: glossary.terms.filter((entry) => entry.id !== action.termId) }));
        return;
    }
  };

  const ownEntries = async (): Promise<readonly GlossaryTerm[]> => (await view()).view.own.map((own) => own.entry);

  return { view, act, ownEntries };
}
