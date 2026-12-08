// The text/html and text/plain flavours of each clip item, which a target with no LabShelf payload (Word, a mail, a search box) pastes.
import { formatCitations } from "../library/citationStyles.js";
import { derivePaperUrl, formatInTextCitation } from "../library/record.js";
import { normalizePdfText } from "../text/pdfText.js";
import { escapeHtml } from "../ui/htmlSafety.js";
import type { ClipFlavours, ClipItem, ClipPaper } from "./payload.js";

type QuoteItem = Extract<ClipItem, { kind: "quote" }>;
type EquationItem = Extract<ClipItem, { kind: "equation" }>;
type PaperItem = Extract<ClipItem, { kind: "paper" }>;

// The fields a reference is formatted from; `exactOptionalPropertyTypes` keeps absent ones out.
const toCitedPaper = (paper: ClipPaper): Parameters<typeof formatCitations>[0] =>
  ({ title: paper.title, authors: paper.authors, ...(paper.year !== undefined ? { year: paper.year } : {}), ...(paper.doi ? { doi: paper.doi } : {}) });

/** A passage as “quote” (Author, Year, p. N), the author-year citation linked to the paper's DOI when it has one; plain text is the passage alone. */
export function quoteFlavours(item: QuoteItem): ClipFlavours {
  const text = normalizePdfText(item.text);
  const cited = toCitedPaper(item.paper);
  const url = derivePaperUrl(cited);
  const citation = escapeHtml(formatInTextCitation(cited));
  const linked = url ? `<a href="${escapeHtml(url)}">${citation}</a>` : citation;
  const page = item.page === undefined ? "" : `, p. ${item.page}`;
  return {
    clip: { v: 1, items: [{ ...item, text }] },
    html: `<p>“${escapeHtml(text)}” (${linked}${page})</p>`,
    plain: text,
  };
}

/** An equation as a native MathML equation when `mathml` (the whole `<math display="block">` element of `texToMathml`) is given, else its TeX in a `<pre>`; plain text is the TeX. */
export function equationFlavours(item: EquationItem, mathml?: string): ClipFlavours {
  return { clip: { v: 1, items: [item] }, html: mathml || `<pre>${escapeHtml(item.tex)}</pre>`, plain: item.tex };
}

/** @returns the APA reference as an `<p>` with the venue, else the title, in italics; `reference` replaces the one made from the clip's fields, `venue` is the journal it names. */
function referenceHtml(paper: ClipPaper, reference: string, venue?: string): string {
  const escaped = escapeHtml(reference);
  const target = escapeHtml(venue || paper.title);
  const at = target ? escaped.lastIndexOf(target) : -1;
  const body = at < 0 ? escaped : `${escaped.slice(0, at)}<i>${target}</i>${escaped.slice(at + target.length)}`;
  return `<p>${body}</p>`;
}

/** A paper as its APA reference, one per paragraph; plain text is the reference. `reference` is the full one when the caller knows the venue, which a clip's paper does not carry. */
export function paperFlavours(item: PaperItem, reference?: string, venue?: string): ClipFlavours {
  const plain = reference ?? formatCitations(toCitedPaper(item.paper)).apa;
  return { clip: { v: 1, items: [item] }, html: referenceHtml(item.paper, plain, venue), plain };
}

/** Several copied items as one clip: the payload items in order, the html fragments joined, the plain texts one per line. */
export function combineFlavours(parts: readonly ClipFlavours[]): ClipFlavours {
  return {
    clip: { v: 1, items: parts.flatMap((part) => part.clip.items) },
    html: parts.map((part) => part.html).join(""),
    plain: parts.map((part) => part.plain).join("\n"),
  };
}
