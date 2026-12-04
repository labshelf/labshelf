/** Finds a DOI in a URL or field, and cleans every DOI candidate the same way whatever source it came from. */

import { decodeUrlEscapes } from "../../url/index.js";

// DOI: starts with 10. then a registrant prefix, slash, and suffix. A whitelist, not a "not whitespace" scan: PDF text
// runs a DOI into the next word, and the SICI form (`10.1175/1520-0469(1963)020<0130:DNF>2.0.CO;2`) needs `<>:;()`
// to stay whole. Every DOI parser scans with this one body; `normalizeDoiCandidate` then trims what markup added.
export const DOI_SOURCE = String.raw`10\.\d{4,9}(?:\.\d+)*\/[-._;()/:<>+*a-z0-9]+`;
const DOI_SCAN = new RegExp(String.raw`(?<![a-z0-9])(${DOI_SOURCE})`, "i");
const DOI_SHAPE = /^10\.\d{4,}(?:\.\d+)*\/\S/;

/** A string known to be DOI-shaped; made only by `toDoi` or the DOI extractors below. */
export type Doi = string & { readonly __brand: "Doi" };

// Path segments publishers append after the DOI in article URLs.
const URL_TAIL = /\/(?:abstract|full|fulltext|pdf|epdf|pdfdirect|html|meta|references|figures|citedby|summary)$/i;

/**
 * Tells whether a value is DOI-shaped: `10.`, a registrant prefix of four or more digits
 * (with optional `.n` sub-parts), a slash and a suffix. This is the lenient shape used to
 * clean candidates from pages and PDFs; the protocol guard in `libraryUi/protocol/messages.ts`
 * checks a stricter, anchored pattern (`^10\.\d{4,9}/\S+$`) on purpose.
 */
export function isDoi(value: unknown): value is Doi {
  return typeof value === "string" && DOI_SHAPE.test(value);
}

/**
 * Brands a string as a DOI.
 * @returns The same text typed as a DOI, or undefined when it is not DOI-shaped.
 */
export function toDoi(value: string): Doi | undefined {
  return isDoi(value) ? value : undefined;
}

/**
 * Cleans a DOI candidate: decodes escapes, drops a `?query`, a `#fragment`, a
 * `.pdf` extension, publisher path tails and trailing punctuation. Brackets that
 * the DOI itself opens stay, so `10.1016/j.x.2020(1).` keeps its `(1)`.
 * @returns The bare DOI, or undefined when nothing DOI-shaped is left.
 */
export function normalizeDoiCandidate(raw: string): Doi | undefined {
  let doi = trimMarkup(decodeUrlEscapes(raw).replace(/[?#].*$/s, ""));
  doi = doi.replace(/[.,;:]+$/, "").replace(/\.pdf$/i, "");
  while (/[)\]]$/.test(doi) && openers(doi) < closers(doi)) {
    doi = doi.slice(0, -1).replace(/[.,;:]+$/, "");
  }
  while (URL_TAIL.test(doi)) {
    doi = doi.replace(URL_TAIL, "");
  }
  return toDoi(doi);
}

/**
 * Finds the first DOI in a URL, field or sentence.
 * @returns The cleaned DOI, or undefined when the text holds none.
 */
export function extractDoi(raw: string | undefined): Doi | undefined {
  const found = raw ? DOI_SCAN.exec(decodeUrlEscapes(raw))?.[1] : undefined;
  return found ? normalizeDoiCandidate(found) : undefined;
}

/**
 * Expands a DOI into the forms worth trying against a registry. Publishers mint
 * per-component DOIs (`10.7554/eLife.28383.001` for an abstract), so the parent
 * DOI must also be attempted to reach the article record itself.
 * @returns The DOI plus any parent form, in the order they should be tried.
 */
export function deriveDoiVariants(doi: Doi): Doi[] {
  const variants = [doi];
  const parent = toDoi(doi.replace(/\.\d{3}$/, ""));
  if (parent && parent !== doi) {
    variants.push(parent);
  }
  return variants;
}

/**
 * Percent-encodes a DOI for use inside a URL path. The slash stays literal,
 * because Semantic Scholar routes on the `DOI:10.x/y` segment and answers a
 * `%2F` in its place with a rate-limit error instead of the record.
 */
export function encodeDoiPathSegment(doi: string): string {
  return encodeURIComponent(doi).replace(/%2F/gi, "/");
}

function openers(text: string): number {
  return countOf(text, "(") + countOf(text, "[");
}

function closers(text: string): number {
  return countOf(text, ")") + countOf(text, "]");
}

function countOf(text: string, char: string): number {
  return text.split(char).length - 1;
}

// Cuts the candidate at the first `<` or `>` that is not part of a SICI `<digits…>` group: a `</a>` or a `>` closing
// the tag the DOI sits in ends it, while `<0130:DNF>` and `<501::AID-JBM10>` stay.
function trimMarkup(doi: string): string {
  let open = -1;
  for (let i = 0; i < doi.length; i++) {
    if (doi[i] === "<") {
      if (open !== -1 || !/\d/.test(doi[i + 1] ?? "")) { return doi.slice(0, open !== -1 ? open : i); }
      open = i;
    } else if (doi[i] === ">") {
      if (open === -1) { return doi.slice(0, i); }
      open = -1;
    }
  }
  return open === -1 ? doi : doi.slice(0, open);
}
