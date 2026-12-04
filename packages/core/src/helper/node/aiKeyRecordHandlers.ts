// Answers the socket's AI key record messages over the machine's records file (deviceAiKeyRecordsPath): aiKeyRecordsRead replies the file
// normalized, aiKeyRecordsWrite replaces it atomically and replies what it stored. The file holds provider, app and date only, never a key.
// CONTRACT: documents/contracts/helper.md#messages
import { promises as fs } from "node:fs";

import { normalizeAiKeyRecords, type AiKeyRecords } from "../../ai/aiSettings.js";
import { formatError } from "../../errors/index.js";
import { deviceAiKeyRecordsPath } from "../../library/node/layout.js";
import { writeFileAtomic } from "../../library/node/fileSystem.js";
import type { ILogger } from "../../ports/index.js";
import { PROTOCOL_VERSION } from "../helperMessages.js";
import type { HelperHandler } from "./helperHandlers.js";

const MODULE = "helper-ai-key-records";

export interface AiKeyRecordHandlerDeps {
  /** The records file; the device state folder's by default. */
  file?: string;
  logger: ILogger;
}

/** The records file's content; a missing or unreadable file reads as no records. */
export async function readAiKeyRecordsFile(file: string): Promise<AiKeyRecords> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") { return { records: [] }; }
    throw error;
  }
  try {
    return normalizeAiKeyRecords(JSON.parse(text));
  } catch {
    return { records: [] };
  }
}

/** aiKeyRecordsRead and aiKeyRecordsWrite over one records file. */
export function createAiKeyRecordHandlers(deps: AiKeyRecordHandlerDeps): Record<"aiKeyRecordsRead" | "aiKeyRecordsWrite", HelperHandler> {
  const file = deps.file ?? deviceAiKeyRecordsPath();
  const answer = async (id: string, send: Parameters<HelperHandler>[1], task: () => Promise<AiKeyRecords>): Promise<void> => {
    try {
      const { records, hidden } = await task();
      send({ v: PROTOCOL_VERSION, id, type: "aiKeyRecords", records, ...(hidden ? { hidden } : {}) });
    } catch (error) {
      await deps.logger.error(MODULE, error, { id });
      send({ v: PROTOCOL_VERSION, id, type: "error", code: "ai-key-records-failed", message: formatError(error) });
    }
  };
  return {
    aiKeyRecordsRead: async (message, send) => {
      if (message.type !== "aiKeyRecordsRead") { throw new Error(`aiKeyRecordsRead handler received ${message.type}`); }
      await answer(message.id, send, () => readAiKeyRecordsFile(file));
    },
    aiKeyRecordsWrite: async (message, send) => {
      if (message.type !== "aiKeyRecordsWrite") { throw new Error(`aiKeyRecordsWrite handler received ${message.type}`); }
      // The parser let only provider, app and date through; normalizing again keeps the file in the shape every reader expects.
      const next = normalizeAiKeyRecords({ records: message.records, hidden: message.hidden });
      await answer(message.id, send, async () => {
        await writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`, undefined, 0o600);
        return readAiKeyRecordsFile(file);
      });
    },
  };
}
