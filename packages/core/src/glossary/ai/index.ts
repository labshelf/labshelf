// Writes and refines glossary entries with an AI model: refining a paper glossary from its sentences, and summarizing a term across the indexed papers.
export { buildRefinePrompt, numberSentences, parseRefineReply, refineGlossary, resolveGlossaryUse, type GlossaryAiDeps } from "./refine.js";
export { summarizeTerm } from "./termSummary.js";
export { decideGlossaryOffer, type GlossaryOffer } from "./offer.js";
