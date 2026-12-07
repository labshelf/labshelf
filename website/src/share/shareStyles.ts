// Adds core's styles to the share page: the library UI's sheets on the folder view, the reader's on a paper.
import baseCss from "@labshelf/core/styles/base.css";
import citationMapCss from "@labshelf/core/styles/library-citation-map.css";
import detailCss from "@labshelf/core/styles/library-detail.css";
import listCss from "@labshelf/core/styles/library-list.css";
import tabsCss from "@labshelf/core/styles/library-tabs.css";
import libraryUiCss from "@labshelf/core/styles/library-ui.css";
import readerCss from "@labshelf/core/styles/reader.css";
import toastCss from "@labshelf/core/styles/toast.css";
import codeThemesCss from "@labshelf/core/styles/code-themes.css";
import tokensCss from "@labshelf/core/styles/tokens.css";

export type ShareView = "library" | "reader";

// Each sheet arrives with its @imports inlined (the css-text plugin in build/build.mjs).
const SHEETS: Record<ShareView, string[]> = {
  library: [tokensCss, codeThemesCss, baseCss, toastCss, libraryUiCss, listCss, detailCss, tabsCss, citationMapCss],
  reader: [tokensCss, codeThemesCss, baseCss, toastCss, readerCss],
};

/**
 * Adopts core's sheets as one constructed sheet: the site's CSP (style-src 'self') refuses an injected <style> element. Adopted sheets
 * cascade after the document's, so core still follows pdf.js' viewer sheet (which reader.css overrides); the page's own layout sheet,
 * which must come after core, is copied into a second adopted sheet and its link disabled.
 */
export function installShareStyles(view: ShareView): void {
  const core = new CSSStyleSheet();
  core.replaceSync(SHEETS[view].join("\n"));
  const sheets = [core];
  const layout = (document.getElementById("share-layout") as HTMLLinkElement | null)?.sheet;
  if (layout) {
    const copy = new CSSStyleSheet();
    copy.replaceSync(Array.from(layout.cssRules, (rule) => rule.cssText).join("\n"));
    layout.disabled = true;
    sheets.push(copy);
  }
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, ...sheets];
}
