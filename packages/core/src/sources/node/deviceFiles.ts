/** The device-local files of sources: the cache of repo checkouts and the list of where unstored dataset files are on this computer. */
// CONTRACT: documents/contracts/library-format.md#device-local-files
import { createHash } from "node:crypto";
import * as path from "node:path";
import { KeyedQueue } from "../../async/index.js";
import { isRecord, isString } from "../../guards/index.js";
import { parseJsonObject } from "../../json/index.js";
import { deriveLibraryKey, readOptionalFile, resolveCacheDir, resolveDeviceStateDir, writeFileAtomic } from "../../library/node/index.js";
import { normalizeRepoOrigin } from "../identity.js";
import { processEnvOf, type SourceReadEnv } from "./env.js";

export function deriveSnapshotCacheDir(env: SourceReadEnv): string {
  return path.join(resolveCacheDir(processEnvOf(env)), "libraries", deriveLibraryKey(env.libraryRoot), "sources");
}

/** The checkout folder of one commit; `commit` is validated hex, so both segments are plain names. */
export function deriveSnapshotDir(env: SourceReadEnv, origin: string, commit: string): string {
  const key = createHash("sha256").update(normalizeRepoOrigin(origin) ?? origin).digest("hex").slice(0, 16);
  return path.join(deriveSnapshotCacheDir(env), key, commit);
}

/** Absolute paths by the file's path in the item, by item id. */
type Locations = Record<string, Record<string, string>>;

function locationsFile(env: SourceReadEnv): string {
  return path.join(resolveDeviceStateDir(processEnvOf(env)), "libraries", deriveLibraryKey(env.libraryRoot), "dataset-files.json");
}

async function readLocations(file: string): Promise<Locations> {
  const items = parseJsonObject(await readOptionalFile(file) ?? "")?.["items"];
  if (!isRecord(items)) { return {}; }
  return Object.fromEntries(Object.entries(items).filter(([, paths]) => isRecord(paths) && Object.values(paths).every(isString))) as Locations;
}

/** @returns the absolute paths on this computer of the dataset's files that are not in the library, by their manifest path */
export async function readDatasetLocations(env: SourceReadEnv, id: string): Promise<ReadonlyMap<string, string>> {
  return new Map(Object.entries((await readLocations(locationsFile(env)))[id] ?? {}));
}

const writes = new KeyedQueue();

export async function saveDatasetLocations(env: SourceReadEnv, id: string, locations: ReadonlyMap<string, string>): Promise<void> {
  const file = locationsFile(env);
  await writes.run(file, async () => {
    const items = { ...await readLocations(file), [id]: Object.fromEntries(locations) };
    await writeFileAtomic(file, `${JSON.stringify({ version: 1, items }, null, 2)}\n`);
  });
}
