/** Reads what a repo says about itself: CITATION.cff, the README's first paragraph (or its heading), and lean-toolchain. */
import { promises as fs } from "node:fs";
import YAML from "yaml";
import { dropBetween } from "../../encoding/index.js";
import { findFileInside } from "../../files/node/index.js";
import { isNonBlankString, isRecord } from "../../guards/index.js";
import { extractDoi, extractYear } from "../../import/index.js";
import { stripClosing } from "../anchors/markdownOutline.js";

export interface RepoFacts {
  title?: string;
  description?: string;
  authors?: string[];
  year?: number;
  doi?: string;
  license?: string;
  toolchain?: string;
}

const MAX_FACT_FILE_BYTES = 512 * 1024;
const MAX_LINE = 300;

const textOf = (value: unknown): string | undefined => (isNonBlankString(value) ? value.replace(/\s+/g, " ").trim() : undefined);

/** The text of a fact file at the top of the checkout; undefined when absent, not a regular file inside it, or too large to be one. */
async function readFactFile(dir: string, name: string): Promise<string | undefined> {
  const file = await findFileInside(dir, name);
  if (file === undefined || file === "outside" || (await fs.stat(file)).size > MAX_FACT_FILE_BYTES) { return undefined; }
  return (await fs.readFile(file, "utf8")).replace(/^﻿/, "");
}

// ---- CITATION.cff ----

function authorName(raw: unknown): string | undefined {
  if (!isRecord(raw)) { return undefined; }
  const parts = [raw["given-names"], raw["name-particle"], raw["family-names"], raw["name-suffix"]].map(textOf).filter(Boolean);
  return parts.length ? parts.join(" ") : textOf(raw["name"]) ?? textOf(raw["alias"]);
}

function citationDoi(raw: Record<string, unknown>): string | undefined {
  const identifiers = Array.isArray(raw["identifiers"]) ? raw["identifiers"].filter(isRecord) : [];
  const stated = textOf(raw["doi"]) ?? textOf(identifiers.find((entry) => entry["type"] === "doi")?.["value"]);
  return stated === undefined ? undefined : extractDoi(stated);
}

function dropAbsent(facts: { [K in keyof RepoFacts]: RepoFacts[K] | undefined }): RepoFacts {
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined)) as RepoFacts;
}

/** @returns what the file states; nothing when it is not a YAML mapping */
export function parseCitationCff(text: string): RepoFacts {
  let raw: unknown;
  try { raw = YAML.parse(text); } catch { return {}; }
  if (!isRecord(raw)) { return {}; }
  const authors = Array.isArray(raw["authors"]) ? raw["authors"].map(authorName).filter((name) => name !== undefined) : [];
  const license = Array.isArray(raw["license"]) ? raw["license"].map(textOf).filter(Boolean).join(" OR ") || undefined : textOf(raw["license"]);
  return dropAbsent({
    title: textOf(raw["title"]), description: textOf(raw["abstract"]), authors: authors.length ? authors : undefined,
    year: extractYear(textOf(raw["date-released"])), doi: citationDoi(raw), license,
  });
}

// ---- README ----

// SECURITY: a README comes from outside, so each pattern here stops at the next opener and takes linear time on any text.

/** What a README says first is near its start; the rest is not read. */
const MAX_README_CHARS = 64 * 1024;

const LINK_TARGET = String.raw`(?:\([^()]*(?:\([^()]*\)[^()]*)?\)|\[[^[\]]*\])`;
const IMAGE = new RegExp(String.raw`!\[[^[\]]*\]${LINK_TARGET}`, "g");
const LINK = new RegExp(String.raw`\[([^[\]]*)\]${LINK_TARGET}`, "g");

function plainLine(markdown: string): string {
  return dropBetween(markdown.replace(IMAGE, " ").replace(LINK, "$1"), "<", ">")
    .replace(/(\*\*|__|\*|`)(.*?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

function readHtmlHeading(block: string): string | undefined {
  const open = /<h1\b/i.exec(block)?.index;
  const start = open === undefined ? -1 : block.indexOf(">", open) + 1;
  const length = start > 0 ? block.slice(start).search(/<\/h1>/i) : -1;
  return length < 0 ? undefined : block.slice(start, start + length);
}

function readAtxHeading(line: string): string | undefined {
  const mark = /^#{1,6}\s+(?=\S)/.exec(line)?.[0];
  return mark === undefined ? undefined : stripClosing(line.slice(mark.length)) || undefined;
}

// A list, table, quote, directive, rule or link definition is not a sentence about the repo.
const NOT_PROSE = /^\s*(?:[-*+|>]|\d+[.)]\s|\.\. |:|\[[^\]]+\]:|[=~-]{3,})/;

/** @returns the first heading and the first paragraph of prose, read as Markdown */
export function parseReadme(text: string): Pick<RepoFacts, "title" | "description"> {
  const prose = text.replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "");
  const body = dropBetween(prose, "<!--", "-->").slice(0, MAX_README_CHARS);
  let title: string | undefined;
  let description: string | undefined;
  for (const block of body.split(/\n\s*\n/)) {
    const lines = block.trim().split("\n");
    const atx = readAtxHeading(lines[0] ?? "");
    const setext = lines[1] !== undefined && /^(?:=+|-+)$/.test(lines[1].trim()) ? lines[0] : undefined;
    const html = readHtmlHeading(block);
    const heading = atx ?? setext ?? html;
    if (heading !== undefined && title === undefined) { title = plainLine(heading).slice(0, MAX_LINE) || undefined; }
    const rest = atx !== undefined ? lines.slice(1) : setext !== undefined ? lines.slice(2) : html !== undefined ? [] : lines;
    const paragraph = NOT_PROSE.test(rest.join("\n")) ? "" : plainLine(rest.join("\n"));
    if (/[\p{L}\p{N}]/u.test(paragraph)) { description ??= paragraph; }
    if (description !== undefined) { break; }
  }
  return dropAbsent({ title, description });
}

const README = /^readme(?:\.(?:md|markdown|qmd|rst|txt))?$/i;

/**
 * The title is the CITATION.cff one only: a README heading is a slogan more often than a name, so the repository name stands in when there is none.
 * @param name the repository's name; a README heading that only repeats it says nothing more
 * @returns the repo's own facts; CITATION.cff wins over the README, whose first paragraph is the description (its heading when there is none)
 */
export async function readRepoFacts(dir: string, name: string): Promise<RepoFacts> {
  const names = await fs.readdir(dir);
  // Markdown before the other forms, when a repo has both.
  const readme = names.filter((name) => README.test(name)).sort((a, b) => Number(/\.(md|markdown)$/i.test(b)) - Number(/\.(md|markdown)$/i.test(a)))[0];
  const [citation, readmeText, toolchain] = await Promise.all([
    readFactFile(dir, "CITATION.cff"), readme === undefined ? undefined : readFactFile(dir, readme), readFactFile(dir, "lean-toolchain"),
  ]);
  const version = textOf(toolchain?.trim().split("\n")[0])?.slice(0, MAX_LINE);
  const { title: heading, description: paragraph } = parseReadme(readmeText ?? "");
  const differs = heading !== undefined && heading.toLowerCase() !== name.toLowerCase() ? heading : undefined;
  const description = paragraph ?? differs;
  return { ...(description ? { description } : {}), ...parseCitationCff(citation ?? ""), ...(version ? { toolchain: version } : {}) };
}
