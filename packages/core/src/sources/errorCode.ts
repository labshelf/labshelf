/** The closed set of reasons a source cannot be added or read, and the sentence the user reads for each. */
export const SOURCE_ERROR_CODES = [
  "invalid", "git-missing", "ref-not-found", "commit-gone", "origin-unreachable", "too-large", "timed-out", "cancelled", "failed",
] as const;
export type SourceErrorCode = (typeof SOURCE_ERROR_CODES)[number];

const REASON: Readonly<Partial<Record<SourceErrorCode, string>>> = {
  "git-missing": "Git is not installed on this computer, or LabShelf cannot find it. Install Git and try again.",
  "ref-not-found": "The repository has no branch, tag or commit with that name.",
  "commit-gone": "The repository no longer has this commit.",
  "origin-unreachable": "The address could not be reached. Check the address and your connection; a private repository cannot be added.",
  "timed-out": "It took too long and was stopped. Try again later.",
  cancelled: "Cancelled.",
};

/** @returns the reason in plain words; the codes without a fixed sentence (`invalid`, `too-large`, `failed`) say what `message` says */
export function describeSourceError(code: SourceErrorCode, message: string): string {
  return REASON[code] ?? (/[.!?]$/.test(message) ? message : `${message}.`);
}
