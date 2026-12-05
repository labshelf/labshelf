// Summarizes what a term means across the indexed papers: the best found sentence, or a short AI text citing only the found sentences.
import { askAiText } from "../../ai/aiClient.js";
import { resolveGlossaryUse, type GlossaryAiDeps } from "./refine.js";

const SEARCH_LIMIT = 5;
const SUMMARY_MAX_TOKENS = 300;

type FoundSentence = { readonly paperId: string; readonly page?: number; readonly text: string };

function summaryPrompt(term: string, sentences: readonly FoundSentence[]): string {
  return [
    `Say what "${term}" means in at most 40 words, using only the numbered sentences below, taken from the user's papers.`,
    "Cite the sentences you use as [1], [2] and so on; cite nothing else and add nothing the sentences do not say. Reply with the text only.",
    "",
    ...sentences.map((sentence, index) => `[${index + 1}] ${sentence.text}`),
  ].join("\n");
}

/**
 * Searches the index for a term and offers a definition for it.
 * @returns the best sentence by "extract" without `useAi` or a usable glossary connection, or when the AI request fails; the AI text by "ai" otherwise. `sentences` are the found ones either way.
 */
export async function summarizeTerm(
  deps: GlossaryAiDeps & { search(text: string, limit: number): Promise<readonly FoundSentence[]> },
  term: string,
  options?: { readonly useAi?: boolean; readonly connectionId?: string; readonly signal?: AbortSignal },
): Promise<{ readonly definition: string; readonly sentences: readonly FoundSentence[]; readonly by: "extract" | "ai" }> {
  const sentences = await deps.search(term, SEARCH_LIMIT);
  const extract = { definition: sentences[0]?.text ?? "", sentences, by: "extract" as const };
  if (options?.useAi !== true || sentences.length === 0) { return extract; }
  try {
    const use = await resolveGlossaryUse(deps, options.connectionId);
    if (typeof use === "string") { return extract; }
    const reply = (await askAiText(use.connection, use.key, use.model, { prompt: summaryPrompt(term, sentences), maxTokens: SUMMARY_MAX_TOKENS }, deps.fetch, options.signal)).trim();
    return reply === "" ? extract : { definition: reply, sentences, by: "ai" };
  } catch {
    return extract;
  }
}
