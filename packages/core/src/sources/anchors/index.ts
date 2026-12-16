/** Anchors into the text files of a pinned source, how they are found again in another version, and a file's outline. */
export { describeTextAnchor, formatLineRange, formatTextAnchor, parseTextAnchor } from "./anchorAttribute.js";
export type { TextAnchorRef } from "./anchorAttribute.js";
export { createTextAnchor, quoteMatches, restoreTextAnchor } from "./textAnchor.js";
export type { TextAnchor, TextQuote } from "./textAnchor.js";
export { findRenames } from "./findRenames.js";
export { resolveTextAnchor } from "./resolveTextAnchor.js";
export type { AnchorTarget } from "./resolveTextAnchor.js";
export type { AnchorPlace, AnchorResolution, AnchorSearchScope } from "./anchorResolution.js";
export { outlineSymbols } from "./outlineSymbols.js";
export type { OutlineKind, OutlineSymbol } from "./outlineSymbol.js";
export type { LineRange } from "./textLines.js";
