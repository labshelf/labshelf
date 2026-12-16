/** What looking for a text anchor in another version of its source answers. */
import type { LineRange } from "./textLines.js";

export interface AnchorPlace { path: string; lines: LineRange }

/**
 * What an answer rests on. `own-files`: the anchor's file and its renamed path. `all-files`: every file of `paths` too.
 * `some-files`: only part of `paths`, because the budget ran out or a listed file had no text.
 */
export type AnchorSearchScope = "own-files" | "all-files" | "some-files";

interface Candidates { confidence: 0; method: "ambiguous"; candidates: readonly AnchorPlace[]; searched: AnchorSearchScope; path?: undefined; lines?: undefined }

/**
 * - `exact`: same path, lines and text, in an unchanged file, as the only such text of the file, or with the same text around it.
 * - `moved`: the same text, and not known to be `exact`. `same-file`: on its own lines of the renamed, unchanged file; `unique`:
 *   the only place in the anchor's own files, or in every file when it left them, with confidence 1 only when the text or
 *   what surrounds it is distinctive; `only-found`: the only place so far, with files left unread; `context`: one of
 *   several, told apart by the text around it; `ambiguous`: several and none stands out, or only text that is not distinctive
 *   in another file, so there is no place, only the candidates found.
 * - `changed`: the text differs, at the place its symbol or similar text suggests; `ambiguous` as above.
 * - `lost`: none of these in the files `searched` names; `no-file` when the anchor's own file is gone as well. Only
 *   `all-files` says that the text is nowhere in the version.
 */
export type AnchorResolution =
  | AnchorPlace & { state: "exact"; confidence: 1; method: "lines" }
  | AnchorPlace & { state: "moved"; confidence: number; method: "unique" | "only-found" | "context"; searched: AnchorSearchScope }
  | AnchorPlace & { state: "moved"; confidence: 1; method: "same-file"; searched: AnchorSearchScope }
  | { state: "moved" } & Candidates
  | AnchorPlace & { state: "changed"; confidence: number; method: "symbol" | "similar"; searched: AnchorSearchScope }
  | { state: "changed" } & Candidates
  | { state: "lost"; confidence?: undefined; method: "no-match" | "no-file"; searched: AnchorSearchScope; path?: undefined; lines?: undefined };
