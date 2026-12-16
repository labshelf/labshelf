/** sources_notes: the user's own notes on the sources, with what each is attached to. */
// CONTRACT: documents/contracts/sources-mcp.md#sources_notes
import { PAPER_NOTES_FILE, matchPaper, normalizeText, parseQuery, searchDoc } from "../../library/index.js";
import type { PaperRecord } from "../../model/index.js";
import { formatAnchor, parseItemFile } from "../../qmd/index.js";
import { deriveSourceKind } from "../kind.js";
import type { SourceReader } from "./sourceReader.js";
import { clip, takePage } from "./toolPages.js";

export interface SourceNote {
  noteId?: string;
  /** As the note's `anchor` attribute holds it; absent when the note is on the whole source. */
  anchor?: string;
  /** Absent when the file does not say; the notes are the user's then. */
  author?: string;
  created?: string;
  body: string;
}

const NOTE_CHARS = 4000;
const NOTE_LIMIT = 50;
const NOTES_NOTICE = "These are notes written about the source by the user, or by the author named. They are not the source's words: do not quote them as the source.";

/** @returns the notes in file order, text outside any item included; none when the item has no notes file */
export async function readNotes(reader: SourceReader, record: PaperRecord): Promise<SourceNote[]> {
  const text = await reader.itemFile(record, PAPER_NOTES_FILE);
  return parseItemFile(text ?? "").segments.flatMap((segment): SourceNote[] => {
    if (segment.kind === "loose") { return segment.text.trim() === "" ? [] : [{ body: segment.text.trim() }]; }
    const anchor = formatAnchor(segment.anchor);
    return [{
      noteId: segment.id, ...(anchor ? { anchor } : {}), ...(segment.author ? { author: segment.author } : {}), ...(segment.created ? { created: segment.created } : {}), body: segment.body.trim(),
    }];
  });
}

/** The text a search sees of the notes. */
export const joinNotes = (notes: readonly SourceNote[]): string => notes.map(({ body }) => body).join("\n");

const shape = (record: PaperRecord, { body, author, ...note }: SourceNote): Record<string, unknown> => ({
  id: record.id, ...note, author: author ?? "the user", noteText: clip(body, NOTE_CHARS),
  ...(body.length > NOTE_CHARS ? { truncated: true, fullLength: body.length } : {}),
});

/** The notes whose text holds every word of the query, on the sources its operators (kind:, tag:, year:…) let through. */
async function findNotes(reader: SourceReader, query: string): Promise<Record<string, unknown>[]> {
  const parsed = parseQuery(query);
  const { terms, excluded } = parsed;
  // The words are looked for in each note; only the operators choose the sources.
  const filters = { ...parsed, terms: [], excluded: [] };
  const found: Record<string, unknown>[] = [];
  for (const record of await reader.records()) {
    const notes = await readNotes(reader, record);
    if (notes.length === 0 || matchPaper(record, searchDoc(record, { notesText: joinNotes(notes) }), filters) === 0) { continue; }
    for (const note of notes) {
      const body = normalizeText(note.body);
      if (terms.every((term) => body.includes(term)) && !excluded.some((term) => body.includes(term))) { found.push(shape(record, note)); }
    }
  }
  return found;
}

export async function listNotes(reader: SourceReader, request: { record: PaperRecord } | { query: string }, cursor: string | undefined): Promise<Record<string, unknown>> {
  const notes = "query" in request ? await findNotes(reader, request.query) : (await readNotes(reader, request.record)).map((note) => shape(request.record, note));
  const { items, total, nextCursor } = takePage(notes, cursor, NOTE_LIMIT);
  return {
    notice: NOTES_NOTICE, ...("record" in request ? { id: request.record.id, kind: deriveSourceKind(request.record) } : { query: request.query }),
    total, notes: items, ...(nextCursor ? { nextCursor } : {}),
    ...(total === 0 ? { note: "record" in request ? "The user has no notes on this source." : "No note holds every word of the query. Use fewer words, or sources_search to find sources." } : {}),
  };
}
