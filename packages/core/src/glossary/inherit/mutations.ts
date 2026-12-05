// The four user actions on a project or Space glossary: adopt a suggestion, hide one, override an entry, add an own entry. Pure; every other entry, invalidTerms, generated and extra stay as they are.
import type { Glossary, GlossaryKind, GlossaryOverridable, GlossaryTerm } from "../entry.js";
import { GLOSSARY_OVERRIDABLE, conceptKey } from "../entry.js";

const appended = (glossary: Glossary, entry: GlossaryTerm): Glossary => ({ ...glossary, terms: [...glossary.terms, entry] });

/** Appends a snapshot of the source entry, so collaborators without the source still see it; no-op when that entry is already adopted. */
export function adoptSuggestion(glossary: Glossary, sourceId: string, entry: GlossaryTerm, newId: string): Glossary {
  if (glossary.terms.some((own) => own.source?.paperId === sourceId && own.source.termId === entry.id)) { return glossary; }
  const page = entry.anchor?.page;
  return appended(glossary, {
    id: newId, term: entry.term,
    ...(entry.symbol === undefined ? {} : { symbol: entry.symbol }),
    definition: entry.definition,
    ...(entry.kind === undefined ? {} : { kind: entry.kind }),
    origin: "user",
    source: { paperId: sourceId, termId: entry.id, ...(page === undefined ? {} : { page }), extra: {} },
    extra: {},
  });
}

/** Appends a hidden stub whose concept key is key, so the suggestion group stops showing; no-op when the key is already hidden. */
export function hideSuggestion(glossary: Glossary, key: string, label: string, newId: string): Glossary {
  if (glossary.terms.some((own) => own.hidden === true && conceptKey(own) === key)) { return glossary; }
  const symbol = key.startsWith("sym:") && conceptKey({ term: label }) !== key ? key.slice("sym:".length) : undefined;
  return appended(glossary, {
    id: newId, term: label, ...(symbol === undefined ? {} : { symbol }), definition: "", hidden: true, origin: "user", extra: {},
  });
}

/** Sets the patched fields; on an adopted entry each patched field is also recorded in overridden so it stops following the source. */
export function overrideEntry(glossary: Glossary, termId: string, patch: { readonly term?: string; readonly symbol?: string; readonly definition?: string }): Glossary {
  if (!glossary.terms.some((entry) => entry.id === termId)) { return glossary; }
  const patched = GLOSSARY_OVERRIDABLE.filter((field) => patch[field] !== undefined);
  return {
    ...glossary,
    terms: glossary.terms.map((entry) => {
      if (entry.id !== termId) { return entry; }
      const next: GlossaryTerm = { ...entry, ...Object.fromEntries(patched.map((field) => [field, patch[field]])) };
      if (entry.source?.termId === undefined || patched.length === 0) { return next; }
      const fields = new Set<GlossaryOverridable>([...(entry.overridden ?? []), ...patched]);
      return { ...next, overridden: GLOSSARY_OVERRIDABLE.filter((field) => fields.has(field)) };
    }),
  };
}

/** Appends an entry the user wrote. */
export function addOwnEntry(glossary: Glossary, input: { readonly term: string; readonly definition: string; readonly symbol?: string; readonly kind?: GlossaryKind }, newId: string): Glossary {
  return appended(glossary, {
    id: newId, term: input.term, definition: input.definition,
    ...(input.symbol === undefined ? {} : { symbol: input.symbol }),
    ...(input.kind === undefined ? {} : { kind: input.kind }),
    origin: "user", extra: {},
  });
}
