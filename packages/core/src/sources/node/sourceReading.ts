/** sources_read and sources_cite: the exact text at a place of a source, and the check that a quote really stands there. */
// CONTRACT: documents/contracts/sources-mcp.md
import { deriveTextSha256Hex } from "../../hash/index.js";
import { ToolRefusal } from "../../mcp/index.js";
import type { PaperRecord } from "../../model/index.js";
import { createTextAnchor, formatTextAnchor, quoteMatches } from "../anchors/index.js";
import { deriveAnchorHash, takeStart } from "../anchors/textAnchor.js";
import { createLineCitation } from "../lineCitation.js";
import { normalizeLineEndings, splitLines } from "../anchors/textLines.js";
import { deriveSourceKind } from "../kind.js";
import {
  CITED_QUOTE_MAX_LENGTH, findClosestText, findExactQuote, findPdfQuote, isFound, listJoinedWords, surroundingSentence, type ClosestText, type QuoteHit, type QuoteResult,
} from "../quotes.js";
import { formatLines, formatPages, parseLocator, type LineLocator, type PageLocator } from "./sourceLocator.js";
import type { PdfText, SourceFileText, SourceReader } from "./sourceReader.js";
import { UNTRUSTED_NOTICE, clip } from "./toolPages.js";

const HASH_LENGTH = 12;
const CONTEXT_CHARS = 120;
const CLOSEST_CHARS = 1000;

const hasPages = (record: PaperRecord): boolean => !["repo", "dataset"].includes(deriveSourceKind(record));

const hashOf = async (text: string): Promise<string> => (await deriveTextSha256Hex(text)).slice(0, HASH_LENGTH);

const describeItem = (record: PaperRecord): Record<string, unknown> => ({
  id: record.id, citeKey: record.citeKey, kind: deriveSourceKind(record), ...(record.source?.kind === "repo" ? { commit: record.source.commit } : {}),
});

const STALE = "The text at this place is not the one the anchor was made on. Read the place again without the hash.";

// ---- loading a place ----

interface PagesPlace { pdf: PdfText; text: string; locator: PageLocator; /** `p12 <hash>`, the hash of the pages' extracted text. */ anchor: string }

const pagesText = (pdf: PdfText, first: number, last: number): string =>
  Array.from({ length: last - first + 1 }, (_, index) => pdf.pages.get(first + index) ?? "").join("\n");

const pagesAnchor = async (pdf: PdfText, first: number, last: number): Promise<string> =>
  `${formatPages(first, last)} ${await hashOf(pagesText(pdf, first, last))}`;

async function requirePdf(reader: SourceReader, record: PaperRecord): Promise<PdfText> {
  const pdf = await reader.pdfText(record);
  if (!pdf) { throw new ToolRefusal(`${record.id} has no PDF on this computer, so it has no pages to read.`); }
  if (pdf.list.length === 0) { throw new ToolRefusal(`The PDF of ${record.id} holds no text (it may be a scan), so nothing in it can be read or quoted here.`); }
  return pdf;
}

async function loadPages(reader: SourceReader, record: PaperRecord, locator: PageLocator): Promise<PagesPlace> {
  const pdf = await requirePdf(reader, record);
  if (locator.last > pdf.pageCount) { throw new ToolRefusal(`${record.id} has ${pdf.pageCount} pages. Pages are counted from the first page of the PDF, not by printed numbers.`); }
  const text = pagesText(pdf, locator.first, locator.last);
  const anchor = await pagesAnchor(pdf, locator.first, locator.last);
  if (locator.hash !== undefined && !anchor.endsWith(locator.hash)) { throw new ToolRefusal(STALE); }
  return { pdf, text, locator, anchor };
}

interface LinesPlace { file: SourceFileText; lines: string[]; start: number; end: number }

async function loadLines(reader: SourceReader, record: PaperRecord, locator: LineLocator, options: { fetch: boolean }): Promise<LinesPlace> {
  const file = await reader.fileText(record, locator.path, options);
  const lines = splitLines(file.text);
  if (lines.length === 0) { throw new ToolRefusal(`${file.path} is empty.`); }
  if (locator.start > lines.length) {
    throw new ToolRefusal(`${file.path} has ${lines.length} ${file.partial ? "lines in the part these tools read" : "lines"}. Give lines up to ${lines.length}.`);
  }
  const end = Math.min(locator.end ?? lines.length, lines.length);
  if (locator.hash !== undefined && (end !== locator.end || await deriveAnchorHash(lines.slice(locator.start - 1, end)) !== locator.hash)) { throw new ToolRefusal(STALE); }
  return { file, lines, start: locator.start, end };
}

// ---- sources_read ----

export interface ReadRequest { record: PaperRecord; locator: string; maxChars: number; fetch: boolean }

function readPages(place: PagesPlace, maxChars: number): Record<string, unknown> {
  const { text, locator: { first, last, offset }, pdf } = place;
  if (offset > 0 && offset >= text.length) { throw new ToolRefusal(`This place has ${text.length} characters, so nothing is left after ${offset}.`); }
  const part = takeStart(text.slice(offset), maxChars);
  const next = offset + part.length;
  const truncated = next < text.length;
  return {
    locator: formatPages(first, last, offset), anchor: place.anchor, pageCount: pdf.pageCount, truncated, ...(truncated ? { nextLocator: formatPages(first, last, next) } : {}),
    ...(text.trim() === "" ? { note: "This page holds no text (a figure or a scan)." } : {}), sourceText: part,
  };
}

/** The text from the start of the range that fits, whole lines only unless the first line alone does not. */
function fitLines(place: LinesPlace, offset: number, maxChars: number): { text: string; last: number; nextLocator?: string; cutLine: boolean } {
  const { file: { path }, lines, start, end } = place;
  const firstLine = lines[start - 1]!.slice(offset);
  if (firstLine.length > maxChars) {
    const text = takeStart(firstLine, maxChars);
    return { text, last: start, cutLine: true, nextLocator: formatLines(path, start, end, offset + text.length) };
  }
  let text = firstLine;
  let last = start;
  while (last < end && text.length + 1 + lines[last]!.length <= maxChars) { text += `\n${lines[last]!}`; last += 1; }
  return { text, last, cutLine: offset > 0, ...(last < end ? { nextLocator: formatLines(path, last + 1, end) } : {}) };
}

async function readLines(place: LinesPlace, offset: number, maxChars: number): Promise<Record<string, unknown>> {
  const { file, lines, start } = place;
  const { text, last, nextLocator, cutLine } = fitLines(place, offset, maxChars);
  const anchor = cutLine ? undefined : await createTextAnchor(file.text, file.path, { start, end: last });
  return {
    locator: formatLines(file.path, start, last, offset), ...(anchor ? { anchor: formatTextAnchor(anchor) } : {}), totalLines: lines.length,
    truncated: nextLocator !== undefined, ...(nextLocator ? { nextLocator } : {}),
    ...(file.partial ? { note: "The file is larger than these tools read; totalLines counts only the part they reach." } : {}), sourceText: text,
  };
}

export async function readSource(reader: SourceReader, { record, locator: raw, maxChars, fetch }: ReadRequest): Promise<Record<string, unknown>> {
  const locator = parseLocator(raw, { pages: hasPages(record) });
  const place = locator.kind === "pages"
    ? readPages(await loadPages(reader, record, locator), maxChars)
    : await readLines(await loadLines(reader, record, locator, { fetch }), locator.offset, maxChars);
  return { ...describeItem(record), notice: UNTRUSTED_NOTICE, ...place };
}

// ---- sources_cite ----

export interface CiteRequest { record: PaperRecord; locator: string; quote: string; fetch: boolean }

/** A quote the source does not hold is an answer, not an error of the call. */
interface Refuted { verified: false; reason: string; foundAt?: string; closest?: Record<string, unknown> }

const CUT = "The quote starts or ends inside a word, a number or another unit of the source (a sign, a decimal, a percentage, a compound such as non-significant, a name such as foo.bar) or right after \"not\". Quote the whole of it.";
const VERIFIED_MEANS = "Only that these words stand here. Read sentence: a negation, a condition or a view the source rejects can stand outside the quote.";

/** What stands around the quote: its whole sentences, and the characters on each side. */
const surroundingsOf = (text: string, hit: QuoteHit): Record<string, unknown> => ({ verifiedMeans: VERIFIED_MEANS, sentence: surroundingSentence(text, hit), context: contextOf(text, hit) });

const contextOf = (text: string, hit: QuoteHit): Record<string, string> => ({
  before: text.slice(Math.max(0, hit.start - CONTEXT_CHARS), hit.start), after: text.slice(hit.end, hit.end + CONTEXT_CHARS),
});

const describeClosest = (closest: ClosestText, locator: string): Record<string, unknown> => ({
  locator, similarity: closest.similarity, sourceText: clip(closest.text, CLOSEST_CHARS), onlyInQuote: closest.onlyInQuote, onlyInSource: closest.onlyInSource,
});

const pageCitation = (citeKey: string, first: number, last: number): Record<string, string> => {
  const pages = last > first ? `pp. ${first}-${last}` : `p. ${first}`;
  return { pandoc: `[@${citeKey}, ${pages}]`, latex: `\\cite[${pages.replace(" ", "~").replace("-", "--")}]{${citeKey}}` };
};

async function citePages(record: PaperRecord, place: PagesPlace, quote: string): Promise<Record<string, unknown>> {
  const { pdf, text, locator: { first, last } } = place;
  const hit = findPdfQuote(text, quote);
  if (hit === "cut") { return { verified: false, reason: CUT }; }
  if (!hit) { return { ...refutePages(place, quote) }; }
  if (hit.uncertain) { return { ...refuteUncertain(text, hit, formatPages(first, last)) }; }
  return {
    verified: true, match: hit.exact ? "exact" : "normalised", ...(hit.exact ? {} : describeNormalised(text.slice(hit.start, hit.end), quote)),
    anchor: place.anchor, locator: formatPages(first, last), pageCount: pdf.pageCount, citation: { citeKey: record.citeKey, ...pageCitation(record.citeKey, first, last) },
    sourceText: text.slice(hit.start, hit.end), ...surroundingsOf(text, hit),
  };
}

function describeNormalised(sourceText: string, quote: string): Record<string, unknown> {
  const joinedWords = listJoinedWords(sourceText, quote);
  const joined = joinedWords.length === 0 ? "" : " joinedWords are broken at a line end in the PDF; that the two parts are one word, with or without the hyphen, is a guess.";
  return {
    note: `The quote matches after normalising white space, ligatures and line-break hyphens. sourceText is the text as the PDF gives it.${joined}`, ...(joined ? { joinedWords } : {}),
  };
}

const refuteUncertain = (text: string, hit: QuoteHit, locator: string): Refuted => ({
  verified: false, closest: { locator, similarity: 1, sourceText: text.slice(hit.start, hit.end), onlyInQuote: [], onlyInSource: [] },
  reason: "The quote matches only when a space next to a number, a sign or a symbol is added or dropped, which may change what it says (x 1 and x1). Quote the closest text as it is, or look at the page.",
});

/** The page, or the two pages the quote runs over, that hold it. */
function findPages(pdf: PdfText, quote: string): string | undefined {
  const holds = (result: QuoteResult): boolean => isFound(result) && !result.uncertain;
  const single = pdf.list.find(({ text }) => holds(findPdfQuote(text, quote)));
  if (single) { return formatPages(single.page, single.page); }
  const pair = pdf.list.find(({ page }) => pdf.pages.has(page + 1) && holds(findPdfQuote(pagesText(pdf, page, page + 1), quote)));
  return pair && formatPages(pair.page, pair.page + 1);
}

function refutePages({ pdf, text, locator: { first, last } }: PagesPlace, quote: string): Refuted {
  const asked = formatPages(first, last);
  const foundAt = findPages(pdf, quote);
  if (foundAt) { return { verified: false, reason: `The quote is not within ${asked}, but it stands at ${foundAt}. Cite it there.`, foundAt }; }
  const here = findClosestText(text, quote);
  let closest = here && { found: here, locator: asked };
  for (const page of pdf.list) {
    const other = page.page >= first && page.page <= last ? undefined : findClosestText(page.text, quote);
    if (other && other.similarity > (closest?.found.similarity ?? 0)) { closest = { found: other, locator: formatPages(page.page, page.page) }; }
  }
  const over = last > first ? " A header, footer or page number may stand between the pages; quote the part on each page by itself." : "";
  return {
    verified: false, reason: closest ? `The source does not say this. Compare the quote with the closest text.${over}` : `The source does not say this, and nothing in it comes near.${over}`,
    ...(closest ? { closest: describeClosest(closest.found, closest.locator) } : {}),
  };
}

const lineAt = (text: string, offset: number): number => text.slice(0, offset).split("\n").length;

async function citeLines(record: PaperRecord, place: LinesPlace, quote: string): Promise<Record<string, unknown>> {
  const { file, lines, start, end } = place;
  const wanted = normalizeLineEndings(quote).replace(/^\n+|\n+$/g, "");
  const text = lines.slice(start - 1, end).join("\n");
  const hit = findExactQuote(text, wanted);
  if (hit === "cut") { return { verified: false, reason: CUT }; }
  if (!hit) { return { ...refuteLines(place, wanted) }; }
  const range = { start: start - 1 + lineAt(text, hit.start), end: start - 1 + lineAt(text, hit.end) };
  const anchor = await createTextAnchor(file.text, file.path, range);
  if (!anchor) { return { verified: false, reason: "The quote holds only white space." }; }
  const whole = await quoteMatches(file.text, anchor, wanted);
  return {
    verified: true, match: "exact", coversWholeLines: whole,
    ...(whole ? {} : { note: "The quote is part of the lines the anchor names. The anchor covers the whole lines, given as anchoredText.", anchoredText: anchor.quote.exact }),
    anchor: formatTextAnchor(anchor), locator: formatLines(file.path, range.start, range.end),
    citation: { citeKey: record.citeKey, ...createLineCitation(record.citeKey, file.path, range) },
    sourceText: text.slice(hit.start, hit.end), ...surroundingsOf(text, hit),
  };
}

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

function refuteLines({ file, lines, start, end }: LinesPlace, quote: string): Refuted {
  const whole = lines.join("\n");
  const locate = (found: { start: number; end: number }): string => formatLines(file.path, lineAt(whole, found.start), lineAt(whole, found.end));
  const elsewhere = findExactQuote(whole, quote);
  if (isFound(elsewhere)) {
    const foundAt = locate(elsewhere);
    return { verified: false, reason: `The quote is not within lines ${start} to ${end}, but it stands at ${foundAt}. Cite it there.`, foundAt };
  }
  const closest = findClosestText(whole, quote);
  if (!closest) { return { verified: false, reason: `${file.path} does not say this, and nothing in it comes near.` }; }
  const spacingOnly = squash(closest.text) === squash(quote);
  return {
    verified: false, closest: describeClosest(closest, locate(closest)),
    reason: spacingOnly ? "Only the white space differs. This kind of source is quoted character by character: use the closest text as it is." : `${file.path} does not say this. Compare the quote with the closest text.`,
  };
}

export async function citeSource(reader: SourceReader, { record, locator: raw, quote, fetch }: CiteRequest): Promise<Record<string, unknown>> {
  if (!/[\p{L}\p{N}]/u.test(quote)) { throw new ToolRefusal("The quote holds no word to check. Pass the exact text you want to cite."); }
  if (quote.length > CITED_QUOTE_MAX_LENGTH) { throw new ToolRefusal(`The quote has ${quote.length} characters. Cite at most ${CITED_QUOTE_MAX_LENGTH} at a time.`); }
  const locator = parseLocator(raw, { pages: hasPages(record) });
  const answer = locator.kind === "pages"
    ? await citePages(record, await loadPages(reader, record, locator), quote)
    : await citeLines(record, await loadLines(reader, record, locator, { fetch }), quote);
  return { ...describeItem(record), notice: UNTRUSTED_NOTICE, ...answer };
}
