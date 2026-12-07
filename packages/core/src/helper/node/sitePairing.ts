// Keeps the site pairings in an owner-only JSON file in the Helper data folder: each pairing's origin, browser label and the SHA-256 of its
// secret (the plain secret is returned once and never stored), plus the Helper id the site sees in siteHelloReply.
// CONTRACT: documents/contracts/helper.md#transport
import { createHash, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";

import { isRecord } from "../../guards/index.js";
import { writeFileAtomic } from "../../library/node/fileSystem.js";
import { sameToken } from "./helperConnection.js";

/** A pairing as listed: never its secret or hash. */
export interface PairingInfo { id: string; origin: string; label: string; createdAt: string; lastSeenAt: string }

export interface SitePairingStore {
  /** The random id this Helper reports in siteHelloReply, created on first use and kept in the same file. */
  helperId(): Promise<string>;
  /** Stores a new pairing and returns its id and its secret; the secret is not kept. */
  add(origin: string, label: string): Promise<{ pairingId: string; secret: string }>;
  /** Whether `secret` is the one pairing `pairingId` was issued with, for `origin`; a match updates lastSeenAt. */
  verify(pairingId: string, secret: string, origin: string): Promise<boolean>;
  /** Removes a pairing; false when there was none. */
  remove(pairingId: string): Promise<boolean>;
  list(): Promise<PairingInfo[]>;
}

interface StoredPairing extends PairingInfo { secretHash: string }
interface PairingFile { version: 1; helperId: string; pairings: StoredPairing[] }

const FIELDS = ["id", "origin", "label", "secretHash", "createdAt", "lastSeenAt"] as const;
const secretHash = (secret: string): string => createHash("sha256").update(secret).digest("hex");

function isStoredPairing(value: unknown): value is StoredPairing {
  return isRecord(value) && FIELDS.every((key) => typeof value[key] === "string") && /^[0-9a-f]{64}$/.test(value["secretHash"] as string);
}

// TRAP: an unreadable or foreign file reads as empty, so the next write replaces it; its pairings are lost and the browsers pair again.
async function readPairingFile(file: string): Promise<PairingFile | undefined> {
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) { return undefined; }
    throw error;
  }
  if (!isRecord(raw) || raw["version"] !== 1 || typeof raw["helperId"] !== "string" || !Array.isArray(raw["pairings"])) { return undefined; }
  return {
    version: 1, helperId: raw["helperId"],
    pairings: raw["pairings"].filter(isStoredPairing).map((p) => Object.fromEntries(FIELDS.map((key) => [key, p[key]])) as unknown as StoredPairing),
  };
}

const info = ({ id, origin, label, createdAt, lastSeenAt }: StoredPairing): PairingInfo => ({ id, origin, label, createdAt, lastSeenAt });

export function createSitePairingStore(file: string): SitePairingStore {
  // INVARIANT: every read-modify-write runs after the previous one, so concurrent pairings are all kept.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  };
  const load = async (): Promise<PairingFile> => (await readPairingFile(file)) ?? { version: 1, helperId: randomBytes(16).toString("hex"), pairings: [] };
  const save = (data: PairingFile): Promise<void> => writeFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`, undefined, 0o600);

  return {
    helperId: () => serial(async () => {
      const existing = await readPairingFile(file);
      if (existing) { return existing.helperId; }
      const created = await load();
      await save(created);
      return created.helperId;
    }),
    add: (origin, label) => serial(async () => {
      const data = await load();
      const pairingId = randomBytes(16).toString("hex");
      const secret = randomBytes(32).toString("base64url");
      const now = new Date().toISOString();
      data.pairings.push({ id: pairingId, origin, label, secretHash: secretHash(secret), createdAt: now, lastSeenAt: now });
      await save(data);
      return { pairingId, secret };
    }),
    verify: (pairingId, secret, origin) => serial(async () => {
      const data = await readPairingFile(file);
      const pairing = data?.pairings.find((entry) => entry.id === pairingId);
      if (!data || !pairing) { return false; }
      const matches = sameToken(secretHash(secret), pairing.secretHash) && pairing.origin === origin;
      if (!matches) { return false; }
      pairing.lastSeenAt = new Date().toISOString();
      await save(data);
      return true;
    }),
    remove: (pairingId) => serial(async () => {
      const data = await readPairingFile(file);
      const kept = data?.pairings.filter((entry) => entry.id !== pairingId);
      if (!data || !kept || kept.length === data.pairings.length) { return false; }
      await save({ ...data, pairings: kept });
      return true;
    }),
    list: () => serial(async () => ((await readPairingFile(file))?.pairings ?? []).map(info)),
  };
}
