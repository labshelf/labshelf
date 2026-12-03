/** Converts LaTeX prose to the plain text a typeset PDF shows, for headings, bibliography items and the words around anchors. */
import { decodeLatex } from "../migration/bibtex/latex.js";

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

const DISPLAY_MATH_ENVS = "equation|align|alignat|flalign|gather|multline|eqnarray|displaymath|math|split|subequations";
/** Inline and display math, in the order the alternatives are tried at each offset. */
const MATH = new RegExp([
  String.raw`\\begin\{((?:${DISPLAY_MATH_ENVS})\*?)\}[\s\S]*?\\end\{\1\}`,
  String.raw`\$\$[\s\S]*?\$\$`,
  String.raw`\\\[[\s\S]*?\\\]`,
  String.raw`\\\([\s\S]*?\\\)`,
  String.raw`(?<!\\)\$(?:\\.|[^$\\])*\$`,
].join("|"), "g");

/** Commands whose arguments the PDF does not show inline: they are removed with their arguments. */
const DROPPED = String.raw`label|[A-Za-z]*cite[A-Za-z]*|Cite[A-Za-z]*|ref|eqref|pageref|autoref|nameref|cref|Cref|vref|Vref|cpageref|Cpageref|footnote|footnotetext|thanks|includegraphics|index|hspace|vspace|bibliographystyle|bibliography|addbibresource|input|include|newblock`;
const DROPPED_COMMAND = new RegExp(String.raw`\\(?:${DROPPED})\*?(?:\s*\[[^\]]*\])*(?:\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*`, "g");
const HREF = /\\href\s*\{[^{}]*\}/g;
const URL_COMMAND = /\\url\s*\{([^{}]*)\}/g;
const ENV_EDGE = /\\(?:begin|end)\s*\{[^{}]*\}/g;
/** The short `[title]` of a heading or caption, which the page does not show where the command stands. */
/** A heading's title, which stands apart from the text around it. */
const HEADING = /\\(?:part|chapter|(?:sub)*section|(?:sub)?paragraph)\*?\s*\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/g;
const SHORT_TITLE = /(\\(?:part|chapter|(?:sub)*section|(?:sub)?paragraph|caption)\*?)\s*\[[^\]]*\]/g;

/** The `[start, end)` ranges of `text` that hold math. */
export function mathRanges(text: string): Array<[number, number]> {
  return [...text.matchAll(MATH)].map((match) => [match.index, match.index + match[0].length]);
}

/** `text` with every math range blanked to spaces; same length as `text`. */
export function blankMath(text: string): string {
  return text.replace(MATH, (math) => " ".repeat(math.length));
}

/** A plain approximation of math: its letters and digits, with commands and symbols dropped (`$C^\infty$` → "C"). */
function mathApprox(math: string): string {
  const inner = math.replace(/^\\begin\{[^}]*\}|\\end\{[^}]*\}$|^\$\$?|\$\$?$|^\\[[(]|\\[\])]$/g, "");
  return ` ${inner.replace(/\\[A-Za-z]+/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

/** Plain text of LaTeX prose: dropped commands removed, `\href{url}{text}` → text, accents and escapes decoded, braces removed, `~` and `\\` → space, whitespace collapsed. Math is dropped, or approximated with `math: "approx"`. */
export function latexToPlain(text: string, options: { math?: "drop" | "approx" } = {}): string {
  try {
    const noMath = text.replace(MATH, (math) => (options.math === "approx" ? mathApprox(math) : " "));
    const prose = noMath.replace(SHORT_TITLE, "$1").replace(HEADING, " $1 ").replace(DROPPED_COMMAND, " ").replace(HREF, "").replace(URL_COMMAND, " $1 ").replace(ENV_EDGE, " ");
    return decodeLatex(prose);
  } catch {
    return "";
  }
}

/** The words of plain text, punctuation dropped. */
export function plainWords(plain: string): string[] {
  return plain.match(WORD) ?? [];
}
