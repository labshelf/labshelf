// Typesets the TeX in an abstract (arXiv abstracts carry `$…$`): the pane's HTML holds each math as its source, and
// once the pane is in the DOM MathJax, loaded on first use, replaces each with its SVG.
import { escapeHtml } from "../../../ui/index.js";

export type AbstractPart = { kind: "text"; text: string } | { kind: "math"; tex: string; display: boolean; source: string };

// `$$…$$`, `\[…\]`, `\(…\)` and `$…$`; a lone `$` follows pandoc: no space inside either dollar, no digit after the
// closing one, so "$5 and $10" stays text. `\$` is an escaped dollar.
const MATH = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?!\s)((?:\\.|[^$\\])+?)(?<!\s)\$(?!\d)|\\\$/g;

/** Splits an abstract into text and math, in order; an abstract without math is one text part. */
export function splitAbstractMath(text: string): AbstractPart[] {
  const parts: AbstractPart[] = [];
  let plain = "";
  let last = 0;
  for (const match of text.matchAll(MATH)) {
    plain += text.slice(last, match.index);
    last = match.index + match[0].length;
    if (match[0] === "\\$") { plain += "$"; continue; }
    const display = match[1] !== undefined || match[2] !== undefined;
    const tex = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (!tex) { plain += match[0]; continue; }
    if (plain) parts.push({ kind: "text", text: plain });
    plain = "";
    parts.push({ kind: "math", tex, display, source: match[0] });
  }
  plain += text.slice(last);
  if (plain) parts.push({ kind: "text", text: plain });
  return parts;
}

/** The abstract as HTML: text escaped, each math a `.abstract-math` span showing its source until `typesetAbstractMath` runs. */
export function renderAbstractTextHtml(text: string): string {
  return splitAbstractMath(text).map((part) => part.kind === "text" ? escapeHtml(part.text)
    : `<span class="abstract-math${part.display ? " is-display" : ""}" data-tex="${escapeHtml(part.tex)}">${escapeHtml(part.source)}</span>`).join("");
}

type MathModules = [typeof import("../../../latex/hover/index.js"), typeof import("../../../qmd/dom/drawingEditor/index.js")];
let modules: Promise<MathModules> | null = null;
// The pane is rebuilt on every store change: the markup is kept so the same abstract is not typeset again.
const markupByTex = new Map<string, string | Error>();

/**
 * Replaces every `.abstract-math` span under `root` with its typeset SVG. A math MathJax cannot read keeps its source,
 * with the error as its title.
 * TRAP: MathJax is about 2.5 MB; it is imported here, lazily, and only when an abstract has math.
 */
export async function typesetAbstractMath(root: HTMLElement): Promise<void> {
  const spans = Array.from(root.querySelectorAll<HTMLElement>(".abstract-math:not(.is-typeset)"));
  if (!spans.length) return;
  modules ??= Promise.all([import("../../../latex/hover/index.js"), import("../../../qmd/dom/drawingEditor/index.js")]);
  let math: MathModules;
  try { math = await modules; } catch { modules = null; return; }
  const [{ renderMathSvg }, { parseMathSvg }] = math;
  for (const span of spans) {
    const tex = span.dataset["tex"] ?? "";
    const key = `${span.classList.contains("is-display") ? "D" : "I"}${tex}`;
    let markup = markupByTex.get(key);
    if (markup === undefined) {
      try { markup = renderMathSvg(tex, span.classList.contains("is-display")); } catch (error) { markup = error instanceof Error ? error : new Error(String(error)); }
      markupByTex.set(key, markup);
    }
    span.classList.add("is-typeset");
    if (markup instanceof Error) { span.classList.add("is-error"); span.title = markup.message; continue; }
    span.title = tex;
    span.replaceChildren(parseMathSvg(markup));
  }
}
