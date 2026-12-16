/** The fields of the add form of each kind of source, and the message they make. */
import type { IconName } from "../../../ui/index.js";
import type { AddableSourceKind, SourceAddForm } from "../../protocol/index.js";

export interface SourceField {
  key: string;
  label: string;
  type?: "text" | "url";
  placeholder?: string;
  hint?: string;
  /** What the form says when the field is empty. */
  required?: string;
  /** Returns what is wrong with a value that is not empty. */
  check?: (value: string) => string | null;
  /** A choice between fixed values instead of a text box; the first one is chosen at the start. */
  options?: ReadonlyArray<{ value: string; label: string }>;
}

export interface SourceFormSpec {
  /** The Add menu's entry. */
  menu: string;
  icon: IconName;
  title: string;
  submit: string;
  /** The line shown while the host works. */
  busy: string;
  fields: readonly SourceField[];
  build(values: Readonly<Record<string, string>>): SourceAddForm;
}

const isYear = (value: string): string | null => (/^\d{1,4}$/.test(value) ? null : "Enter a year such as 2024.");
const isWeb = (value: string): string | null => (/^https?:\/\/\S+$/i.test(value) ? null : "Enter an address that starts with http:// or https://.");
const isHttps = (value: string): string | null => (/^https:\/\/\S+$/i.test(value) ? null : "Enter an address that starts with https://.");

/** @returns the seconds in "45" (minutes), "45:30" or "1:05:30"; undefined for anything else */
function parseDuration(value: string): number | undefined {
  const text = value.trim();
  if (!/^\d{1,3}(?::[0-5]\d){0,2}$/.test(text)) return undefined;
  const [a = 0, b = 0, c] = text.split(":").map(Number);
  return c === undefined ? a * 60 + b : a * 3600 + b * 60 + c;
}

const DESCRIPTION: SourceField = { key: "description", label: "Description", placeholder: "Optional, one line" };
const AUTHORS: SourceField = { key: "authors", label: "Authors", placeholder: "Optional", hint: "Separate names with semicolons" };
const YEAR: SourceField = { key: "year", label: "Year", placeholder: "Optional", check: isYear };

/** The fields that were filled in, under their own names. */
function filled<K extends string>(values: Readonly<Record<string, string>>, ...keys: K[]): Partial<Record<K, string>> {
  return Object.fromEntries(keys.flatMap((key) => (values[key] ? [[key, values[key]]] : []))) as Partial<Record<K, string>>;
}

function people(values: Readonly<Record<string, string>>): { authors?: string[]; year?: number } {
  const authors = (values["authors"] ?? "").split(";").map((name) => name.trim()).filter(Boolean);
  return { ...(authors.length ? { authors } : {}), ...(values["year"] ? { year: Number(values["year"]) } : {}) };
}

export const SOURCE_FORMS: Readonly<Record<AddableSourceKind, SourceFormSpec>> = {
  repo: {
    menu: "Repository…", icon: "code", title: "Add a repository", submit: "Add", busy: "Fetching the repository…",
    fields: [
      { key: "origin", label: "Address", type: "url", placeholder: "https://github.com/owner/name", required: "Enter the address of the repository.", check: isHttps },
      { key: "ref", label: "Branch, tag or commit", placeholder: "Optional; the default branch", hint: "LabShelf keeps the exact commit it points to now" },
      DESCRIPTION,
    ],
    build: (v) => ({ kind: "repo", origin: v["origin"] ?? "", ...filled(v, "ref", "description") }),
  },
  dataset: {
    menu: "Dataset…", icon: "grid", title: "Add a dataset", submit: "Choose and Add…", busy: "Adding the files…",
    fields: [
      { key: "title", label: "Title", required: "Enter a title." },
      { key: "pick", label: "Add", options: [{ value: "files", label: "Files" }, { value: "folder", label: "A folder" }], hint: "Large files stay where they are; LabShelf records their size and checksum" },
      { key: "origin", label: "Web address", type: "url", placeholder: "Optional; where the data came from", check: isWeb },
      AUTHORS, YEAR, DESCRIPTION,
    ],
    build: (v) => ({ kind: "dataset", title: v["title"] ?? "", pick: v["pick"] === "folder" ? "folder" : "files", ...filled(v, "origin", "description"), ...people(v) }),
  },
  web: {
    menu: "Web page…", icon: "globe", title: "Add a web page", submit: "Add", busy: "Saving the page…",
    fields: [
      { key: "url", label: "Address", type: "url", placeholder: "https://…", required: "Enter the address of the page.", check: isWeb },
      { key: "title", label: "Title", placeholder: "Optional; the page's own" },
      DESCRIPTION,
    ],
    build: (v) => ({ kind: "web", url: v["url"] ?? "", ...filled(v, "title", "description") }),
  },
  transcript: {
    menu: "Transcript…", icon: "message", title: "Add a transcript", submit: "Choose File…", busy: "Adding the transcript…",
    fields: [{ key: "title", label: "Title", placeholder: "Optional; the file's name", hint: "A conversation with an AI tool, as a .md, .txt, .json or .jsonl file" }, DESCRIPTION],
    build: (v) => ({ kind: "transcript", ...filled(v, "title", "description") }),
  },
  talk: {
    menu: "Talk…", icon: "play", title: "Add a talk", submit: "Add", busy: "Adding the talk…",
    fields: [
      { key: "title", label: "Title", required: "Enter a title." },
      { key: "url", label: "Web address", type: "url", placeholder: "Optional; the recording or its page", check: isWeb },
      { ...AUTHORS, label: "Speakers" }, YEAR,
      { key: "duration", label: "Length", placeholder: "Optional, such as 45 or 1:05:30", check: (v) => (parseDuration(v) === undefined ? "Enter minutes, or a time such as 1:05:30." : null) },
      DESCRIPTION,
    ],
    build: (v) => {
      const seconds = v["duration"] ? parseDuration(v["duration"]) : undefined;
      return { kind: "talk", title: v["title"] ?? "", ...filled(v, "url", "description"), ...people(v), ...(seconds === undefined ? {} : { durationSeconds: seconds }) };
    },
  },
  book: {
    menu: "Book…", icon: "book", title: "Add a book", submit: "Add", busy: "Adding the book…",
    fields: [
      { key: "pick", label: "PDF", options: [{ value: "none", label: "No PDF" }, { value: "pdf", label: "Choose a PDF…" }] },
      { key: "title", label: "Title", hint: "With a PDF, leave it empty to use the title in the file" },
      AUTHORS, YEAR,
      { key: "publisher", label: "Publisher", placeholder: "Optional" },
      { key: "edition", label: "Edition", placeholder: "Optional" },
      { key: "isbn", label: "ISBN", placeholder: "Optional" },
      DESCRIPTION,
    ],
    build: (v) => ({ kind: "book", pickPdf: v["pick"] === "pdf", ...filled(v, "title", "publisher", "edition", "isbn", "description"), ...people(v) }),
  },
};

/** What is wrong with the form, by field key; empty when it can be sent. */
export function checkSourceForm(kind: AddableSourceKind, values: Readonly<Record<string, string>>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of SOURCE_FORMS[kind].fields) {
    const value = values[field.key] ?? "";
    const problem = value ? field.check?.(value) : field.required;
    if (problem) errors[field.key] = problem;
  }
  if (kind === "book" && values["pick"] !== "pdf" && !values["title"]) errors["title"] = "Enter a title, or choose a PDF that has one.";
  return errors;
}
