/** The document tree that HTML pasted from Word or Google Docs becomes before it is written as LaTeX or Markdown. */

export type OfficeSource = "word" | "google-docs" | "other";

/** One cited work of a Zotero or Mendeley citation field. */
export interface OfficeCitationItem { id?: string; doi?: string; title?: string }

export type OfficeInline =
  | { type: "text"; text: string }
  | { type: "bold" | "italic" | "underline"; children: OfficeInline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; children: OfficeInline[] }
  | { type: "math"; tex: string }
  | { type: "footnoteRef"; id: string }
  | { type: "citation"; items: OfficeCitationItem[]; text: string }
  | { type: "break" };

/** A list item: its paragraphs, with any nested list as one of its blocks. */
export interface OfficeListItem { blocks: OfficeBlock[] }

export type OfficeBlock =
  | { type: "heading"; level: number; inlines: OfficeInline[] }
  | { type: "paragraph"; inlines: OfficeInline[] }
  | { type: "list"; ordered: boolean; items: OfficeListItem[] }
  | { type: "table"; rows: OfficeInline[][][] }
  | { type: "quote"; blocks: OfficeBlock[] }
  | { type: "math"; tex: string; display: boolean }
  | { type: "image"; src: string; alt: string }
  | { type: "footnote"; id: string; blocks: OfficeBlock[] };

/** Gives the cite key of a cited work, or undefined to keep the citation's visible text. */
export type OfficeCitationResolver = (citation: { doi?: string; title?: string }) => string | undefined;

export interface OfficeMarkdownOptions {
  /** Added to every heading level: 1 writes an h1 as `##`. */
  baseLevel?: number;
  resolveCitation?: OfficeCitationResolver;
}

export interface OfficeLatexOptions extends OfficeMarkdownOptions {
  /** `book` and `report` write an h1 (at baseLevel 0) as `\chapter`. */
  documentClass?: string;
}
