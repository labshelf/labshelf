/**
 * The part of the library UI protocol about sources of other kinds than papers: the add forms with the guard for untrusted
 * ones, and the host's answers to adding, updating and verifying a source.
 */
import { isBoolean, isCount, isOneOf, isOptional, isRecord, isString, isStringArray } from "../../guards/index.js";
import type { SourceErrorCode, SourceKind } from "../../sources/index.js";

/** The kinds added through a form; papers have their own ways in. */
export type AddableSourceKind = Exclude<SourceKind, "paper">;
export const ADDABLE_SOURCE_KINDS: readonly AddableSourceKind[] = ["repo", "dataset", "web", "transcript", "talk", "book"];

/**
 * What the user typed into an add form. INVARIANT: a form never names a file of the computer: where one is needed, the host
 * asks for it in its own picker.
 */
export type SourceAddForm =
  | { kind: "repo"; origin: string; ref?: string; description?: string }
  | { kind: "web"; url: string; title?: string; description?: string }
  | { kind: "dataset"; title: string; pick: "files" | "folder"; origin?: string; authors?: string[]; year?: number; description?: string }
  | { kind: "transcript"; title?: string; description?: string }
  | { kind: "talk"; title: string; url?: string; authors?: string[]; year?: number; durationSeconds?: number; description?: string }
  | {
    kind: "book"; title?: string; pickPdf: boolean; authors?: string[]; year?: number; publisher?: string; edition?: string;
    isbn?: string; doi?: string; url?: string; description?: string;
  };

/** The host asked for a file, or has one, so the form does not name it. `cancelled` ends with nothing written. */
export type SourceAddResult =
  | { status: "added"; id: string; title: string; /** Sentences about what was left out. */ notices: string[] }
  | { status: "duplicate"; id: string }
  | { status: "cancelled" }
  | { status: "failed"; code: SourceErrorCode; error: string };

export type SourceUpdateResult =
  | { status: "checked"; commit: string; tag?: string; changed: boolean }
  | { status: "failed"; code: SourceErrorCode; error: string };

/** One file of a dataset: unchanged, different from what was added, or not found on this computer. */
export interface SourceFileCheck { path: string; status: "ok" | "changed" | "missing" }

export type SourceVerifyResult =
  | { status: "checked"; files: SourceFileCheck[] }
  | { status: "failed"; error: string };

type Check = (value: unknown) => boolean;

const text: Check = (v) => isString(v) && v.trim() !== "";
const optionalText: Check = (v) => isOptional(v, isString);
const optionalList: Check = (v) => isOptional(v, isStringArray);
const optionalNumber: Check = (v) => isOptional(v, isCount);

const FORMS: Readonly<Record<AddableSourceKind, Readonly<Record<string, Check>>>> = {
  repo: { origin: text, ref: optionalText },
  web: { url: text, title: optionalText },
  dataset: { title: text, pick: (v) => v === "files" || v === "folder", origin: optionalText, authors: optionalList, year: optionalNumber },
  transcript: { title: optionalText },
  talk: { title: text, url: optionalText, authors: optionalList, year: optionalNumber, durationSeconds: optionalNumber },
  book: {
    title: optionalText, pickPdf: isBoolean, authors: optionalList, year: optionalNumber, publisher: optionalText, edition: optionalText,
    isbn: optionalText, doi: optionalText, url: optionalText,
  },
};

/** Whether `v` is an add form with valid fields and no others, so a page cannot slip a file path past the host's picker. */
export function isSourceAddForm(v: unknown): v is SourceAddForm {
  if (!isRecord(v) || !isOneOf(ADDABLE_SOURCE_KINDS, v["kind"])) return false;
  const fields: Readonly<Record<string, Check>> = { ...FORMS[v["kind"]], description: optionalText };
  return Object.keys(v).every((key) => key === "kind" || Object.hasOwn(fields, key)) && Object.entries(fields).every(([key, check]) => check(v[key]));
}
