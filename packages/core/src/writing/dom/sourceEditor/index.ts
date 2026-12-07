/** Exports the CodeMirror source editor and its modules: the mounted editor, LaTeX and Typst support, the note gutter and links, formatting, review tracking and the open-editor registry. */
export * from "./latex.js";
export type { MathPreviewSetting } from "./mathPreview.js";
export { createProofing, proofingCheckerOf, proofingStateOf, proofingStoreOf, ProofingStatus, type ProofingSetting, type ProofingState, type ProofingStatusName } from "./proofing.js";
export * from "./typst.js";
export * from "./noteGutter.js";
export * from "./noteLinks.js";
export * from "./codeLinks.js";
export { mountSourceNotesPanel, type SourceNoteFile, type SourceNotesOptions, type SourceNotesPanel, type SourceNotesPort } from "./sourceNotesPanel.js";
export { createEditorOutputLinks, type EditorOutputLinks, type OutputLinkActions, type OutputLinkSupport } from "./outputLinks.js";
export * from "./formatting.js";
export * from "./openEditors.js";
export * from "./editor.js";
export { applyProblems, createEditorExtensions, createHelperUpdates, createWriteScheduler, showLine, toProblems, type EditorExtensionOptions, type EditorHelper, type ProblemSource, type WriteSchedulerDeps } from "./editorSupport.js";
export { codeHighlight, editorTheme } from "./editorTheme.js";
export { createSelectionListener } from "./selectionListener.js";
export { createTypingSwitch, type TypingSwitch } from "./typingExtension.js";
export { openTypingHelpersDialog, type TypingHelpersDialogOptions } from "./editor.js";
export { createSelectionPopup, type SelectionPopup, type SelectionPopupDeps, type SourceInserts } from "./selectionPopup.js";
export { openSelectionPopupDialog, type PopupButtonGroup, type SelectionPopupDialogOptions } from "./selectionPopupDialog.js";
export { renderSourceMoreEntries, renderSourceToolbar, type SourceToolbarButton, type SourceToolbarDropdown, type SourceToolbarEnd, type SourceToolbarItem, type SourceToolbarMenu } from "./toolbar.js";
export { createDeckToolbarGroups, readDeckKindOf, type DeckToolHooks, type SourceDeckEditing } from "./deckTools.js";
export { createFolding, findFoldRange } from "./folding.js";
export {
  createReviewTracking, reviewEdit,
  type EditorReview, type EditorSuggestions, type FileSuggestion, type ReviewMode, type ReviewTracking, type TrackedChange,
} from "./review.js";
export { createReviewView, reviewModeDropdown, type ReviewView } from "./reviewView.js";
export { runTableDialog } from "../tableDialog.js";
export { mountGlossaryPanel } from "./glossaryPanel.js";
export { createGlossaryHover, createGlossaryHoverSource, findGlossaryHoverMatch, type GlossaryHoverDeps } from "./glossaryHover.js";
export type { SymbolTableActions, SymbolTableSource } from "./symbolTableLinks.js";
export type { LibraryCitationDeps } from "./libraryCitation.js";
