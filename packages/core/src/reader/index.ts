/** Exports the reader's runtime-neutral public API: protocol, host controller, sidecar store, preferences, themes, citation formats, toolbar auto-hide, hover crop geometry and the outline model.
 * The reader UI is exported from `dom/`. */
export * from "./protocol/index.js";
export * from "./sidecar/index.js";
export {
  mergeReaderThemes, normalizeHexColour, parseReaderThemes, ReaderThemeStore, serializeReaderThemes,
  type ReaderThemesPort, type ReaderThemeStoreOptions,
} from "./readerThemes.js";
export { ReaderHostController, type ReaderHostOptions } from "./hostController.js";
export { exportAnnotations } from "./hostMessages.js";
export type { EquationOutcome, EquationPort, EquationRequest, ExportAnnotationsPorts, NoticeKind, PreviewPorts, ReaderHostPorts, SidecarChange } from "./hostPorts.js";
export { deriveCropRectForPreview, deriveDestPoint, type CropOptions, type PdfDestinationSpec, type Rect } from "./geometry.js";
export { classifyDestName, classifyLinkText, type DestPoint, type DestTarget, type PageLayout } from "./destTarget.js";
export { deriveStatementRegion, findFloatCaptionNear } from "./destRegion.js";
export * from "./outline.js";
export { deriveTextOutline, type OutlineSourceEntry, type TextOutline, type TextOutlineOrigin } from "./textOutline.js";
export { createPageRecolor, keepsPageHue } from "./pageRecolor.js";
