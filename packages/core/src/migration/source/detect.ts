/** Detects what a migration source holds to import and reads it into a MigrationLibrary. */
import { readBibtexLibrary } from "../bibtex/index.js";
import { readCslLibrary, readRisLibrary } from "../formats/index.js";
import type { MigrationLibrary, MigrationSourceKind } from "../model.js";
import { readZoteroRdfLibrary } from "../zotero/rdfReader.js";
import type { MigrationEntry, MigrationSource } from "./port.js";

export type DetectedInput = { kind: "zotero-db"; path: string } | { kind: "rdf" | "bibtex" | "ris" | "csl" | "paperpile-json"; path: string } | { kind: "none" }

export type MigrationReader = (text: string, options: { name: string; kind?: MigrationSourceKind | undefined }) => MigrationLibrary;

/** Extensions in the order they win; `.txt` is a RIS candidate only when its content says so. */
const FILE_KINDS: ReadonlyArray<{ kind: "rdf" | "bibtex" | "ris" | "csl"; extensions: string[] }> = [
  { kind: "rdf", extensions: [".rdf"] },
  { kind: "bibtex", extensions: [".bib"] },
  { kind: "ris", extensions: [".ris", ".txt"] },
  { kind: "csl", extensions: [".json"] },
];

const BUILT_IN_READERS: Partial<Record<string, MigrationReader>> = { rdf: readZoteroRdfLibrary, bibtex: readBibtexLibrary, ris: readRisLibrary, csl: readCslLibrary };

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes).replace(/^﻿/, "");

const byName = (a: MigrationEntry, b: MigrationEntry): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

const extensionOf = (name: string): string => name.slice(name.lastIndexOf(".")).toLowerCase();

const joinPath = (dir: string, name: string): string => (dir === "" ? name : `${dir}/${name}`);

async function looksLikeRis(source: MigrationSource, path: string): Promise<boolean> {
  const firstLine = decode(await source.read(path)).split(/\r?\n/).find((line) => line.trim() !== "");
  return firstLine?.startsWith("TY  -") === true;
}

/** @returns the input held directly in `dir`, or undefined. */
async function detectIn(source: MigrationSource, dir: string, entries: MigrationEntry[]): Promise<DetectedInput | undefined> {
  const files = entries.filter((entry) => entry.kind === "file").sort(byName);
  const database = files.find((file) => file.name.toLowerCase() === "zotero.sqlite");
  if (database) return { kind: "zotero-db", path: joinPath(dir, database.name) };
  for (const { kind, extensions } of FILE_KINDS) {
    for (const extension of extensions) {
      for (const file of files.filter((entry) => extensionOf(entry.name) === extension)) {
        const path = joinPath(dir, file.name);
        if (extension !== ".txt" || await looksLikeRis(source, path)) return { kind, path };
      }
    }
  }
  return undefined;
}

/** @returns what the source holds to import: a Zotero database or an export file, looked for at the root and then one folder down. */
export async function detectMigrationInput(source: MigrationSource): Promise<DetectedInput> {
  const rootEntries = await source.list("");
  const atRoot = await detectIn(source, "", rootEntries);
  if (atRoot) return atRoot;
  for (const folder of rootEntries.filter((entry) => entry.kind === "directory").sort(byName)) {
    const found = await detectIn(source, folder.name, await source.list(folder.name));
    if (found) return found;
  }
  return { kind: "none" };
}

const isAbsoluteSourcePath = (path: string): boolean => path.startsWith("/") || path.startsWith("\\\\") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path);

const dirnameOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** @returns the library read from the import file, with attachment paths made relative to the source root. */
export async function readMigrationSource(source: MigrationSource, input: DetectedInput, options: { kind?: MigrationSourceKind | undefined; readers?: Partial<Record<string, MigrationReader>> | undefined } = {}): Promise<MigrationLibrary> {
  if (input.kind === "none") throw new Error("Nothing to import was found");
  if (input.kind === "zotero-db") throw new Error("Zotero database needs the desktop app");
  const read = options.readers?.[input.kind] ?? BUILT_IN_READERS[input.kind];
  if (!read) throw new Error(`No reader for ${input.kind} files`);
  const library = read(decode(await source.read(input.path)), { name: source.name, kind: options.kind });
  const base = dirnameOf(input.path);
  const resolve = (path: string): string => (base === "" || isAbsoluteSourcePath(path) ? path : `${base}/${path}`);
  return {
    ...library,
    source: { ...library.source, kind: options.kind ?? library.source.kind },
    items: library.items.map((item) => ({
      ...item,
      attachments: item.attachments.map((attachment) => ({ ...attachment, sourcePath: resolve(attachment.sourcePath) })),
      annotations: item.annotations.map((annotation) => ({ ...annotation, attachmentPath: resolve(annotation.attachmentPath) })),
    })),
  };
}
