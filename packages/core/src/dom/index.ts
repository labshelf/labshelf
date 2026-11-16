/** Exports the @labshelf/core/dom entry point: code that needs the DOM, for VS Code webviews and browser pages, with the new-deck template gallery. */
export * from "../reader/dom/index.js";
// The region crop of the equation tool, which the library page also uses to render a paper's objects for "From paper…".
export { pageRectToPdfRegion, renderRegionPng, type PdfPageLike } from "../reader/dom/equationCrop.js";
export * from "../ui/dom/index.js";
export * from "../libraryUi/dom/index.js";
export * from "../templates/dom/index.js";
export * from "../writing/search/dom/index.js";
export * from "../writing/history/dom/index.js";
export * from "../writing/allProjects/dom/index.js";
export * from "../collab/dom/index.js";
export * from "../share/dom/index.js";
export * from "../spaces/dom/index.js";
export * from "../projectChat/dom/index.js";
export * from "../account/dom/index.js";
export * from "../settingsTab/dom/index.js";
export * from "../qmd/dom/index.js";
export * from "../writing/dom/sourceEditor/index.js";
export { mountDeckTemplateGallery, type DeckTemplateGalleryOptions } from "../decks/dom/index.js";
