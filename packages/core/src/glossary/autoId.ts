// Makes glossary entry ids: a deterministic id for an automatic entry, so two devices extracting the same paper agree, and a random id for a user entry.
// CONTRACT: documents/contracts/spaces.md#ids
import { fillRandom, randomHex } from "../encoding/index.js";
import { type GlossaryKind, normalizeTerm } from "./entry.js";

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

/** 64-bit FNV-1a over the UTF-8 bytes of `text`. */
function fnv1a64(text: string): bigint {
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & MASK_64;
  }
  return hash;
}

/** `auto-` and 12 hex characters, the same on every device for the same paper, kind, normalized key and page. */
export function autoEntryId(paperId: string, kind: GlossaryKind, key: string, page: number | undefined): string {
  const input = [paperId, kind, normalizeTerm(key), page === undefined ? "" : String(page)].join("\u0000");
  return `auto-${fnv1a64(input).toString(16).padStart(16, "0").slice(0, 12)}`;
}

type FillRandom = (bytes: Uint8Array<ArrayBuffer>) => void;

/** A random 8-hex-character id not in `existing`; `fill` is injectable so tests can force a collision. */
export function createEntryId(existing: ReadonlySet<string>, fill: FillRandom = fillRandom): string {
  for (;;) {
    const id = randomHex(4, (bytes) => { fill(bytes); return bytes; });
    if (!existing.has(id)) { return id; }
  }
}
