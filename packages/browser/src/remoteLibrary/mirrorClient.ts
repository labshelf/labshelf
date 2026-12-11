// The one Mirror client: finds the owner's Worker through the directory, opens a mirror session on it, reads the Mirror's index and
// files and sends the page's edits. Used by the app's Mirror location and by /open/; it imports only @labshelf/core.
import { bytesToBase64, createDirectoryClient, DirectoryError } from "@labshelf/core";

/**
 * `cloudPrimary` is the Mirror setting the session answered: the library lives only in the Mirror and the page may edit in batches.
 * `workerUrl` is the owner's relay Worker the session is open on. `unreachable` means the session request itself failed (no answer the page
 * can read, as when Cloudflare serves its own 1042 for a workers.dev address that is off); `relayUrl` is the address that did not answer.
 */
export type OpenState =
  | { kind: "ready"; client: RemoteLibraryClient; workerUrl: string; cloudPrimary: boolean }
  | { kind: "off" } | { kind: "other_account" } | { kind: "not_registered" }
  | { kind: "unreachable"; relayUrl: string }
  | { kind: "failed"; message: string }

/** One row of the Mirror's index; `hash` is the SHA-256 hex of the row's bytes. */
interface MirrorIndexRow { path: string; kind: string; hash: string; size: number; updated: number }

/** What an edit answers: the row's new hash, or a conflict with the hash the Mirror holds now. */
export type EditAnswer = { ok: true; hash: string } | { ok: false; conflict: true; hash: string };

/** One op of `POST /mirror/edit-batch`; `base` is the row hash the op expects (`""` for no row). A put's data is sent as base64. */
export type BatchOp =
  | { op: "put"; path: string; base: string; data: string | Uint8Array }
  | { op: "delete"; path: string; base: string }
  | { op: "move"; path: string; base: string; to: string };

/** The batch applied (one result per op, in order) or nothing applied: the first op whose base or destination did not match, and the hash there. */
export type BatchAnswer =
  | { ok: true; results: { op: BatchOp["op"]; path: string; hash: string; to?: string }[] }
  | { ok: false; conflict: true; path: string; hash: string };

/**
 * The Mirror as the page reads and edits it. INVARIANT: the client keeps the hash it last saw per path (from the index and every
 * accepted edit), so a caller passes `hashOf(path)` as the base of its next edit; a conflict leaves the kept hash as it was.
 */
export interface RemoteLibraryClient {
  /** The session's answer: the library lives only in the Mirror, which then takes edit batches. */
  readonly cloudPrimary: boolean;
  index(): Promise<MirrorIndexRow[]>;
  file(path: string): Promise<string>;
  bytes(path: string): Promise<Uint8Array>;
  /** The hash last seen for `path`; "" for a path the Mirror does not hold. */
  hashOf(path: string): string;
  write(path: string, data: string | Uint8Array, base: string): Promise<EditAnswer>;
  remove(path: string, base: string): Promise<EditAnswer>;
  /** Applies every op or none; only a cloud-primary Mirror takes it. Throws on any refusal other than a conflict. */
  editBatch(ops: readonly BatchOp[]): Promise<BatchAnswer>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const failed = (message: string): OpenState => ({ kind: "failed", message });
const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/");

async function readJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { return undefined; }
}

/** The text a refused edit throws; a conflict is answered, not thrown. */
function editRefusal(status: number, error: unknown, cloudPrimary: boolean): string {
  if (error === "notFound") { return "This file is no longer in the remote library. Reload to see the latest version."; }
  if (error === "forbidden") { return "This remote library is a copy of your computer's library. Open LabShelf on your computer to do it."; }
  if (error === "full") {
    return cloudPrimary ? "Your library in Cloudflare is full. Delete files you no longer need to make room."
      : "Your remote library is full. Open LabShelf on your computer to make room.";
  }
  if (error === "tooLarge") { return "This file is too large for the remote library."; }
  return `The Mirror refused the edit (${status}).`;
}

function createClient(relayUrl: string, session: string, doFetch: typeof fetch, cloudPrimary: boolean): RemoteLibraryClient {
  const base = relayUrl.replace(/\/+$/, "");
  const hashes = new Map<string, string>();
  const authorization = `Bearer ${session}`;
  const read = async (path: string): Promise<Response> => {
    const response = await doFetch(`${base}/mirror/file/${encodePath(path)}`, { method: "GET", headers: { authorization } });
    if (!response.ok) { throw new Error(`The Mirror refused the read (${response.status}).`); }
    return response;
  };
  const edit = async (method: "PUT" | "DELETE", path: string, baseHash: string, body?: string | Uint8Array): Promise<EditAnswer> => {
    const response = await doFetch(`${base}/mirror/edit/${encodePath(path)}`, {
      method, headers: { authorization, "x-labshelf-base": baseHash }, ...(body === undefined ? {} : { body: body as BodyInit }),
    });
    const answer = await readJson(response);
    const error = isRecord(answer) ? answer["error"] : undefined;
    const hash = isRecord(answer) && typeof answer["hash"] === "string" ? answer["hash"] : "";
    if (response.status === 409 && error === "conflict") { return { ok: false, conflict: true, hash }; }
    if (!response.ok) { throw new Error(editRefusal(response.status, error, cloudPrimary)); }
    const kept = method === "DELETE" ? "" : hash;
    hashes.set(path, kept);
    return { ok: true, hash: kept };
  };
  const batchOp = (op: BatchOp): Record<string, string> => op.op === "put"
    ? { op: "put", path: op.path, base: op.base, data: bytesToBase64(typeof op.data === "string" ? new TextEncoder().encode(op.data) : op.data) }
    : op.op === "move" ? { op: "move", path: op.path, base: op.base, to: op.to } : { op: "delete", path: op.path, base: op.base };
  const editBatch = async (ops: readonly BatchOp[]): Promise<BatchAnswer> => {
    const response = await doFetch(`${base}/mirror/edit-batch`, {
      method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify({ ops: ops.map(batchOp) }),
    });
    const answer = await readJson(response);
    const error = isRecord(answer) ? answer["error"] : undefined;
    if (response.status === 409 && error === "conflict" && isRecord(answer)) {
      return { ok: false, conflict: true, path: String(answer["path"] ?? ""), hash: typeof answer["hash"] === "string" ? answer["hash"] : "" };
    }
    if (!response.ok || !isRecord(answer) || !Array.isArray(answer["results"])) { throw new Error(editRefusal(response.status, error, cloudPrimary)); }
    const results = answer["results"].filter(isRecord).map((row) => ({
      op: String(row["op"]) as BatchOp["op"], path: String(row["path"]), hash: typeof row["hash"] === "string" ? row["hash"] : "",
      ...(typeof row["to"] === "string" ? { to: row["to"] } : {}),
    }));
    for (const result of results) {
      if (result.op === "move" && result.to !== undefined) { hashes.set(result.path, ""); hashes.set(result.to, result.hash); }
      else { hashes.set(result.path, result.op === "delete" ? "" : result.hash); }
    }
    return { ok: true, results };
  };
  return {
    cloudPrimary,
    editBatch,
    async index() {
      const response = await doFetch(`${base}/mirror/index`, { method: "GET", headers: { authorization } });
      if (!response.ok) { throw new Error(`The Mirror refused the read (${response.status}).`); }
      const answer = await readJson(response);
      const rows = Array.isArray(answer) ? answer : isRecord(answer) && Array.isArray(answer["rows"]) ? answer["rows"] : undefined;
      if (!rows) { throw new Error("The Mirror's index is not readable."); }
      const listed = rows.filter(isRecord).map((row) => ({
        path: String(row["path"]), kind: String(row["kind"]), hash: typeof row["hash"] === "string" ? row["hash"] : "",
        size: Number(row["size"]), updated: Number(row["updated"]),
      }));
      for (const row of listed) { hashes.set(row.path, row.hash); }
      return listed;
    },
    async file(path) { return (await read(path)).text(); },
    async bytes(path) { return new Uint8Array(await (await read(path)).arrayBuffer()); },
    hashOf: (path) => hashes.get(path) ?? "",
    write: (path, data, baseHash) => edit("PUT", path, baseHash, data),
    remove: (path, baseHash) => edit("DELETE", path, baseHash),
  };
}

export async function openRemoteLibrary(accessToken: string, deps: { fetch: typeof fetch }): Promise<OpenState> {
  let relayUrl: string | undefined;
  try {
    relayUrl = await createDirectoryClient({ accessToken: async () => accessToken, fetch: deps.fetch }).self();
  } catch (error) {
    return failed(error instanceof DirectoryError ? error.message : "The LabShelf directory cannot be reached right now.");
  }
  if (relayUrl === undefined) { return { kind: "not_registered" }; }
  let response: Response;
  try {
    response = await deps.fetch(`${relayUrl.replace(/\/+$/, "")}/mirror/session`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accessToken }),
    });
  } catch {
    return { kind: "unreachable", relayUrl };
  }
  const answer = await readJson(response);
  const error = isRecord(answer) ? answer["error"] : undefined;
  if (error === "off") { return { kind: "off" }; }
  if (error === "other_account") { return { kind: "other_account" }; }
  if (response.ok && isRecord(answer) && typeof answer["session"] === "string") {
    const cloudPrimary = answer["cloudPrimary"] === true;
    return { kind: "ready", client: createClient(relayUrl, answer["session"], deps.fetch, cloudPrimary), workerUrl: relayUrl, cloudPrimary };
  }
  return failed(error === "unauthorized" ? "Cloudflare did not accept your sign-in." : error === "rateLimited" ? "Too many sign-ins for now; try again later." : "Your LabShelf relay refused the sign-in.");
}
