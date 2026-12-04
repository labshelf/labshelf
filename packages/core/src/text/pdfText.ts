// Turns text taken from a PDF's text layer (a selection, a highlight, a quote) into running prose.

// A line-end hyphen before "and"/"or" is a suspended compound ("pre- and post-"), not a broken word.
const LINE_HYPHEN = /(\p{L})-[ \t]*\r?\n\s*(?!(?:and|or)\b)(\p{L})/gu;

/**
 * Text-layer text carries the PDF's hard line breaks and layout hyphenation. A hyphen at a line end joins the two halves:
 * without the hyphen before a lower-case letter ("be-\ntween" → "between"), kept before a capital ("non-\nEuropean"
 * → "non-European"). Then every run of whitespace becomes one space.
 * @returns the text as one line of prose; idempotent.
 */
export function normalizePdfText(text: string): string {
  return text
    .replace(LINE_HYPHEN, (_, before: string, after: string) => (/\p{Ll}/u.test(after) ? `${before}${after}` : `${before}-${after}`))
    .replace(/\s+/g, " ")
    .trim();
}
