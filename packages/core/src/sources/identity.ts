/** Compares items by what they were added from: a repo by its origin and commit, a web page or talk by its address, a transcript by its hash, a dataset by the hashes of its files. */
// CONTRACT: documents/contracts/library-format.md#paper-identity
import { parseUrl } from "../url/index.js";
import type { SourceDetails } from "./details.js";
import type { SourceKind } from "./kind.js";

/** @returns the origin with a lower-case host and no trailing slash or `.git`, or undefined when it is not a URL */
export function normalizeRepoOrigin(origin: string): string | undefined {
  const url = parseUrl(origin);
  if (!url) { return undefined; }
  const path = url.pathname.replace(/\/+$/, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

/** @returns the address with a lower-case host and no fragment, or undefined when it is not a URL */
export function normalizeWebUrl(address: string): string | undefined {
  const url = parseUrl(address);
  if (!url) { return undefined; }
  url.hash = "";
  return url.href;
}

/** @returns the last path segment of the origin, without `.git` */
export function deriveRepoName(origin: string): string {
  return normalizeRepoOrigin(origin)?.split("/").pop() ?? "";
}

/** @returns the link the details hold (the repo's or dataset's origin, the page's or talk's address) */
export function deriveSourceUrl(source: SourceDetails | undefined): string | undefined {
  switch (source?.kind) {
    case "repo": case "dataset": return source.origin;
    case "web": case "talk": return source.url;
    default: return undefined;
  }
}

/** What an item is compared by when its kind is identified by where it came from. */
export interface SourceIdentityFields {
  kind?: SourceKind | undefined;
  source?: SourceDetails | undefined;
  url?: string | undefined;
}

/**
 * The key equal for two repos of one origin and commit, two web pages or two talks of one address, two transcripts
 * of one content, or two datasets of the same file contents, whatever the files or the datasets are named.
 * @returns undefined when the item has no such identity: another kind, or one without the source details it needs
 */
export function deriveSourceIdentity(item: SourceIdentityFields): string | undefined {
  const { kind, source } = item;
  if (kind === "repo" && source?.kind === "repo") {
    return `repo:${normalizeRepoOrigin(source.origin) ?? source.origin}@${source.commit.toLowerCase()}`;
  }
  if (kind === "transcript" && source?.kind === "transcript") { return `transcript:${source.sha256.toLowerCase()}`; }
  if (kind === "dataset" && source?.kind === "dataset") {
    return source.files.length === 0 ? undefined : `dataset:${[...new Set(source.files.map(({ sha256 }) => sha256.toLowerCase()))].sort().join(",")}`;
  }
  if (kind !== "web" && kind !== "talk") { return undefined; }
  const address = normalizeWebUrl(deriveSourceUrl(source) ?? item.url ?? "");
  return address === undefined ? undefined : `${kind}:${address}`;
}
