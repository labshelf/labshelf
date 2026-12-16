/** How alike two pieces of source text are, by the words and signs they share. */
import { QUOTE_MAX_LENGTH, takeStart } from "./textAnchor.js";

/** Scores texts against the quote from 0 to 1 (Dice), each text cut where a quote is. */
export function createSimilarity(quote: string): (text: string) => number {
  const wanted = countTokens(quote);
  return (text) => {
    const other = countTokens(takeStart(text, QUOTE_MAX_LENGTH));
    let shared = 0;
    for (const [token, count] of other.counts) { shared += Math.min(count, wanted.counts.get(token) ?? 0); }
    return (2 * shared) / Math.max(1, wanted.total + other.total);
  };
}

function countTokens(text: string): { counts: Map<string, number>; total: number } {
  const tokens = text.match(/[\p{L}\p{M}\p{N}_]+|[^\s\p{L}\p{M}\p{N}_]/gu) ?? [];
  const counts = new Map<string, number>();
  for (const token of tokens) { counts.set(token, (counts.get(token) ?? 0) + 1); }
  return { counts, total: tokens.length };
}
