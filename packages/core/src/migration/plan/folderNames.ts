/** Folder names for a migration: valid names from collection names, and the numbered 'From …' root folder. */
import type { MigrationSourceKind } from "../model.js";

const MAX_NAME_LENGTH = 120;
const FALLBACK_NAME = "Untitled collection";
const APP_NAMES: Partial<Record<MigrationSourceKind, string>> = { zotero: "Zotero", mendeley: "Mendeley", paperpile: "Paperpile" };

/** @returns a folder name that passes `checkFolderName`: slashes become hyphens, control characters and leading dots or spaces go, whitespace collapses, and it is cut to 120 characters */
export function deriveSafeFolderName(name: string): string {
  const safe = name
    .replace(/[/\\]/g, "-")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/^[.\s]+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  return safe || FALLBACK_NAME;
}

/** @returns `name`, or `name 2`, `name 3`, … for the first spelling no sibling in `taken` has, ignoring case */
export function deriveUniqueName(name: string, taken: ReadonlySet<string>): string {
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${name} ${n}`;
  return candidate;
}

/** @returns the 'From …' folder name for a source ('From Zotero', 'From my library'), numbered when `taken` (any case) already has it */
export function deriveRootFolderName(source: { kind: MigrationSourceKind; name: string }, taken: Iterable<string>): string {
  const stem = source.name.split(/[/\\]/).pop()!.replace(/\.[^.]*$/, "");
  const base = `From ${APP_NAMES[source.kind] ?? deriveSafeFolderName(stem)}`;
  return deriveUniqueName(base, new Set([...taken].map((name) => name.toLowerCase())));
}
