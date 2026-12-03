/** Exports what the rest of the extension uses of the build preview: the inline build previews of the article tabs and their commands, the lookup of a project's built PDF and the build-root readers. */
export { readActiveProjectSource, readRawLogFile } from "./buildRoots.js";
export type { CitationFixDeps } from "./citationFixes.js";
export { readBuiltPdf } from "./builtPdf.js";
export { FocusFollower } from "./focusFollower.js";
export { currentInlinePreviews, previewVisibility, provideInlinePreviews } from "./inlineRegistry.js";
export { BuildPreviews, INLINE_SHOWN_KEY, type InlinePreviewEndpoint } from "./panel.js";
export type { BodyPagesCount } from "./ports.js";
export { registerShowInPreview, registerShowPreview } from "./synctex.js";
