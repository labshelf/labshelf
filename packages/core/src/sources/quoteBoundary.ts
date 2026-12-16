/**
 * Says whether a place in a text lies inside something that means another thing when cut: a word, a number with its sign, unit,
 * exponent or uncertainty, a compound, a qualified name. A quote may not start or end there. When in doubt a place counts as cut,
 * because a longer quote is always possible.
 */
// CONTRACT: documents/contracts/sources-mcp.md#sources_cite

// How far around the place the rules look.
const REACH = 12;
// An opening quotation mark further back than this is not looked for.
const QUOTATION_REACH = 1000;

const WORD = "[\\p{L}\\p{M}\\p{N}_]";
const HYPHEN = "[-\\u2010\\u2011\\u00ad]";
// Every hyphen, minus and dash but the em dash, which separates clauses.
const DASH = "[-\\u2010\\u2011\\u2012\\u2013\\u2212\\u00ad]";
const NUMBER_DASH = "[-\\u2010-\\u2015\\u2212\\u00ad]";
const SIGN = "[-+\\u2010-\\u2013\\u2212\\u00b1\\u2213]";
const OPERATOR = "[\\u00b1\\u2213\\u00d7\\u00b7\\u22c5\\u2219*/^:]";
const COMPARATOR = "[<>\\u2264\\u2265\\u2248\\u2260~\\u223c\\u2272\\u2273\\u226a\\u226b]";

/** What stands before the place, and what stands after it. */
type Rule = readonly [before: string, after: string];

const RULES: readonly Rule[] = [
  // Inside a word or number ("1e", "5mg", "x²"), or before an accent or variation mark.
  [WORD, WORD],
  ["[^]", "[\\p{M}\\u200d]"],
  // A compound or a word broken at a line end: "non-significant", "10-5", "Navier–Stokes", "inter-\naction", "pre- and postwar".
  [WORD, `${DASH}["'“‘([{]?${WORD}`],
  [`${WORD}${DASH}["'“‘([{]?`, WORD],
  [WORD, `${HYPHEN}(?:\\s|$)`],
  [`${WORD}${HYPHEN}`, "\\s+\\p{L}"],
  [`\\p{L}${HYPHEN}\\s+`, "\\p{L}"],
  [WORD, "[\\u2212\\u207a\\u207b]"],
  // A sign and what it belongs to: "−5", "- 5", "±2", "−x", "¬p", "!flag".
  [`${SIGN}\\s?`, "[.,]?\\p{N}"],
  ["[\\u2212\\u207a\\u207b\\u00b1\\u2213\\u00ac]\\s?", WORD],
  [`(?:^|[^\\p{L}\\p{M}\\p{N}_])${SIGN}|[!~]`, WORD],
  // A number's other parts: "0.5", "1,000", "1 000", ".5", "0 .05", "10:30", "1–5", "1/2", "5 ± 2", "5 × 10", "5 x 10".
  ["\\p{N}", "\\s?[.,]\\s?\\p{N}(?<![,]\\s\\p{N})"],
  ["\\p{N}\\s?[.,]", "\\p{N}"],
  ["\\p{N}\\.", "\\s\\p{N}"],
  ["(?:^|[^\\p{L}\\p{M}\\p{N}_])\\.", "\\p{N}"],
  ["\\p{N}", "[ \\u00a0\\u2009\\u202f]\\p{N}{3}(?!\\p{N})"],
  ["\\p{N}[ \\u00a0\\u2009\\u202f]", "\\p{N}{3}(?!\\p{N})"],
  ["\\p{N}", `\\s?(?:${OPERATOR}|x|${NUMBER_DASH}{1,2})\\s?\\p{N}`],
  [`\\p{N}\\s?(?:${OPERATOR}|x|${NUMBER_DASH}{1,2})\\s?`, "\\p{N}"],
  [`\\p{N}\\s?(?:${OPERATOR}|x)`, "\\s?\\p{N}"],
  // A unit, currency, factorial or bound: "5%", "5 °C", "$5", "5!", "< 5".
  ["\\p{N}", "\\s?[%\\u2030\\u00b0\\u2032\\u2033\\u20ac\\u00a3\\u00a5]"],
  ["\\p{N}", "!"],
  ["\\u00b0", "\\p{L}"],
  ["\\p{Sc}|[\\u20ac\\u00a3\\u00a5]\\s", "\\p{N}"],
  [`${COMPARATOR}=?\\s?`, "[-+\\u2212.]?\\p{N}"],
  // Joined terms: "mg/kg", "and/or", "a+b", "Na+", "C++", "C#", "x^2", "a*b", "ana@site".
  [WORD, `/${WORD}`],
  [`${WORD}/`, WORD],
  [WORD, "[+^]"],
  [`${WORD}\\+`, `\\+|${WORD}`],
  ["\\^[{(]?", "[^\\s]"],
  [WORD, `#|[@*]${WORD}`],
  [`${WORD}[#@*]`, WORD],
  // A qualified or decorated name: "foo.bar", "std::vector", "x->y", "f'", "get?(", "can't".
  [WORD, `(?:\\.|::|->)${WORD}`],
  [`${WORD}(?:::|->)|\\p{L}\\.`, "\\p{L}"],
  [WORD, `['\\u2019]${WORD}|[\\u2032-\\u2034]|[!?][\\p{L}(.]`],
  [`${WORD}['\\u2019]`, WORD],
  // A negation written as its own word or sign.
  ["(?:^|[^\\p{L}\\p{M}\\p{N}_])(?:[nN]ot|NOT|[nN]on|NON)\\s+|\\\\not\\s*", `[^\\s]`],
];

const CUTS = RULES.map(([before, after]) => new RegExp(`(?<=${before})(?=${after})`, "uy"));

// "the authors' claim" and "f' = 0" are cut before the mark; a mark that closes a quotation opened on the same line is not.
function isBeforeApostrophe(text: string, at: number): boolean {
  if (!/['’]/.test(text[at]!) || !new RegExp(WORD, "u").test(text[at - 1]!)) { return false; }
  const near = text.slice(Math.max(0, at - QUOTATION_REACH), at);
  const line = near.slice(near.lastIndexOf("\n") + 1);
  return !/(?:^|[^\p{L}\p{M}\p{N}_])['‘]/u.test(line);
}

/** @returns true when a quote that starts or ends at offset `at` would leave out a part of what stands there */
export function isCutAt(text: string, at: number): boolean {
  if (at <= 0 || at > text.length) { return false; }
  // The end of the text can still cut a word: a hyphen there continues on the next page.
  const from = Math.max(0, at - REACH);
  const near = text.slice(from, at + REACH);
  const here = at - from;
  const isCut = CUTS.some((cut) => { cut.lastIndex = here; return cut.test(near); });
  return isCut || (at < text.length && isBeforeApostrophe(text, at));
}
