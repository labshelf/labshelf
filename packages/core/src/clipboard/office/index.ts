/** Converts HTML pasted from Word and Google Docs (and Word equations) into LaTeX or qmd Markdown without a DOM. */
export { detectOfficeSource, officeHtmlToDocument } from "./document.js";
export { officeHtmlToLatex } from "./latex.js";
export { officeHtmlToMarkdown } from "./markdown.js";
export { ommlToLatex } from "./omml.js";
export type { OfficeBlock, OfficeCitationItem, OfficeCitationResolver, OfficeInline, OfficeLatexOptions, OfficeListItem, OfficeMarkdownOptions, OfficeSource } from "./types.js";
