/** Exports the paper-source domain: the facts read from a paper's LaTeX source (arXiv e-print) for the reader, their parser and their loader. */
export type { PaperSourceFacts, SourceAnchor, SourceAnchorKind, SourceBibEntry, SourceLabel, SourceSection } from "./types.js";
export { parsePaperSource, MAX_SOURCE_FILE_CHARS, MAX_SOURCE_TOTAL_CHARS } from "./parse.js";
export { latexToPlain, plainWords } from "./plainText.js";
export {
  arxivSourceIdOf, createPaperSourceFacts, SOURCE_FACTS_RETRY_MS, SOURCE_FACTS_SUFFIX, SOURCE_FACTS_VERSION,
  type PaperSourceFactsDeps, type PaperSourceFactsPort,
} from "./load.js";
