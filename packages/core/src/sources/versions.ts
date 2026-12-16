/** Relates the library's items of one repo: each commit is an item of its own, and the others are its versions. */
import type { PaperRecord } from "../model/index.js";
import { normalizeRepoOrigin } from "./identity.js";

function originKey(record: Pick<PaperRecord, "source">): string | undefined {
  return record.source?.kind === "repo" ? normalizeRepoOrigin(record.source.origin) : undefined;
}

/**
 * Finds the other commits of a repo in the library.
 * @returns the items with the same origin, newest year first, then by tag (highest first) and id; those without a year or tag come last
 */
export function listOtherVersions<T extends Pick<PaperRecord, "id" | "year" | "source">>(records: readonly T[], item: T): T[] {
  const origin = originKey(item);
  if (origin === undefined) { return []; }
  return records.filter((record) => record.id !== item.id && originKey(record) === origin).sort(compareVersionAge);
}

type VersionFields = Pick<PaperRecord, "id" | "year" | "source">;

function compareVersionAge(a: VersionFields, b: VersionFields): number {
  const [tagA, tagB] = [a, b].map((record) => (record.source?.kind === "repo" ? record.source.tag ?? "" : "")) as [string, string];
  return (b.year ?? 0) - (a.year ?? 0)
    || tagB.localeCompare(tagA, undefined, { numeric: true })
    || a.id.localeCompare(b.id, undefined, { numeric: true });
}
