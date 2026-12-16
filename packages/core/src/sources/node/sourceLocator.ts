/** Places inside a source, as the tools take and return them: pages of a PDF, or lines of a text file. */
// CONTRACT: documents/contracts/sources-mcp.md#locators
import { ToolRefusal } from "../../mcp/index.js";
import { checkRelativePath } from "../../path/index.js";
import { parseTextAnchor } from "../anchors/index.js";

export interface PageLocator {
  kind: "pages";
  first: number;
  last: number;
  /** Characters of the pages' text to skip. */
  offset: number;
  hash?: string;
}

export interface LineLocator {
  kind: "lines";
  /** Absent for a source with a single text. */
  path?: string;
  start: number;
  /** The last line when absent. */
  end?: number;
  /** Characters of the first line to skip. */
  offset: number;
  hash?: string;
}

export type Locator = PageLocator | LineLocator;

export const LOCATOR_HELP = "Use p12 or p12-p13 for pages of a PDF, path#L10-L40 for lines of a file, path alone for its start, or L10-L40 for the text of a web page or transcript.";

const PAGES = /^p([1-9]\d{0,6})(?:-p?([1-9]\d{0,6}))?(?: ([0-9a-f]{12}))?(?:@(\d{1,9}))?$/;
const LINES = /^(?:(.*)#)?L([1-9]\d{0,8})(?:-L?([1-9]\d{0,8}))?(?:@(\d{1,9}))?$/s;
const MAX_PAGES = 10;

/** @throws ToolRefusal for a path that could leave the source */
export function checkSourcePath(path: string): string {
  const problem = checkRelativePath(path);
  if (problem !== undefined) { throw new ToolRefusal(`The path ${JSON.stringify(path.slice(0, 200))} ${problem}. Give a path relative to the source, as sources_outline lists it.`); }
  return path;
}

function parsePages(match: RegExpExecArray): PageLocator {
  const first = Number(match[1]);
  const last = match[2] === undefined ? first : Number(match[2]);
  if (last < first || last - first >= MAX_PAGES) { throw new ToolRefusal(`Pages ${first} to ${last} are not a range of at most ${MAX_PAGES} pages.`); }
  return { kind: "pages", first, last, offset: Number(match[4] ?? 0), ...(match[3] ? { hash: match[3] } : {}) };
}

/**
 * Reads a locator or an anchor one of the tools returned.
 * @param pages whether the source has pages; in a repo or dataset `p12` is a file name
 */
export function parseLocator(text: string, { pages }: { pages: boolean }): Locator {
  const locator = text.trim();
  if (locator === "") { throw new ToolRefusal(`The locator is empty. ${LOCATOR_HELP}`); }
  const anchor = parseTextAnchor(locator);
  if (anchor) { return { kind: "lines", path: anchor.path, start: anchor.lines.start, end: anchor.lines.end, offset: 0, hash: anchor.hash }; }
  const pageMatch = pages ? PAGES.exec(locator) : null;
  if (pageMatch) { return parsePages(pageMatch); }
  const match = LINES.exec(locator);
  if (!match) { return { kind: "lines", path: checkSourcePath(locator), start: 1, offset: 0 }; }
  const start = Number(match[2]);
  const end = match[3] === undefined ? start : Number(match[3]);
  if (end < start) { throw new ToolRefusal(`Line ${end} is before line ${start}. ${LOCATOR_HELP}`); }
  return { kind: "lines", start, end, offset: Number(match[4] ?? 0), ...(match[1] ? { path: checkSourcePath(match[1]) } : {}) };
}

const offsetSuffix = (offset: number): string => (offset > 0 ? `@${offset}` : "");

export const formatPages = (first: number, last: number, offset = 0): string => `p${first}${last > first ? `-p${last}` : ""}${offsetSuffix(offset)}`;

export const formatLines = (path: string, start: number, end: number, offset = 0): string => `${path}#L${start}-L${end}${offsetSuffix(offset)}`;
