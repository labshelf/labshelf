/** Declares the site socket's constants and reads its messages strictly: siteHello, pairRequest, siteAuth and unpair from the labshelf.org page, and their replies. */
// CONTRACT: documents/contracts/helper.md#transport

import type { ToHelperMessage, ToPageMessage } from "./helperMessages.js";
import { FieldError } from "./fieldError.js";

/** The site server's fixed port first, then its fallbacks; the page probes them in this order. */
export const SITE_PORTS: readonly number[] = [27183, 27184, 27185, 27186, 27187, 27188, 27189, 27190];
/** The only origin allowed by default; a dev origin is added by the Helper's --dev-origin flag. */
export const SITE_ORIGIN = "https://labshelf.org";
/** The close code of a failed siteAuth. */
export const SITE_AUTH_FAILED_CLOSE = 4401;
/** The longest browser label a pairRequest may carry. */
export const MAX_PAIR_LABEL_LENGTH = 64;
/** More pair attempts than this within PAIR_WINDOW_MS are refused without a dialog. */
export const MAX_PAIR_ATTEMPTS = 5;
export const PAIR_WINDOW_MS = 60_000;
const PAIR_FAILURES = ["refused", "busy", "rate_limited"] as const;
type PairFailure = (typeof PAIR_FAILURES)[number];
/** The result of a pairRequest: the secret is shown once, only its SHA-256 is kept. */
export type PairResult = { ok: true; pairingId: string; secret: string } | { ok: false; reason: PairFailure };

/** 32 random bytes in base64url without padding. */
const SITE_SECRET = /^[A-Za-z0-9_-]{43}$/;
const PAIRING_ID = /^[A-Za-z0-9_-]{1,64}$/;
const hasControl = (text: string): boolean => [...text].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f);

const SITE_REQUEST_TYPES = ["siteHello", "pairRequest", "siteAuth", "unpair"] as const;
export type SiteRequestType = (typeof SITE_REQUEST_TYPES)[number];
export type SiteRequest = Extract<ToHelperMessage, { type: SiteRequestType }>;

type Body = Record<string, unknown>;
type Envelope = { v: number; id: string };

/** The invalid-field error of a strict reader. */
export const invalid = (reason: string): FieldError => new FieldError("invalid-field", reason);

/** Refuses a body holding any key besides the envelope's and `fields`; the site socket's readers are strict. */
export function onlyFields(body: Body, fields: readonly string[]): void {
  const extra = Object.keys(body).find((key) => key !== "v" && key !== "id" && key !== "type" && !fields.includes(key));
  if (extra !== undefined) { throw invalid(`unknown field ${extra}`); }
}

function matching(body: Body, key: string, pattern: RegExp, what: string): string {
  const value = body[key];
  if (typeof value !== "string" || !pattern.test(value)) { throw invalid(`${key} is not ${what}`); }
  return value;
}

function readLabel(body: Body): string {
  const label = body["label"];
  if (typeof label !== "string" || label.trim() === "" || label.length > MAX_PAIR_LABEL_LENGTH || hasControl(label)) {
    throw invalid(`label is not 1 to ${MAX_PAIR_LABEL_LENGTH} printable characters`);
  }
  return label;
}

const readPairingId = (body: Body): string => matching(body, "pairingId", PAIRING_ID, "a pairing id");
const readSecret = (body: Body): string => matching(body, "secret", SITE_SECRET, "43 base64url characters");

function readPairResult(body: Body): PairResult {
  if (body["ok"] === true) {
    onlyFields(body, ["ok", "pairingId", "secret"]);
    return { ok: true, pairingId: readPairingId(body), secret: readSecret(body) };
  }
  if (body["ok"] !== false) { throw invalid("ok is not a boolean"); }
  onlyFields(body, ["ok", "reason"]);
  const reason = PAIR_FAILURES.find((entry) => entry === body["reason"]);
  if (!reason) { throw invalid(`reason is not one of ${PAIR_FAILURES.join(", ")}`); }
  return { ok: false, reason };
}

function readText(body: Body, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || value === "" || value.length > 64 || hasControl(value)) { throw invalid(`${key} is not 1 to 64 printable characters`); }
  return value;
}

export const SITE_REQUEST_READERS: { [T in SiteRequestType]: (body: Body, envelope: Envelope) => Extract<ToHelperMessage, { type: T }> } = {
  siteHello: (body, envelope) => { onlyFields(body, []); return { ...envelope, type: "siteHello" }; },
  pairRequest: (body, envelope) => { onlyFields(body, ["label"]); return { ...envelope, type: "pairRequest", label: readLabel(body) }; },
  siteAuth: (body, envelope) => {
    onlyFields(body, ["pairingId", "secret"]);
    return { ...envelope, type: "siteAuth", pairingId: readPairingId(body), secret: readSecret(body) };
  },
  unpair: (body, envelope) => { onlyFields(body, []); return { ...envelope, type: "unpair" }; },
};

type SiteReplyType = "siteHelloReply" | "pairResult" | "siteAuthResult";

export const SITE_REPLY_READERS: { [T in SiteReplyType]: (body: Body, envelope: Envelope) => Extract<ToPageMessage, { type: T }> } = {
  siteHelloReply: (body, envelope) => {
    onlyFields(body, ["helperId", "version"]);
    return { ...envelope, type: "siteHelloReply", helperId: readText(body, "helperId"), version: readText(body, "version") };
  },
  pairResult: (body, envelope) => ({ ...envelope, type: "pairResult", ...readPairResult(body) }),
  siteAuthResult: (body, envelope) => {
    onlyFields(body, ["ok"]);
    if (body["ok"] !== true) { throw invalid("ok is not true"); }
    return { ...envelope, type: "siteAuthResult", ok: true };
  },
};

/** Whether a parsed message is one the site socket answers itself rather than passing to the answerer. */
export function isSiteRequest(message: ToHelperMessage): message is SiteRequest {
  return (SITE_REQUEST_TYPES as readonly string[]).includes(message.type);
}
