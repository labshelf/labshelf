// The error a PDF read throws when the file does not exist (yet), e.g. a build preview before its first successful build.

/** Thrown by a PDF read whose response is not ok; a build preview shows its empty state for it instead of the error card. */
export class PdfUnavailableError extends Error {
  /**
   * @param url the URL that was read; the message names its decoded file name, without the query.
   * @param status the HTTP status of the response.
   */
  constructor(url: string, readonly status: number) {
    super(`Could not read ${deriveFileName(url)} (HTTP ${status}).`);
    this.name = "PdfUnavailableError";
  }
}

/** @returns the decoded last path segment of `url`, without query or fragment; the raw segment when it does not decode. */
function deriveFileName(url: string): string {
  const path = url.split(/[?#]/, 1)[0] ?? url;
  const base = path.slice(path.lastIndexOf("/") + 1) || path;
  try { return decodeURIComponent(base); } catch { return base; }
}
