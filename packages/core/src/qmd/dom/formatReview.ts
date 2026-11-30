// The Format tab's review of one item editor: what makes the note look untidy, each with the fix that tidies it. Read from the top-level blocks of
// the document; a fix changes only the block it names, so every fix of a list applies in one transaction from the last position to the first.
import type { Node as ProseNode } from "prosemirror-model";
import type { Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { toCellLanguage } from "../compute/index.js";
import { qmdSchema } from "../editor/index.js";
import { readCellLabel } from "./outputView.js";

export type IssueRule = "heading-skip" | "equation-label" | "cell-label" | "empty-block" | "plain-math";

/** One untidy spot: `id` stays the same while the document does not change; `fix` is what the tidy version holds. */
export interface FormatIssue {
  readonly id: string;
  readonly rule: IssueRule;
  readonly pos: number;
  /** A short quote of the block, for the row. */
  readonly text: string;
  readonly fix: IssueFix;
}

type IssueFix =
  | { kind: "level"; level: number }
  | { kind: "label"; label: string }
  | { kind: "option"; label: string }
  | { kind: "delete" }
  | { kind: "math"; from: number; to: number; tex: string };

/** The LaTeX commands read as math when typed as text; any other backslash word (a Windows path) is left alone. */
const MATH_COMMANDS = [
  "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta", "theta", "vartheta", "iota", "kappa", "lambda", "mu", "nu", "xi", "pi", "rho",
  "sigma", "tau", "upsilon", "phi", "varphi", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Phi", "Psi", "Omega",
  "frac", "sqrt", "sum", "int", "prod", "lim", "infty", "partial", "nabla", "cdot", "times", "pm", "leq", "geq", "neq", "approx", "sim", "propto",
  "rightarrow", "to", "mathbb", "mathrm", "vec", "hat", "bar", "dot", "sin", "cos", "tan", "log", "ln", "exp",
].join("|");
/** LaTeX typed as text, outside code and links: a known command with its braced arguments (`\alpha`, `\frac{a}{b}`), or a power or index on a single
 * letter (`x^2`, `a_{ij}`), so `file_name` is never one. */
const PLAIN_MATH = new RegExp(`\\\\(?:${MATH_COMMANDS})(?![a-zA-Z])(?:\\{[^{}\\s]*\\})*|(?<![\\w\\\\])[A-Za-z][\\^_](?:\\{[^{}]+\\}|[A-Za-z0-9]+)`, "g");
const CELL_PREFIX: Readonly<Record<string, string>> = { python: "py", r: "r", mathematica: "wl" };
const SHORT = 48;

const quote = (text: string): string => (text.length > SHORT ? `${text.slice(0, SHORT - 1)}…` : text);

/** The lower-case ASCII slug of `text`, at most 24 characters, else "". */
export function slugOf(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "");
}

/** `base`, else `base-2`, `base-3`… the first one not in `taken`, which it joins. */
function unique(base: string, taken: Set<string>): string {
  let label = base;
  for (let n = 2; taken.has(label); n++) label = `${base}-${n}`;
  taken.add(label);
  return label;
}

/** The labels of the document's equations and cells, so a new one never repeats one. */
function takenLabels(doc: ProseNode): Set<string> {
  const taken = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === "math_display" && node.attrs.label) taken.add(node.attrs.label as string);
    if (node.type.name === "code_cell") { const label = readCellLabel(node.attrs.options as string); if (label) taken.add(label); }
    return node.type.name === "div_block" || node.type.name === "doc";
  });
  return taken;
}

/** The plain-math spots of a paragraph or heading at `pos`, each as the inline math it becomes. */
function plainMath(node: ProseNode, pos: number): FormatIssue[] {
  const found: FormatIssue[] = [];
  node.forEach((child, offset) => {
    if (!child.isText || child.marks.some((mark) => mark.type.name === "code" || mark.type.name === "link")) return;
    const text = child.text!;
    for (const span of mathSpans(text)) {
      const from = pos + 1 + offset + span.start;
      const tex = text.slice(span.start, span.end);
      found.push({ id: `plain-math:${from}`, rule: "plain-math", pos, text: tex, fix: { kind: "math", from, to: from + tex.length, tex } });
    }
  });
  return found;
}

/** What may sit between two pieces of math and still be one formula: spaces, operators and brackets (`E_0 e^{-t}`, `x^2 + y^2`). */
const JOINER = /^[\s=+\-*/·×<>≤≥(),]*$/;

/** The plain-math spans of `text`: each match, joined with the next one when only spaces, operators or brackets lie between them. */
function mathSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  for (const match of text.matchAll(PLAIN_MATH)) {
    const start = match.index;
    const end = start + match[0].length;
    const last = spans.at(-1);
    if (last && JOINER.test(text.slice(last.end, start))) last.end = end;
    else spans.push({ start, end });
  }
  return spans;
}

/** The paragraphs and headings inside the box at `pos`, at any depth, with their positions. */
function boxTexts(box: ProseNode, pos: number): { node: ProseNode; pos: number }[] {
  const texts: { node: ProseNode; pos: number }[] = [];
  box.descendants((node, offset) => {
    if (node.type.name === "paragraph" || node.type.name === "heading") { texts.push({ node, pos: pos + 1 + offset }); return false; }
    return true;
  });
  return texts;
}

/** The review of `view`'s document; the empty paragraph that holds the caret is never one, as it is being written. */
export function reviewDoc(view: EditorView): FormatIssue[] {
  const { doc, selection } = view.state;
  const issues: FormatIssue[] = [];
  const taken = takenLabels(doc);
  let level: number | null = null;
  let section = "";
  const counts: Record<string, number> = {};
  const last = doc.childCount - 1;
  doc.forEach((node, pos, index) => {
    const name = node.type.name;
    if (name === "heading") {
      const at = node.attrs.level as number;
      const fixed = level !== null && at > level + 1 ? level + 1 : at;
      if (fixed !== at) issues.push({ id: `heading-skip:${pos}`, rule: "heading-skip", pos, text: quote(node.textContent || "Untitled"), fix: { kind: "level", level: fixed } });
      level = fixed;
      if (node.textContent.trim() === "") issues.push({ id: `empty-block:${pos}`, rule: "empty-block", pos, text: "Empty heading", fix: { kind: "delete" } });
      section = slugOf(node.textContent) || section;
    }
    if (name === "paragraph" && node.content.size === 0 && index !== last) {
      const holdsCaret = selection.from >= pos && selection.to <= pos + node.nodeSize;
      if (!holdsCaret) issues.push({ id: `empty-block:${pos}`, rule: "empty-block", pos, text: "Empty line", fix: { kind: "delete" } });
    }
    if (name === "paragraph" || name === "heading") issues.push(...plainMath(node, pos));
    if (name === "div_block") for (const text of boxTexts(node, pos)) issues.push(...plainMath(text.node, text.pos));
    if (name === "math_display" && !node.attrs.label && (node.attrs.tex as string).trim() !== "") {
      const label = unique(`eq-${section || "equation"}`, taken);
      issues.push({ id: `equation-label:${pos}`, rule: "equation-label", pos, text: quote((node.attrs.tex as string).trim()), fix: { kind: "label", label } });
    }
    if (name === "code_cell" && readCellLabel(node.attrs.options as string) === "") {
      const language = toCellLanguage(node.attrs.lang as string | null);
      if (language) {
        const prefix = CELL_PREFIX[language]!;
        counts[prefix] = (counts[prefix] ?? 0) + 1;
        const label = unique(`${prefix}-${section || String(counts[prefix])}`, taken);
        const firstLine = (node.attrs.code as string).split("\n").find((line) => line.trim() !== "") ?? "";
        issues.push({ id: `cell-label:${pos}`, rule: "cell-label", pos, text: quote(firstLine.trim() || "Empty cell"), fix: { kind: "option", label } });
      }
    }
  });
  return issues;
}

/** Applies `issue`'s fix to `tr`, whose document is still the reviewed one at and after `issue.pos`. */
function applyFix(tr: Transaction, issue: FormatIssue): void {
  const node = tr.doc.nodeAt(issue.pos);
  if (!node) return;
  const { fix } = issue;
  switch (fix.kind) {
    case "level": tr.setNodeMarkup(issue.pos, undefined, { ...node.attrs, level: fix.level }); break;
    case "label": tr.setNodeMarkup(issue.pos, undefined, { ...node.attrs, label: fix.label }); break;
    case "option": tr.setNodeMarkup(issue.pos, undefined, { ...node.attrs, options: `#| label: ${fix.label}\n${node.attrs.options as string}` }); break;
    case "delete": tr.delete(issue.pos, issue.pos + node.nodeSize); break;
    case "math": tr.replaceWith(fix.from, fix.to, qmdSchema.nodes.math_inline!.create({ tex: fix.tex })); break;
  }
}

/** Fixes the issues of `view` whose ids are in `ids` (every one without), reviewed afresh; @returns how many it fixed. */
export function fixDoc(view: EditorView, ids?: readonly string[]): number {
  const wanted = ids ? new Set(ids) : null;
  const issues = reviewDoc(view).filter((issue) => !wanted || wanted.has(issue.id));
  if (issues.length === 0) return 0;
  const tr = view.state.tr;
  // From the last position back, so each fix finds its block where the review saw it.
  const order = (issue: FormatIssue): number => (issue.fix.kind === "math" ? issue.fix.from : issue.pos);
  for (const issue of [...issues].sort((a, b) => order(b) - order(a))) applyFix(tr, issue);
  view.dispatch(tr);
  return issues.length;
}
