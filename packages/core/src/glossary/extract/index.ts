// Extracts glossary candidates from a paper by local heuristics (abbreviations, definition patterns, notation sections) and from the facts of its LaTeX source, and generates the paper glossary's automatic entries.
export type { GlossaryCandidate } from "./candidate.js";
export { extractFromPages } from "./pdfHeuristics.js";
export { sourceCandidates } from "./sourceHeuristics.js";
export { createGlossaryGenerator, GLOSSARY_HEURISTICS_VERSION, mergeGenerated } from "./generate.js";
