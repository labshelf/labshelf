/** Reads the helper's AI key record messages strictly: a record holds only provider, app and date, so no field can carry a key. */
// CONTRACT: documents/contracts/helper.md#messages

import { AI_PROVIDER_KINDS, type AiApp, type AiKeyRecord, type AiKeyRecords, type AiProviderKind } from "../ai/aiSettings.js";
import { isRecord } from "../guards/index.js";
import { MAX_AI_KEY_RECORDS, type ToHelperMessage, type ToPageMessage } from "./helperMessages.js";
import { FieldError } from "./fieldError.js";

type Body = Record<string, unknown>;
type Envelope = { v: number; id: string };

const APPS: readonly AiApp[] = ["vscode", "browser"];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RECORD_FIELDS = new Set(["provider", "app", "addedOn"]);
const MESSAGE_FIELDS = new Set(["v", "id", "type", "records", "hidden"]);

const invalid = (reason: string): FieldError => new FieldError("invalid-field", reason);

function onlyFields(value: Body, allowed: ReadonlySet<string>, at: string): void {
  const extra = Object.keys(value).find((key) => !allowed.has(key));
  if (extra !== undefined) { throw invalid(`${at} has the unknown field ${extra}`); }
}

function provider(value: unknown, at: string): AiProviderKind {
  const kind = AI_PROVIDER_KINDS.find((entry) => entry === value);
  if (!kind) { throw invalid(`${at} is not one of ${AI_PROVIDER_KINDS.join(", ")}`); }
  return kind;
}

function record(value: unknown, at: string): AiKeyRecord {
  if (!isRecord(value)) { throw invalid(`${at} is not an object`); }
  onlyFields(value, RECORD_FIELDS, at);
  const app = APPS.find((entry) => entry === value["app"]);
  if (!app) { throw invalid(`${at}.app is not one of ${APPS.join(", ")}`); }
  const addedOn = value["addedOn"];
  if (typeof addedOn !== "string" || !ISO_DATE.test(addedOn)) { throw invalid(`${at}.addedOn is not a YYYY-MM-DD date`); }
  return { provider: provider(value["provider"], `${at}.provider`), app, addedOn };
}

function hidden(value: unknown): NonNullable<AiKeyRecords["hidden"]> {
  if (!isRecord(value)) { throw invalid("hidden is not an object"); }
  onlyFields(value, new Set(APPS), "hidden");
  const out: NonNullable<AiKeyRecords["hidden"]> = {};
  for (const app of APPS) {
    const list = value[app];
    if (list === undefined) { continue; }
    if (!Array.isArray(list) || list.length > AI_PROVIDER_KINDS.length) { throw invalid(`hidden.${app} is not a list of providers`); }
    out[app] = list.map((entry, index) => provider(entry, `hidden.${app}[${index}]`));
  }
  return out;
}

/** The records file a message carries; any field beyond provider, app and addedOn (and hidden's provider lists) is refused. */
export function readAiKeyRecordsBody(body: Body): AiKeyRecords {
  onlyFields(body, MESSAGE_FIELDS, "message");
  const list = body["records"];
  if (!Array.isArray(list)) { throw invalid("records is not an array"); }
  if (list.length > MAX_AI_KEY_RECORDS) { throw new FieldError("limit", `records has more than ${MAX_AI_KEY_RECORDS} entries`); }
  const records = list.map((entry, index) => record(entry, `records[${index}]`));
  return { records, ...(body["hidden"] === undefined ? {} : { hidden: hidden(body["hidden"]) }) };
}

export const AI_KEY_RECORD_REQUEST_READERS: { [T in "aiKeyRecordsRead" | "aiKeyRecordsWrite"]: (body: Body, envelope: Envelope) => Extract<ToHelperMessage, { type: T }> } = {
  aiKeyRecordsRead: (_body, envelope) => ({ ...envelope, type: "aiKeyRecordsRead" }),
  aiKeyRecordsWrite: (body, envelope) => ({ ...envelope, type: "aiKeyRecordsWrite", ...readAiKeyRecordsBody(body) }),
};

export const AI_KEY_RECORD_REPLY_READERS: { aiKeyRecords: (body: Body, envelope: Envelope) => Extract<ToPageMessage, { type: "aiKeyRecords" }> } = {
  aiKeyRecords: (body, envelope) => ({ ...envelope, type: "aiKeyRecords", ...readAiKeyRecordsBody(body) }),
};
