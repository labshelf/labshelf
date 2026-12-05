// Validates untrusted messages from the reader and the links a PDF asks the host to open.
import { isAnnotationColor } from "../../model/index.js";
import { checkPreviewRequest, type PreviewRequest } from "./previewProtocol.js";
import { isNonEmptyString, isNumber, isRecord, isString } from "../../guards/index.js";
import { parseAnchor, readRequestParams } from "../../qmd/item/index.js";
import { isCellLanguage, isMathOp } from "../../qmd/compute/index.js";
import { isNoteFileRequest } from "../../qmd/index.js";
import { isPaperObjectsRequest } from "../../paperObjects/protocol.js";
import { isConsultOutbound } from "../../writing/protocol.js";
import { isCiteRequest } from "./citeProtocol.js";
import { GLOSSARY_KINDS } from "../../glossary/entry.js";
import type { PdfRegion } from "../geometry.js";
import type { WebviewToHost } from "./messages.js";
/** The largest equation crop, in decoded bytes, an `extractEquation` may carry. */
export const MAX_EQUATION_PNG_BYTES = 4 * 1024 * 1024;

function isPositiveInteger(value: unknown): boolean {
  return Number.isInteger(value) && (value as number) >= 1;
}


function isPdfRegion(raw: unknown): raw is PdfRegion {
  return isRecord(raw) && [raw["x0"], raw["x1"], raw["yTop"], raw["yBottom"]].every((v) => typeof v === "number" && Number.isFinite(v));
}

// True for padded base64 that decodes to at most MAX_EQUATION_PNG_BYTES; the size is computed from the length, and the alphabet check is a flat character class, so a huge string costs one pass.
function isPngWithinCap(raw: unknown): boolean {
  if (!isString(raw) || raw.length === 0 || raw.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw)) { return false; }
  const padding = raw.endsWith("==") ? 2 : raw.endsWith("=") ? 1 : 0;
  return (raw.length / 4) * 3 - padding <= MAX_EQUATION_PNG_BYTES;
}

// Validates the equation commands; null when `m` is not one of them.
function checkEquationMessage(m: Record<string, unknown>): boolean | null {
  switch (m["command"]) {
    case "extractEquation":
    case "retryEquation":
      return isNonEmptyString(m["requestId"]) && isPositiveInteger(m["pageNumber"]) && isPdfRegion(m["rect"])
        && isString(m["text"]) && isPngWithinCap(m["png"]);
    case "installPix2tex":
    case "addAiKey":
      return isNonEmptyString(m["requestId"]);
    default:
      return null;
  }
}

/** The longest strings a glossary command may carry. */
const GLOSSARY_TERM_MAX = 200;
const GLOSSARY_DEFINITION_MAX = 2000;
const GLOSSARY_QUOTE_MAX = 500;

const isStringUpTo = (value: unknown, max: number): boolean => isString(value) && value.length <= max;
const isTermText = (value: unknown): boolean => isNonEmptyString(value) && value.length <= GLOSSARY_TERM_MAX;
const isOptional = (value: unknown, check: (v: unknown) => boolean): boolean => value === undefined || check(value);

// Validates the glossary commands; null when `m` is not one of them.
function checkGlossaryMessage(m: Record<string, unknown>): boolean | null {
  switch (m["command"]) {
    case "glossaryAdd":
      return isTermText(m["term"]) && isStringUpTo(m["definition"], GLOSSARY_DEFINITION_MAX)
        && isOptional(m["symbol"], (v) => isStringUpTo(v, GLOSSARY_TERM_MAX))
        && isOptional(m["kind"], (v) => (GLOSSARY_KINDS as readonly unknown[]).includes(v))
        && isOptional(m["page"], isPositiveInteger)
        && isOptional(m["quote"], (v) => isStringUpTo(v, GLOSSARY_QUOTE_MAX));
    case "glossaryEdit":
      return isNonEmptyString(m["termId"]) && isTermText(m["term"]) && isStringUpTo(m["definition"], GLOSSARY_DEFINITION_MAX)
        && isOptional(m["symbol"], (v) => isStringUpTo(v, GLOSSARY_TERM_MAX));
    case "glossaryHide":
      return isNonEmptyString(m["termId"]);
    case "glossaryRegenerate":
    case "glossaryRefine":
      return true;
    case "glossarySummarize":
      return isTermText(m["term"]);
    default:
      return null;
  }
}

// An empty anchor is valid (an unanchored note); a non-empty one must be in a known form.
function isKnownAnchor(value: unknown): boolean {
  return isString(value) && parseAnchor(value).kind !== "unknown";
}

// Validates the note and cell commands; null when `m` is not one of them.
function checkNoteMessage(m: Record<string, unknown>): boolean | null {
  switch (m["command"]) {
    case "addNote":
      return isString(m["body"]) && isKnownAnchor(m["anchor"]);
    case "editNote":
      return isNonEmptyString(m["id"]) && isString(m["body"]);
    case "moveNote":
      return isNonEmptyString(m["id"]) && isKnownAnchor(m["anchor"]);
    case "removeNote":
      return isNonEmptyString(m["id"]);
    case "colorNote":
      return isNonEmptyString(m["id"]) && (m["color"] === "" || isAnnotationColor(m["color"]));
    case "runCell":
      return isNonEmptyString(m["itemId"]) && isNonEmptyString(m["label"]) && isNonEmptyString(m["code"])
        && isCellLanguage(m["language"]) && isNonEmptyString(m["requestId"])
        && (m["params"] === undefined || readRequestParams(m["params"]) !== undefined)
        && (m["preview"] === undefined || typeof m["preview"] === "boolean");
    case "restartCell":
      return isCellLanguage(m["language"]);
    case "cancelCell":
      return isNonEmptyString(m["requestId"]);
    case "installPython":
      return true;
    case "evalMath":
      return isNonEmptyString(m["requestId"]) && isNonEmptyString(m["itemId"]) && isMathOp(m["op"]) && isString(m["tex"]);
    case "noteFile":
      return isNoteFileRequest(m["request"]);
    case "paperObjects":
      return isPaperObjectsRequest(m["request"]);
    case "cite":
      return isNonEmptyString(m["requestId"]) && isCiteRequest(m["request"]);
    case "consult":
      return isConsultOutbound(m["message"]);
    default:
      return null;
  }
}

/**
 * Validates an untrusted webview message against the protocol; anything malformed is rejected so host handlers never see partial payloads.
 * @returns true when `raw` is a well-formed WebviewToHost message.
 */
export function isWebviewMessage(raw: unknown): raw is WebviewToHost {
  if (!isRecord(raw) || !isString(raw["command"])) { return false; }
  const m = raw;
  const preview = checkPreviewRequest(m) ?? checkNoteMessage(m) ?? checkEquationMessage(m) ?? checkGlossaryMessage(m);
  if (preview !== null) { return preview; }
  switch (m["command"] as Exclude<WebviewToHost, PreviewRequest>["command"]) {
    case "toggleDetails":
    case "ready-for-init":
      return true;
    case "ready":
      return isNumber(m["totalPages"]);
    case "perf":
      return isRecord(m["timeline"]);
    case "selectTheme":
      return isString(m["theme"]);
    case "saveCustomTheme": {
      const theme = m["theme"];
      return isRecord(theme) && isString(theme["name"]) && isString(theme["page"]) && isString(theme["ink"])
        && (theme["id"] === undefined || isString(theme["id"]));
    }
    case "deleteCustomTheme":
      return isNonEmptyString(m["id"]);
    case "setViewMode":
      return isString(m["scroll"]) && isString(m["spread"]);
    case "createAnnotation":
      return m["type"] === "highlight"
        && isNumber(m["pageNumber"]) && isString(m["content"])
        && (m["style"] === undefined || m["style"] === "underline");
    case "deleteAnnotation":
      return isString(m["id"]) && m["id"].length > 0;
    case "updateAnnotation":
      return isNonEmptyString(m["id"]) && (m["content"] !== undefined || m["color"] !== undefined)
        && (m["content"] === undefined || isNonEmptyString(m["content"])) && (m["color"] === undefined || isAnnotationColor(m["color"]));
    case "saveReadingState":
      return isRecord(m["state"]);
    case "copyWithCitation":
      return isString(m["text"]) && isNumber(m["pageNumber"]);
    case "copyCitation":
      return m["pageNumber"] === undefined || isPositiveInteger(m["pageNumber"]);
    case "copyText":
      return isString(m["text"]);
    case "exportAnnotations":
      return m["target"] === "clipboard" || m["target"] === "file";
    case "openExternalLink":
      return isString(m["url"]);
    default:
      return false;
  }
}

const EXTERNAL_SCHEMES = new Set(["http:", "https:", "mailto:"]);

/**
 * Accepts only web and mail links so a crafted PDF cannot make the host open file:, command: or vscode: URIs.
 * @returns true when the URL parses and uses an allowed scheme.
 */
export function isSafeExternalUrl(url: string): boolean {
  try {
    return EXTERNAL_SCHEMES.has(new URL(url).protocol);
  } catch {
    return false;
  }
}
