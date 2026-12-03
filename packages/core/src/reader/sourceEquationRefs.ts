// Finds bare equation references ("(3.2)", "(3.1)–(3.3)") in a PDF line, only where the paper's LaTeX source confirms an \eqref stands.
// A bare parenthesised number is ambiguous in plain text (enumerations, coordinates), so it counts only when the words around it
// match the words around an \eqref (or a \ref to an equation label) of the source.
import { normalizeText } from "../library/index.js";
import type { PaperSourceFacts } from "../paperSource/types.js";
import { FLOAT_LABEL, type InTextReference } from "./inTextReferences.js";

/** The folded words around one equation reference of the source. */
export interface EquationContext {
  before: string[];
  after: string[];
}

/** The text of the lines around the hovered one, for references at a line's start or end. */
export interface NeighbourLines {
  previous?: string;
  next?: string;
}

const BARE_LABEL = new RegExp(`\\((${FLOAT_LABEL})\\)`, "g");
const MATH_ENVS = /^(?:equation|align|alignat|flalign|gather|multline|eqnarray|subequations|split|dmath)\*?$/;
const WORD = /[\p{L}\p{N}]+/gu;
// Words that must agree: three before, or two before and two after.
const STRONG_BEFORE = 3;
const PAIRED = 2;

/**
 * @returns the words of `text` folded for comparison: accents and case dropped, punctuation and bare equation labels removed.
 * The source drops math and reference numbers, so one-letter words (mostly variables: "the class ξ from") and numbers
 * ("Proposition 6.1") are dropped on both sides.
 */
function foldContextWords(text: string): string[] {
  return (normalizeText(text.replace(BARE_LABEL, " ")).match(WORD) ?? []).filter((word) => word.length > 1 && !/^\d+$/.test(word));
}

/** @returns the contexts of the source's \eqref commands and of its \ref commands that point at an equation label. */
export function deriveEquationContexts(facts: Pick<PaperSourceFacts, "anchors" | "labels">): EquationContext[] {
  const equationLabels = new Set(facts.labels.filter((label) => MATH_ENVS.test(label.env)).map((label) => label.key));
  return facts.anchors
    .filter((anchor) => anchor.kind === "eqref" || (anchor.kind === "ref" && anchor.keys.some((key) => equationLabels.has(key))))
    .map((anchor) => ({ before: foldContextWords(anchor.before), after: foldContextWords(anchor.after) }));
}

/** @returns true when `text` holds a bare parenthesised label, so neighbour lines are worth reading. */
export function hasBareEquationLabel(text: string): boolean {
  BARE_LABEL.lastIndex = 0;
  return BARE_LABEL.test(text);
}

function countSuffix(source: readonly string[], pdf: readonly string[]): number {
  let n = 0;
  while (n < source.length && n < pdf.length && source[source.length - 1 - n] === pdf[pdf.length - 1 - n]) { n++; }
  return n;
}

function countPrefix(source: readonly string[], pdf: readonly string[]): number {
  let n = 0;
  while (n < source.length && n < pdf.length && source[n] === pdf[n]) { n++; }
  return n;
}

/** @returns true when some source context agrees with the PDF words around a bare label. */
function isConfirmedBySource(before: readonly string[], after: readonly string[], contexts: readonly EquationContext[]): boolean {
  return contexts.some((context) => {
    const back = countSuffix(context.before, before);
    const forward = countPrefix(context.after, after);
    if (back >= STRONG_BEFORE) { return true; }
    if (back >= PAIRED && forward >= PAIRED) { return true; }
    // A reference that opens its paragraph has few words before it: all of them, and more words after, must agree.
    return back >= 1 && back === context.before.length && forward >= STRONG_BEFORE;
  });
}

/**
 * @param taken ranges of references already found in the line ("Eq. (3.2)"), which are not reported again
 * @returns the bare equation references of `text` that the source confirms, as equation float references
 */
export function findConfirmedEquationRefs(
  text: string,
  contexts: readonly EquationContext[],
  around: NeighbourLines = {},
  taken: ReadonlyArray<readonly [number, number]> = [],
): InTextReference[] {
  if (contexts.length === 0) { return []; }
  const refs: InTextReference[] = [];
  for (const m of text.matchAll(BARE_LABEL)) {
    const start = m.index;
    const end = start + m[0].length;
    if (taken.some(([a, b]) => start < b && end > a)) { continue; }
    const before = foldContextWords(`${around.previous ?? ""} ${text.slice(0, start)}`);
    const after = foldContextWords(`${text.slice(end)} ${around.next ?? ""}`);
    if (isConfirmedBySource(before, after, contexts)) {
      refs.push({ kind: "float", start, end, floatKind: "equation", label: m[1]!.toLowerCase() });
    }
  }
  return refs;
}
