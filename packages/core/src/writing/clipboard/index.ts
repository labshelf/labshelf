/** What a LabShelf paste into a LaTeX or Typst source becomes: note Markdown written as source, and pasted labels renamed when the document already has them. */
export { renameClashingLabels, type PasteFormat } from "./labels.js";
export { deriveLatexLabel, markdownToLatex, markdownToTypst, type MarkdownToLatexOptions } from "./markdownToSource.js";
export { MAX_PASTED_IMAGE_BYTES, deriveHeadingContext, firstFreeAssetName, isPastedImageType, isSafeAssetName, pastedAssetFolder, pastedImageName, pathFromFile, writePastedFigure } from "./pasteSource.js";
