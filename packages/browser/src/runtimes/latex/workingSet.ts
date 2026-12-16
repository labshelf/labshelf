// What an engine needed in earlier compiles (its package lookups and the files they found), kept in Cache Storage so the next page load compiles without
// parsing the package index or downloading a package. Best effort: every failure reads as "nothing kept".
// Follows LibrePaper's web/src/lib/latex/resources.js (MIT, Copyright (c) 2026 Vincent Arel-Bundock).
import { sha256Hex } from "../runtimeManifest.js";
import { LATEX_RELEASE_ID, type EngineKind } from "./release.js";

export interface WorkingSet { resolutions: unknown[]; files: Uint8Array }

const PREFIX = "labshelf-latex-";
const CACHE = `${PREFIX}${LATEX_RELEASE_ID.slice(0, 16)}`;
const HASH_HEADER = "x-labshelf-sha256";
const LENGTH_BYTES = 4;
const keyOf = (kind: EngineKind): string => `/runtimes/latex/working-set/${kind}`;

/** The body of a stored set: the little-endian length of the lookups' JSON, the JSON, then the files. */
export function encodeWorkingSet({ resolutions, files }: WorkingSet): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(resolutions));
  const body = new Uint8Array(LENGTH_BYTES + json.length + files.length);
  new DataView(body.buffer).setUint32(0, json.length, true);
  body.set(json, LENGTH_BYTES);
  body.set(files, LENGTH_BYTES + json.length);
  return body;
}

export function decodeWorkingSet(body: Uint8Array): WorkingSet | undefined {
  if (body.length < LENGTH_BYTES) { return undefined; }
  const end = LENGTH_BYTES + new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0, true);
  if (end > body.length) { return undefined; }
  try {
    const resolutions: unknown = JSON.parse(new TextDecoder().decode(body.subarray(LENGTH_BYTES, end)));
    return Array.isArray(resolutions) ? { resolutions, files: body.slice(end) } : undefined;
  } catch { return undefined; }
}

export async function writeWorkingSet(kind: EngineKind, set: WorkingSet): Promise<void> {
  if (typeof caches === "undefined") { return; }
  // A set of another release can never be read again.
  for (const name of await caches.keys()) { if (name.startsWith(PREFIX) && name !== CACHE) { await caches.delete(name); } }
  const body = encodeWorkingSet(set);
  const store = await caches.open(CACHE);
  await store.put(keyOf(kind), new Response(body as BodyInit, { headers: { [HASH_HEADER]: await sha256Hex(body) } }));
}

export async function readWorkingSet(kind: EngineKind): Promise<WorkingSet | undefined> {
  try {
    if (typeof caches === "undefined") { return undefined; }
    const store = await caches.open(CACHE);
    const hit = await store.match(keyOf(kind));
    if (!hit) { return undefined; }
    const body = new Uint8Array(await hit.arrayBuffer());
    const set = await sha256Hex(body) === hit.headers.get(HASH_HEADER) ? decodeWorkingSet(body) : undefined;
    if (!set) { await store.delete(keyOf(kind)); }
    return set;
  } catch { return undefined; }
}
