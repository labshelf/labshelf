// Inherits paper glossary entries into project and Space glossaries: the composed view and the user's adopt, hide, override and add actions.
export { composeGlossaryView } from "./compose.js";
export type { GlossaryView, InheritedSource, ResolvedEntry, SuggestionGroup } from "./compose.js";
export { addOwnEntry, adoptSuggestion, hideSuggestion, overrideEntry } from "./mutations.js";
