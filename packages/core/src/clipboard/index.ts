/** LabShelf's clipboard flavours: the private payload a copy writes beside text/html and text/plain, and how a paste reads it. */
export { CLIP_HTML_ATTRIBUTE, CLIP_MIME, parseClip, readClip, serializeClip, writeClipFlavours } from "./payload.js";
export type { ClipboardDataLike, ClipBox, ClipFlavours, ClipItem, ClipPaper, LabshelfClip } from "./payload.js";
