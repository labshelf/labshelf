/** Exports sharing: paper-folder and deck share links (the link and manifest format, building, uploading, opening, revoking and importing), the sharing host dialogs call and the channel that carries it, and the shared-project workflows with the ports apps implement for them. */
export { formatShareImportUri, formatShareLink, parseShareLink, resolveShareLink, SHARE_IMPORT_PATH, SHARE_LINK_KEY_BYTES, SHARE_PAGE_ORIGIN, SHARE_PAGE_PATH, VSCODE_EXTENSION_ID } from "./shareLink.js";
export type { ShareLink, ShareLinkError, ShareLinkParts, ShareLinkResult } from "./shareLink.js";
export { decodeShareManifest, extractSharedMetadata, SHARE_MANIFEST_VERSION, BLOB_OVERHEAD_BYTES, openShareBlob, openShareManifest, sealShareBlob, sealShareManifest } from "./shareCrypto.js";
export type { ShareManifest, SharedPaper, SharedPaperMetadata, SharedPdf, SharedPdfPart, SealedShareBlob } from "./shareCrypto.js";
export { ShareRequestError, createWorkerShareBackend, createWorkerShareReader, resolveRelayBackend } from "./shareBackend.js";
export type { ShareBackend, ShareReader, WorkerShareBackendOptions, WorkerShareReaderOptions } from "./shareBackend.js";
export { buildShare, loadShareRegistry, deriveShareLinkOfEntry, updateShareRegistry, uploadShare, openShare, removeShare } from "./shareFlows.js";
export type {
  BuildShareInput, BuiltShare, SharePaperInput, SharePartLimits, StoredShareBlob, ShareEntry, ShareRegistry, ShareRegistryStore, UploadShareOptions,
  LoadPdfError, LoadPdfResult, OpenedShare, OpenShareError, OpenShareResult, RevokeShareOptions,
} from "./shareFlows.js";
export { buildDeckShare, decodeDeckShareManifest, openAnyShare, openDeckManifest, sealDeckManifest, uploadDeckShare } from "./deckShare.js";
export type { BuiltDeckShare, DeckShareManifest, OpenedAnyShare } from "./deckShare.js";
export { deckTitleOf, findDeckShareLink, insertShareQr, newestDeckLink } from "./deckQr.js";
export type { ShareQrInsert } from "./deckQr.js";
export { importSharedPapers, importShareLink } from "./shareImport.js";
export type { ImportSharedPapersOptions, SharedImportOutcome, ImportShareLinkOptions, ImportShareLinkResult } from "./shareImport.js";
export {
  listPapersInFolder, listShareableFolders, createSharePaperInputs, createShareLink,
  describeCopiedShareLink, OPEN_SHARE_FAILURE, describeRefusedShareLink, describeRevokeShareOutcome, describeRevokeShareNotice, SHARE_STAGE_TEXT,
  describeShareFailure, describeLeftOut, describeSharedImport, describeShareRightsNotice, LIVE_SHARE_FOOTNOTE, SHARING_GUIDE_URL,
} from "./folderShare.js";
export type { FolderShareSources, ShareableFolder, CreateShareLinkOptions, ShareFolderStage, ShareNoticeText } from "./folderShare.js";
export type {
  ContactView, InvitationView, InviteByEmailResult, ShareLinkImportResult, JoinProjectResult, ProjectShareState, ShareLinkView, ShareFolderResult, ShareProjectResult, ShareFolder, ShareHost, ShareOffers, ShareProgress, ShareProject,
} from "./libraryShareHost.js";
export { isShareMessage, parseShareCall, parseShareReply, createShareClient, serveShare, type ShareClient } from "./libraryShareMessages.js";
export type { ShareArgs, ShareCall, ShareDialogRequest, ShareOp, ShareReply } from "./libraryShareMessages.js";
export {
  createFolderShareLinkOps, createProjectShareOps, createShareHost, deriveConnectionProblem, deriveProjectName, createStoreFailureNotices, createOfflineConflictNotices,
  type FolderShareLinkDeps, type FolderShareLinkOps, type ProjectShareDeps, type ProjectShareOps, type ShareHostDeps, type NoticePlace,
} from "./projectShare.js";
export {
  joinShare, startShare, checkInvite, joinInvite, joinSharedProject, leaveSharedProject, startProjectShare, startPlaceShare, projectPlace,
  type SharePlace, type JoinedProject, type JoinShareRequest, type StartShareRequest, type CheckedInvite, type JoinOutcome, type ShareOutcome, type ShareRequest,
} from "./projectShareFlows.js";
export {
  createSpaceShareOps, joinSpaceShareFile, leaveSharedSpace, spacePlace, startSpaceShare, startSpaceShareFile,
  type JoinSpaceShareRequest, type SpaceShareOps, type StartSpaceShareRequest,
} from "./spaceShareFlows.js";
export {
  attachSpaceShare, downloadSpacePapers,
  type DownloadSpacePapersOutcome, type DownloadSpacePapersRequest, type SpaceShareDeps,
} from "./spaceShareSync.js";
export {
  readCurrentInvite, offerOwnRelay, offerOwnRelayToShares, removeOwnRelayOffer, removeOwnRelayOfferFromShares, createShareResumer, isSharedProject, ShareOpenInAnotherTabError,
  type OwnRelayOffer, type ResumeReports, type ShareResumer, type SharedProject, type SharedProjectCatalog, type SharedSpaceCatalog, type SharedSpaceEntry, type ShareKeyStore, type ShareConnections, type ShareFlowPorts, type StoredInvite,
} from "./sharedProjects.js";
export type { Contact, ContactsStore } from "../collab/index.js";
export { createInvitations, INVITATION_NOT_FOUND, isContact, isEmailPin, isIdentityJwk, type EmailPin, type InvitationPorts, type Invitations, type InviteByEmailRequest } from "./invitations.js";
export {
  createDirectoryClient, DirectoryError, DIRECTORY_URL,
  type DirectoryClient, type DirectoryClientOptions, type DirectoryErrorReason, type DirectoryKeys, type DirectoryRegistration,
} from "./directoryClient.js";
export { createSpacePresencePort, type SpacePresenceOptions, type SpacePresencePort } from "./spacePresence.js";
