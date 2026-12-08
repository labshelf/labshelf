/** Converts Word equations (Office Math Markup, OMML) into LaTeX math source; unknown elements give the LaTeX of their children. */

import { OPERATOR_NAMES } from "../../equations/match.js";
import { accentCommand, delimiter, joinTex, mathText, naryOperator } from "./mathSymbols.js";
import { elementChildren, parseMarkup, textContent, type MarkupElement, type MarkupNode } from "./markup.js";

interface Context { eqArr: boolean; fName: boolean }

const PLAIN: Context = { eqArr: false, fName: false };
const MATRIX_ENVIRONMENTS: Readonly<Record<string, string>> = { "()": "pmatrix", "[]": "bmatrix", "{}": "Bmatrix", "||": "vmatrix", "‖‖": "Vmatrix" };
const SCRIPTS: Readonly<Record<string, string>> = { "double-struck": "\\mathbb", fraktur: "\\mathfrak", script: "\\mathcal" };
const OPERATOR_BASE = /^\\(?:lim|liminf|limsup|max|min|sup|inf|det|Pr|gcd|arg|sum|prod|coprod|bigcup|bigcap|bigvee|bigwedge|bigoplus|bigotimes|underbrace|overbrace)(?![A-Za-z])/;

const localName = (element: MarkupElement): string => element.name.slice(element.name.indexOf(":") + 1);
const isProperties = (element: MarkupElement): boolean => localName(element).endsWith("pr");

function child(element: MarkupElement | undefined, name: string): MarkupElement | undefined {
  return element === undefined ? undefined : elementChildren(element).find((candidate) => localName(candidate) === name);
}

function childrenNamed(element: MarkupElement, name: string): MarkupElement[] {
  return elementChildren(element).filter((candidate) => localName(candidate) === name);
}

// The `val` of a property element (`<m:chr m:val="∑"/>` in `<m:naryPr>`): undefined when the property is absent.
function property(element: MarkupElement, properties: string, name: string): string | undefined {
  const holder = child(child(element, properties), name);
  if (holder === undefined) { return undefined; }
  for (const [key, value] of holder.attrs) { if (key === "val" || key.endsWith(":val")) { return value; } }
  return "";
}

const isOn = (value: string | undefined): boolean => value !== undefined && !["0", "off", "false"].includes(value);

// The index just past the group, command (with its arguments) or `\left…\right` pair that starts at `at`.
function atomEnd(tex: string, at: number): number {
  const char = tex[at];
  if (char === "{") { return groupEnd(tex, at, "{", "}"); }
  if (char !== "\\") { return at + (tex.codePointAt(at)! > 0xffff ? 2 : 1); }
  const name = /^[A-Za-z]+/.exec(tex.slice(at + 1))?.[0] ?? "";
  let end = at + 1 + Math.max(name.length, 1);
  if (name === "left") { return leftEnd(tex, at); }
  while (tex[end] === "{" || tex[end] === "[") { end = tex[end] === "{" ? groupEnd(tex, end, "{", "}") : groupEnd(tex, end, "[", "]"); }
  return end;
}

function groupEnd(tex: string, at: number, open: string, close: string): number {
  let depth = 0;
  for (let index = at; index < tex.length; index++) {
    if (tex[index] === "\\") { index++; continue; }
    if (tex[index] === open) { depth++; } else if (tex[index] === close && --depth === 0) { return index + 1; }
  }
  return tex.length;
}

function leftEnd(tex: string, at: number): number {
  let depth = 0;
  const pattern = /\\(left|right)(?![A-Za-z])/g;
  pattern.lastIndex = at;
  for (let match = pattern.exec(tex); match !== null; match = pattern.exec(tex)) {
    depth += match[1] === "left" ? 1 : -1;
    if (depth === 0) {
      const delimiterAt = match.index + match[0].length;
      return tex[delimiterAt] === "\\" ? delimiterAt + 1 + Math.max(/^[A-Za-z]+/.exec(tex.slice(delimiterAt + 1))?.[0].length ?? 1, 1) : delimiterAt + 1;
    }
  }
  return tex.length;
}

/** A base for a script: a single atom as written, anything longer in braces. */
function base(tex: string): string {
  if (tex === "") { return "{}"; }
  return atomEnd(tex, 0) >= tex.length ? tex : `{${tex}}`;
}

const scripts = (sub: string, sup: string): string => `${sub === "" ? "" : `_{${sub}}`}${sup === "" ? "" : `^{${sup}}`}`;

function convertChildren(nodes: readonly MarkupNode[], context: Context): string {
  return joinTex(nodes.map((node) => convert(node, context)));
}

const part = (element: MarkupElement, name: string, context: Context): string => {
  const found = child(element, name);
  return found === undefined ? "" : convertChildren(found.children, context);
};

function run(element: MarkupElement, context: Context): string {
  const text = textContent(element.children.filter((node) => node.type === "text" || !isProperties(node)));
  const style = property(element, "rpr", "sty");
  if (isOn(property(element, "rpr", "nor"))) { return `\\text{${text.replace(/[{}\\]/g, "")}}`; }
  const word = text.trim();
  if ((style === "p" || context.fName) && OPERATOR_NAMES.has(word)) { return `\\${word}`; }
  if (context.fName && /^[A-Za-z]{2,}$/.test(word)) { return `\\operatorname{${word}}`; }
  if (style === "p" && /^[A-Za-z]{2,}$/.test(word)) { return `\\mathrm{${word}}`; }
  const tex = mathText(text, context.eqArr);
  const script = SCRIPTS[property(element, "rpr", "scr") ?? ""];
  if (script !== undefined && tex !== "") { return `${script}{${tex}}`; }
  if ((style === "b" || style === "bi") && tex !== "") { return `${style === "b" ? "\\mathbf" : "\\boldsymbol"}{${tex}}`; }
  return tex;
}

function fraction(element: MarkupElement, context: Context): string {
  const numerator = part(element, "num", context);
  const denominator = part(element, "den", context);
  return property(element, "fpr", "type") === "noBar" ? `\\genfrac{}{}{0pt}{}{${numerator}}{${denominator}}` : `\\frac{${numerator}}{${denominator}}`;
}

function nary(element: MarkupElement, context: Context): string {
  const operator = naryOperator(property(element, "narypr", "chr") || "∫");
  const sub = isOn(property(element, "narypr", "subhide")) ? "" : part(element, "sub", context);
  const sup = isOn(property(element, "narypr", "suphide")) ? "" : part(element, "sup", context);
  return joinTex([operator + scripts(sub, sup), part(element, "e", context)]);
}

function matrix(element: MarkupElement, context: Context, environment = "matrix"): string {
  const rows = childrenNamed(element, "mr").map((row) => childrenNamed(row, "e").map((cell) => convertChildren(cell.children, context)).join(" & "));
  return `\\begin{${environment}}${rows.join(" \\\\ ")}\\end{${environment}}`;
}

function delimited(element: MarkupElement, context: Context): string {
  const open = property(element, "dpr", "begchr") ?? "(";
  const close = property(element, "dpr", "endchr") ?? ")";
  const separator = property(element, "dpr", "sepchr") ?? "|";
  const items = childrenNamed(element, "e");
  const only = items.length === 1 ? elementChildren(items[0]!).filter((node) => !isProperties(node)) : [];
  const environment = MATRIX_ENVIRONMENTS[open + close];
  if (environment !== undefined && only.length === 1 && localName(only[0]!) === "m") { return matrix(only[0]!, context, environment); }
  const between = separator === "|" || separator === "‖" ? `\\middle${delimiter(separator)}` : mathText(separator);
  const inner = items.map((item) => convertChildren(item.children, context)).join(between);
  return joinTex([`\\left${delimiter(open)}`, inner, `\\right${delimiter(close)}`]);
}

function limit(element: MarkupElement, context: Context, lower: boolean): string {
  const body = part(element, "e", context);
  const bound = part(element, "lim", context);
  if (OPERATOR_BASE.test(body)) { return `${body}${lower ? "_" : "^"}{${bound}}`; }
  return `${lower ? "\\underset" : "\\overset"}{${bound}}{${body}}`;
}

function groupCharacter(element: MarkupElement, context: Context): string {
  const character = property(element, "groupchrpr", "chr") ?? "⏟";
  const top = character === "⏞" || (property(element, "groupchrpr", "pos") === "top" && character !== "⏟");
  return `${top ? "\\overbrace" : "\\underbrace"}{${part(element, "e", context)}}`;
}

function convertElement(element: MarkupElement, context: Context): string {
  if (isProperties(element)) { return ""; }
  switch (localName(element)) {
    case "r": return run(element, context);
    case "f": return fraction(element, context);
    case "ssup": return `${base(part(element, "e", context))}^{${part(element, "sup", context)}}`;
    case "ssub": return `${base(part(element, "e", context))}_{${part(element, "sub", context)}}`;
    case "ssubsup": return `${base(part(element, "e", context))}${scripts(part(element, "sub", context), part(element, "sup", context))}`;
    case "spre": return joinTex([`{}${scripts(part(element, "sub", context), part(element, "sup", context))}`, base(part(element, "e", context))]);
    case "rad": {
      const degree = isOn(property(element, "radpr", "deghide")) ? "" : part(element, "deg", context);
      return `\\sqrt${degree === "" ? "" : `[${degree}]`}{${part(element, "e", context)}}`;
    }
    case "nary": return nary(element, context);
    case "d": return delimited(element, context);
    case "func": return joinTex([part(element, "fname", { ...context, fName: true }), part(element, "e", context)]);
    case "limlow": return limit(element, context, true);
    case "limupp": return limit(element, context, false);
    case "acc": return `${accentCommand(property(element, "accpr", "chr") ?? "̂")}{${part(element, "e", context)}}`;
    case "bar": return `${property(element, "barpr", "pos") === "top" ? "\\overline" : "\\underline"}{${part(element, "e", context)}}`;
    case "groupchr": return groupCharacter(element, context);
    case "m": return matrix(element, context);
    case "eqarr": {
      const rows = childrenNamed(element, "e").map((row) => convertChildren(row.children, { ...context, eqArr: true }));
      return `\\begin{aligned}${rows.join(" \\\\ ")}\\end{aligned}`;
    }
    case "borderbox": return `\\boxed{${part(element, "e", context)}}`;
    default: return convertChildren(element.children, context);
  }
}

function convert(node: MarkupNode, context: Context): string {
  return node.type === "text" ? mathText(node.text, context.eqArr) : convertElement(node, context);
}

function collectMaths(nodes: readonly MarkupNode[], found: MarkupElement[]): void {
  for (const node of nodes) {
    if (node.type !== "el") { continue; }
    if (localName(node) === "omath") { found.push(node); } else { collectMaths(node.children, found); }
  }
}

/** @returns the LaTeX of each `m:oMath` in `omml` (several for an `m:oMathPara` holding several equations); the whole input when it has none. */
export function ommlToLatexList(omml: string): string[] {
  try {
    const nodes = parseMarkup(omml);
    const maths: MarkupElement[] = [];
    collectMaths(nodes, maths);
    const equations = maths.length === 0 ? [convertChildren(nodes, PLAIN)] : maths.map((math) => convertChildren(math.children, PLAIN));
    return equations.filter((tex) => tex !== "");
  } catch {
    return [];
  }
}

/** @returns the LaTeX math source (no `$` delimiters) of a Word equation; several equations are joined by `\\`. */
export function ommlToLatex(omml: string): string {
  return ommlToLatexList(omml).join(" \\\\ ");
}
