// Exposes the shared string helpers: line offsets and numbers, multiset overlap, the line diff and PDF text as prose.
export { deriveLineOffsets, findLineOfOffset, lineAt, lineEnd, lineStart } from "./lines.js";
export { countCommon } from "./overlap.js";
export { compareLines, type DiffLine, type DiffLineKind } from "./lineDiff.js";
export { normalizePdfText } from "./pdfText.js";
