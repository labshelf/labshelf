/** Checks what the source viewer page sends. The page shows text from outside, so a message with a wrong or unknown field is refused as a whole. */
import { isNonBlankString, isRecord, isString } from "../../guards/index.js";
import { parseUrl } from "../../url/index.js";
import { assertAnchorPath } from "../anchors/anchorAttribute.js";
import type { LineRange } from "../anchors/index.js";
import type { ViewerPlace, ViewerToHost } from "./protocol.js";

export const VIEWER_LIMITS = { id: 200, path: 4096, url: 4096, body: 200_000, notes: 5000, line: 999_999_999 } as const;

type Check = (value: unknown) => boolean;

const isId: Check = (value) => isNonBlankString(value) && value.length <= VIEWER_LIMITS.id;
const isBody: Check = (value) => isString(value) && value.length <= VIEWER_LIMITS.body;
const isUrl: Check = (value) => isString(value) && value.length <= VIEWER_LIMITS.url && /^https?:$/.test(parseUrl(value)?.protocol ?? "");
const isLine = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= VIEWER_LIMITS.line;

const isPath: Check = (value) => {
  if (!isString(value) || value.length > VIEWER_LIMITS.path) { return false; }
  try {
    assertAnchorPath(value);
    return true;
  } catch {
    // The reason is for the writer of an anchor; here the message is only refused.
    return false;
  }
};

function hasShape(value: unknown, fields: Readonly<Record<string, Check>>): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).every((key) => Object.hasOwn(fields, key))
    && Object.entries(fields).every(([key, check]) => Object.hasOwn(value, key) && check(value[key]));
}

const isLines = (value: unknown): value is LineRange => hasShape(value, { start: isLine, end: isLine }) && (value.end as number) >= (value.start as number);
const isPlace = (value: unknown): value is ViewerPlace => hasShape(value, { path: isPath, lines: isLines });

/** A note is brought to one place at a time, so a repeated note is refused too. */
const isBringList: Check = (value) => Array.isArray(value) && value.length > 0 && value.length <= VIEWER_LIMITS.notes
  && value.every((entry) => hasShape(entry, { noteId: isId, to: isPlace })) && new Set(value.map((entry: { noteId?: unknown }) => entry.noteId)).size === value.length;

const FIELDS: Readonly<Record<ViewerToHost["type"], Readonly<Record<string, Check>>>> = {
  ready: {},
  "file.read": { requestId: isId, path: isPath },
  "note.add": { requestId: isId, path: isPath, lines: isLines, body: isBody },
  "note.edit": { requestId: isId, noteId: isId, body: isBody },
  "note.delete": { requestId: isId, noteId: isId },
  "citation.copy": { requestId: isId, path: isPath, lines: isLines },
  "commit.copy": { requestId: isId },
  "snapshot.fetch": { requestId: isId },
  "update.check": { requestId: isId },
  "version.open": { id: isId },
  "link.open": { url: isUrl },
  "bring.plan": { requestId: isId, fromId: isId },
  "bring.apply": { requestId: isId, fromId: isId, notes: isBringList },
};

/** @returns undefined for anything that is not exactly one of the page's messages */
export function parseViewerMessage(raw: unknown): ViewerToHost | undefined {
  if (!isRecord(raw) || !isString(raw.type) || !Object.hasOwn(FIELDS, raw.type)) { return undefined; }
  const fields = FIELDS[raw.type as ViewerToHost["type"]];
  return hasShape(raw, { ...fields, type: isString }) ? raw as unknown as ViewerToHost : undefined;
}
