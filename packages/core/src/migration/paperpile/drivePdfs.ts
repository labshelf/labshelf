/**
 * Attaches the PDFs of a Paperpile Google Drive folder ('Paperpile', with 'All Papers' and its letter subfolders) to the items of a Paperpile library:
 * first by file name (`Author Year - Title`, default pattern of research/formats.md section 4.5), then by the DOI the host reads out of the PDF.
 * Custom file name patterns are not matched by name; the DOI step still finds those files.
 */
import type { MigrationAttachment, MigrationItem, MigrationLibrary } from "../model.js";
import type { MigrationSource } from "../source/port.js";

const TITLE_PREFIX_LENGTH = 40;

const normalise = (value: string): string => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const familyOf = (author: string): string => author.trim().split(/\s+/).at(-1) ?? "";

/** @returns every PDF path under `dir`, sorted. */
async function listPdfs(source: MigrationSource, dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await source.list(dir)) {
    const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
    if (entry.kind === "directory") { found.push(...await listPdfs(source, path)); }
    else if (entry.name.toLowerCase().endsWith(".pdf")) { found.push(path); }
  }
  return found.sort();
}

/** @returns the normalised file-name starts that name `item`: the first author's family name, or Paperpile's `A and B` / `A et al.` form, then the year and the title prefix. */
function nameStarts(item: MigrationItem): string[] {
  const { authors, year, title } = item.fields;
  const families = authors.map(familyOf).filter((family) => family !== "");
  const titlePrefix = normalise(title).slice(0, TITLE_PREFIX_LENGTH).trimEnd();
  if (families.length === 0 || year === undefined || titlePrefix === "") { return []; }
  const paperpileName = families.length === 1 ? families[0]! : families.length === 2 ? `${families[0]} and ${families[1]}` : `${families[0]} et al.`;
  return [...new Set([families[0]!, paperpileName])].map((author) => normalise(`${author} ${year} ${titlePrefix}`));
}

const attachmentFor = (path: string): MigrationAttachment => ({ sourcePath: path, mime: "application/pdf", title: path.slice(path.lastIndexOf("/") + 1).replace(/\.pdf$/i, "") });

/** @returns a new library whose items carry the Drive PDFs found in `source` as their first attachment; `readDoi` gives the DOI a PDF's bytes name, if any. */
export async function matchDrivePdfs(library: MigrationLibrary, source: MigrationSource, readDoi: (pdf: Uint8Array) => Promise<string | undefined>): Promise<MigrationLibrary> {
  const pdfs = await listPdfs(source, "");
  const problems = [...library.problems];
  const matched = new Map<number, string>();
  const used = new Set<string>();
  const stems = new Map(pdfs.map((path) => [path, normalise(path.slice(path.lastIndexOf("/") + 1).replace(/\.pdf$/i, ""))]));
  library.items.forEach((item, at) => {
    const starts = nameStarts(item);
    const path = pdfs.find((candidate) => !used.has(candidate) && starts.some((start) => stems.get(candidate)!.startsWith(start)));
    if (path !== undefined) { used.add(path); matched.set(at, path); }
  });

  const unmatchedByDoi = new Map<string, number>();
  library.items.forEach((item, at) => {
    const doi = item.fields.doi?.trim().toLowerCase();
    if (!matched.has(at) && doi) { unmatchedByDoi.set(doi, unmatchedByDoi.get(doi) ?? at); }
  });
  if (unmatchedByDoi.size > 0) {
    for (const path of pdfs.filter((candidate) => !used.has(candidate))) {
      let doi: string | undefined;
      try { doi = (await readDoi(await source.read(path)))?.trim().toLowerCase(); }
      catch (error) { problems.push({ message: `Could not read ${path}: ${error instanceof Error ? error.message : String(error)}` }); continue; }
      const at = doi === undefined ? undefined : unmatchedByDoi.get(doi);
      if (at !== undefined && !matched.has(at)) { matched.set(at, path); used.add(path); }
    }
  }
  const items = library.items.map((item, at) => {
    const path = matched.get(at);
    return path === undefined ? item : { ...item, attachments: [attachmentFor(path), ...item.attachments] };
  });
  return { ...library, items, problems };
}
