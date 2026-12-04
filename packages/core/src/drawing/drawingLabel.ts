// What a drawing label means and how it is written: TeX math by default, text with inline $...$ math when it holds a dollar,
// and text when it reads as words. TikZ gets text-mode LaTeX (text escaped, math in $...$); MathJax gets the same as \text{...}.
import { escapeLatexText } from "../latex/escape.js";

/** One run of a label: text printed as typed, or TeX math. */
export interface LabelPart { math: boolean; text: string }

/** TeX markup that makes a dollar-free label math: a command, a script or a group. */
const TEX_MARKUP = /[\\^_{}]/;

/** Words: two letters in a row next to a space, or a letter outside ASCII (é, ü), which math mode cannot set. */
const READS_AS_WORDS = /\p{L}{2,}\s|\s\p{L}{2,}|[^\x00-\x7F]/u;

/**
 * The runs of a label. A label with a `$` is text whose `$...$` pairs are math (`\$` is a dollar sign; an unpaired `$`
 * is text); a dollar-free label is text when it reads as words without TeX markup (`Pendulum bob`, `é`), else math
 * (`A`, `\theta`, `B^2`, `-2`), as point names and tick values are.
 */
export function labelParts(label: string): LabelPart[] {
  if (!/(^|[^\\])\$/.test(label)) {
    return [{ math: TEX_MARKUP.test(label) || !READS_AS_WORDS.test(label), text: label }];
  }
  const parts: LabelPart[] = [];
  let text = "";
  let i = 0;
  while (i < label.length) {
    const char = label[i]!;
    if (char === "\\" && label[i + 1] === "$") { text += "$"; i += 2; continue; }
    const close = char === "$" ? closingDollar(label, i + 1) : -1;
    if (close < 0) { text += char; i += 1; continue; }
    if (text !== "") { parts.push({ math: false, text }); text = ""; }
    parts.push({ math: true, text: label.slice(i + 1, close) });
    i = close + 1;
  }
  if (text !== "") { parts.push({ math: false, text }); }
  return parts;
}

/** The index of the `$` closing math that opened before `from`, skipping `\$`; -1 when there is none. */
function closingDollar(label: string, from: number): number {
  for (let i = from; i < label.length; i += 1) {
    if (label[i] === "\\") { i += 1; continue; }
    if (label[i] === "$") { return i; }
  }
  return -1;
}

/** The label as text-mode LaTeX for a TikZ node: text escaped so it prints as typed, math in `$...$`. */
export function labelLatex(label: string): string {
  return labelParts(label).map((p) => (p.math ? `$${p.text}$` : escapeLatexText(p.text))).join("");
}

/** MathJax's text mode (textmacros) takes these escapes; the rest only exist in math, so they go there as their code point. */
const MATHJAX_TEXT_ESCAPES: Record<string, string> = {
  "{": "\\{", "}": "\\}", "$": "\\$", "&": "\\&", "#": "\\#", "_": "\\_", "%": "\\%",
  "\\": "$\\unicode{x5C}$", "~": "$\\unicode{x7E}$", "^": "$\\unicode{x5E}$",
};

/** The label as the TeX math MathJax typesets for the canvas and the SVG: a math label as is, any other as `\text{...}`. */
export function labelMathJax(label: string): string {
  const parts = labelParts(label);
  if (parts.length === 1 && parts[0]!.math) { return parts[0]!.text; }
  const body = parts.map((p) => (p.math ? `$${p.text}$` : p.text.replace(/[{}$&#_%\\~^]/g, (c) => MATHJAX_TEXT_ESCAPES[c]!).replace(/\s+/g, " "))).join("");
  return `\\text{${body}}`;
}
