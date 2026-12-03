// Shows a plain-text citation as a card read from the paper's LaTeX source: title, authors, year, venue and its DOI or arXiv link.
import type { PaperSourceFacts, SourceBibEntry } from "../../paperSource/types.js";
import { cleanBibTitle, findBibByLabel, matchBibEntry } from "../sourceBibMatch.js";
import { renderCitationHead } from "./citations.js";
import type { PopupContent } from "./hoverPreview.js";
import type { ResolvedEntry } from "./textLayer.js";
import { renderElement } from "../../ui/dom/index.js";

/** A reference entry found in the PDF, with the number the citation asked for in numeric styles. */
export interface CitationHit extends ResolvedEntry {
  number?: number;
}

type OpenUrl = (url: string) => void;

/** The external links of an entry: DOI first, then arXiv, then its URL when it has neither. */
function deriveLinks(bib: SourceBibEntry): Array<{ label: string; url: string }> {
  const links: Array<{ label: string; url: string }> = [];
  if (bib.doi) { links.push({ label: "DOI", url: `https://doi.org/${bib.doi}` }); }
  if (bib.arxivId) { links.push({ label: "arXiv", url: `https://arxiv.org/abs/${bib.arxivId}` }); }
  if (links.length === 0 && bib.url && /^https?:\/\//i.test(bib.url)) { links.push({ label: "Link", url: bib.url }); }
  return links;
}

function renderBibCard(bib: SourceBibEntry, openUrl: OpenUrl): HTMLElement {
  const head = renderCitationHead({
    key: bib.key,
    bib: {
      authors: bib.authors ?? [],
      ...(bib.title === undefined ? {} : { title: cleanBibTitle(bib.title) }),
      ...(bib.year === undefined ? {} : { year: bib.year }),
      ...(bib.journal === undefined ? {} : { venue: bib.journal }),
    },
  });
  const buttons = deriveLinks(bib).map((link) => {
    const node = renderElement("button", { class: "rd-cite-btn", type: "button", text: link.label, title: link.url });
    node.addEventListener("click", () => openUrl(link.url));
    return node;
  });
  return renderElement("div", { class: "rd-hover-cite rd-cite-flat" }, head, buttons.length > 0 ? renderElement("div", { class: "rd-cite-acts" }, ...buttons) : null);
}

// A card is worth showing only for an entry the source knows by title; a bare key says less than the PDF text.
function isCardSubject(bib: SourceBibEntry | null): bib is SourceBibEntry {
  return bib !== null && bib.title !== undefined;
}

/**
 * @param more a trailing line such as "+2 more"
 * @returns the popup for the PDF entries with every one the source knows as a card, or null when the source knows none of them
 */
export function renderSourceCitation(facts: PaperSourceFacts | undefined, hits: readonly CitationHit[], more: string | null, jump: () => void, openUrl: OpenUrl): PopupContent | null {
  if (!facts || facts.bibliography.length === 0) { return null; }
  const matched = hits.map((hit) => matchBibEntry({ text: hit.text, key: hit.key, ...(hit.number === undefined ? {} : { number: hit.number }) }, facts.bibliography));
  if (!matched.some(isCardSubject)) { return null; }
  const blocks = hits.map((hit, i) => {
    const bib = matched[i] ?? null;
    return isCardSubject(bib) ? renderBibCard(bib, openUrl) : renderElement("p", {}, hit.text);
  });
  if (more) { blocks.push(renderElement("p", {}, more)); }
  return { title: hits.length > 1 ? "References" : "Reference", body: renderElement("div", { class: "rd-hover-text" }, ...blocks), copyText: hits.map((hit) => hit.text).join("\n\n"), jump };
}

/**
 * For an alphabetic citation the PDF's reference list does not answer (no list found): the source entries printed with those labels.
 * @returns the cards, opening the first entry's link, or null when a key has no labelled entry or no entry has a link
 */
export function renderSourceLabels(facts: PaperSourceFacts | undefined, keys: readonly string[], openUrl: OpenUrl): PopupContent | null {
  if (!facts) { return null; }
  const found = keys.map((key) => findBibByLabel(key, facts.bibliography));
  if (found.length === 0 || !found.every(isCardSubject)) { return null; }
  const link = found.flatMap(deriveLinks)[0];
  if (!link) { return null; }
  return {
    title: found.length > 1 ? "References" : "Reference",
    body: renderElement("div", { class: "rd-hover-text" }, ...found.map((bib) => renderBibCard(bib, openUrl))),
    copyText: found.map((bib) => [bib.authors?.join(", "), bib.title && cleanBibTitle(bib.title), bib.journal, bib.year].filter(Boolean).join(", ")).join("\n\n"),
    jump: () => openUrl(link.url),
    jumpLabel: `Open ${link.label}`,
  };
}
