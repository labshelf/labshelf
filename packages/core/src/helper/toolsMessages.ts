/** Reads the two messages that carry the Tools settings across the helper socket: `toolsRequest` wraps one `tools.*` message of the Settings page, `toolsReply` one the host sends back. */
// CONTRACT: documents/contracts/helper.md#messages
// The inner message is checked only for its shape (an object whose `type` starts with `tools.`, under a size cap), so a new tools.* message needs no helper protocol change;
// the tools port on each side ignores a type it does not know.

import { isRecord } from "../guards/index.js";
import type { HostToTools, ToolsToHost } from "../tools/toolsModel.js";
import { MAX_TOOLS_MESSAGE_BYTES, type ToHelperMessage, type ToPageMessage } from "./helperMessages.js";
import { FieldError } from "./fieldError.js";

type Body = Record<string, unknown>;
type Envelope = { v: number; id: string };

const TOOLS_TYPE = /^tools\.[A-Za-z]{1,40}$/;

/** The wrapped message as is, after checking it is a tools.* object no larger than MAX_TOOLS_MESSAGE_BYTES. */
function readToolsMessage(body: Body): Body & { type: string } {
  const inner = body["message"];
  if (!isRecord(inner)) { throw new FieldError("invalid-field", "message is not an object"); }
  const type = inner["type"];
  if (typeof type !== "string" || !TOOLS_TYPE.test(type)) { throw new FieldError("invalid-field", "message.type is not a tools.* type"); }
  // Both sides send JSON, so its length in UTF-8 is what the socket carries.
  if (new TextEncoder().encode(JSON.stringify(inner)).length > MAX_TOOLS_MESSAGE_BYTES) { throw new FieldError("limit", `message is larger than ${MAX_TOOLS_MESSAGE_BYTES} bytes`); }
  return inner as Body & { type: string };
}

// TRAP: the casts trust the shape the Tools port reads; the port drops a type it does not know and the helper guards every call (toolsHandlers.ts).
export const TOOLS_REQUEST_READERS: { toolsRequest: (body: Body, envelope: Envelope) => Extract<ToHelperMessage, { type: "toolsRequest" }> } = {
  toolsRequest: (body, envelope) => ({ ...envelope, type: "toolsRequest", message: readToolsMessage(body) as unknown as ToolsToHost }),
};

export const TOOLS_REPLY_READERS: { toolsReply: (body: Body, envelope: Envelope) => Extract<ToPageMessage, { type: "toolsReply" }> } = {
  toolsReply: (body, envelope) => ({ ...envelope, type: "toolsReply", message: readToolsMessage(body) as unknown as HostToTools }),
};
