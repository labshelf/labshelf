// Exports the pages and icons the host draws natively: the webview tab icon, the baked mark files for trees and the HTML shells of webview pages.
export { createTabIcon, createArcIcons, type ArcIcon } from "./icons.js";
export { renderBundleMissingHtml, hasBundleFile, webviewChunksDir } from "./bundleMissing.js";
export { renderHtmlShell } from "./htmlShell.js";
export { cspImageSource } from "./cspImages.js";
export { renderDeckHtmlShell } from "./deckHtmlShell.js";
export { announceExported } from "./exportedNotice.js";
export { resolveSideChatView, toggleSideChatView, type SideChatBundle } from "./sideChatView.js";
