// POST /api/relay/repair (documents/contracts/directory.md#endpoints): turns the caller's own relay's workers.dev address back on through the Cloudflare API, which the page cannot call (no CORS header).
import { CloudflareApiError, createCloudflareClient, repairRelayAddress, type ILogger } from "@labshelf/core";

import {
  bumpCounter, callerEmail, emailKey, errorResponse, findRow, hour, json, LIMITS, readCounter, Refusal,
  type DirectoryDeps, type DirectoryEnv,
} from "./common";

/** SECURITY: the Worker logs nothing of this call; the Cloudflare client's own lines would carry only method, path and status, and are dropped too. */
const SILENT: ILogger = { log: async () => undefined, error: async () => undefined } as unknown as ILogger;

/**
 * Answers {state} for the caller's own registered relay: "reEnabled", "enabled", "missing" or "notOwned" from the repair, or "forbidden"
 * when the token cannot administer Workers (the /open/ handoff token). Only the state goes back, never an account id or name.
 */
export async function relayRepair(request: Request, env: DirectoryEnv, deps: DirectoryDeps, now: number): Promise<Response> {
  try {
    const key = await emailKey(env, await callerEmail(request, deps));
    const counterKey = `repair:${key}`;
    if ((await readCounter(env.DB, counterKey, hour(now))).count >= LIMITS.repairPerHour) { throw new Refusal("rate_limited"); }
    await bumpCounter(env.DB, counterKey, hour(now));
    const row = await findRow(env.DB, key);
    if (!row) { throw new Refusal("not_found"); }
    // callerEmail accepted the header, so it is a well-formed bearer.
    const token = /^Bearer\s+(\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
    const client = createCloudflareClient({ token, fetch: deps.fetch, logger: SILENT });
    try {
      // The relay URL is the caller's own registered one, so no other Worker is ever touched.
      return json({ state: (await repairRelayAddress(client, row.inboxUrl)).kind });
    } catch (error) {
      if (error instanceof CloudflareApiError && (error.status === 401 || error.status === 403)) { return json({ state: "forbidden" }); }
      throw new Refusal("unavailable");
    }
  } catch (error) {
    return errorResponse(error);
  }
}
