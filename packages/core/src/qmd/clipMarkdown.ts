// The Markdown a note receives for a LabShelf clipboard payload: a reader quote as the quote block the reader sends,
// a paper as a citation, an equation as a labelled display block, a note fragment with its labels kept free, a source fragment converted.
import type { ClipItem, LabshelfClip } from "../clipboard/payload.js";
import { latexToMarkdown } from "./latexToMarkdown.js";
import { paperPageLink, quoteMarkdown } from "./sendTo.js";

/** A cross-reference label a note defines: `{#eq-…}`, `{#fig-…}` or `{#tbl-…}`. */
const LABEL = /\{#((?:eq|fig|tbl)-[^\s}]+)/g;

/** The `eq-`, `fig-` and `tbl-` labels defined in `bodies`, each once. */
export function crossRefLabelsIn(bodies: readonly string[]): Set<string> {
  const labels = new Set<string>();
  for (const body of bodies) for (const match of body.matchAll(LABEL)) labels.add(match[1]!);
  return labels;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `markdown` with each label it defines that is in `taken` renamed to the first free `<label>-2`, `-3`…, and the
 * `@<label>` references inside `markdown` renamed with it.
 */
function renameClashingLabels(markdown: string, taken: ReadonlySet<string>): string {
  const own = crossRefLabelsIn([markdown]);
  const used = new Set([...taken, ...own]);
  let out = markdown;
  for (const label of own) {
    if (!taken.has(label)) continue;
    let n = 2;
    while (used.has(`${label}-${n}`)) n++;
    const renamed = `${label}-${n}`;
    used.add(renamed);
    const name = escapeRegExp(label);
    out = out.replace(new RegExp(`\\{#${name}(?=[\\s}])`, "g"), `{#${renamed}`)
      .replace(new RegExp(`(^|[^\\p{L}\\p{N}_])@${name}(?![A-Za-z0-9_]|[:-][A-Za-z0-9_])`, "gu"), `$1@${renamed}`);
  }
  return out;
}

/** A label from a paper or a LaTeX source as a qmd equation label: `eq:energy`, `energy` and `eq-energy` all give `eq-energy`. */
function equationLabel(label: string): string {
  const name = label.replace(/^eq[:-]/, "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return `eq-${name || "1"}`;
}

function itemMarkdown(item: Exclude<ClipItem, { kind: "paper" }>): string {
  switch (item.kind) {
    case "quote":
      return quoteMarkdown(item.text, paperPageLink(item.paper.citeKey, item.page, item.box));
    case "equation": {
      const label = item.label === undefined || item.label.trim() === "" ? "" : ` {#${equationLabel(item.label.trim())}}`;
      const block = `$$\n${item.tex.trim()}\n$$${label}`;
      return item.paper ? `${block}\n\n${paperPageLink(item.paper.citeKey, item.page)}` : block;
    }
    case "markdown":
      return item.markdown;
    case "source":
      return item.format === "latex" ? latexToMarkdown(item.text) : item.text;
  }
}

/**
 * The Markdown of a payload, blocks separated by one blank line; neighbouring papers make one `[@a; @b]` citation. The
 * cross-reference labels it defines that are in `taken` (those of the receiving note) are renamed, its references with them.
 */
export function clipToMarkdown(clip: LabshelfClip, taken: ReadonlySet<string>): string {
  const blocks: string[] = [];
  let papers: string[] = [];
  const flushPapers = (): void => {
    if (papers.length > 0) blocks.push(`[${papers.map((key) => `@${key}`).join("; ")}]`);
    papers = [];
  };
  for (const item of clip.items) {
    if (item.kind === "paper") { papers.push(item.paper.citeKey); continue; }
    flushPapers();
    blocks.push(itemMarkdown(item));
  }
  flushPapers();
  return renameClashingLabels(blocks.join("\n\n"), taken);
}
