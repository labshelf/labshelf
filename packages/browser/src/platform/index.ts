// Exports the browser platform access the extension's modules share: the WebExtension API, the logger, the runtime messages,
// the settings, the secret store, the theme, the deck calibration store and the all-sites grant.
export { bx, sendRuntime, downloadBytes, downloadTextFile, openBlobTab, connectBrowserNative, watchVisibility } from "./bx";
export { hasSiteAccess, requestSiteAccess, onSiteAccessChanged, isFixedApiUrl } from "./siteAccess";
export { createStorageCalibrationStore } from "./deckCalibration";
export { extensionPdfAssets, createPdfWorker, pdfjsAssetUrl } from "./pdfjsAssets";
export { createBrowserLogger, StorageRingLogSink } from "./logging";
export { AI_SETTINGS_STORAGE_KEY, readAiKeyRecords, readAiSettings, todayIso, updateAiKeyRecords, writeAiSettings } from "./aiSettings";
export { createAiCredentialStore, readSettings, updateSettings, type ExtensionSettings, type SidebarSections } from "./settings";
export { createPlainSecretStore, createSecretStore, type SecretStore, type StorageAreaLike } from "./secretStore";
export { applyTheme, readThemePref, onThemeChange, setThemePref } from "./theme";
export type {
  CopyRequestReply, AttachPdfReply, DraftView, FolderOption, FoldersReply,
  LibraryChangedEvent, ReaderThemesChangedEvent, LibraryReference, LibraryFindReply, LibraryFindItem, PdfOfferView, FindPdfReply, RuntimeMessage,
  RuntimeResponse, WriteOutcome, WrittenPaperReply, SearchHit, BrowserTab,
} from "./messages";
