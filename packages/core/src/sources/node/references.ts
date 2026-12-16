/** Adds a talk or a book from what the user states; a book may bring its PDF. */
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { deriveMetadataFields, isPdfBytes, type ParsedImport } from "../../library/index.js";
import { stemOf } from "../../path/index.js";
import { parseUrl } from "../../url/index.js";
import { parseSourceDetails } from "../details.js";
import { SourceError, createItem, runAdd, type AddSourceOptions, type AddSourceOutcome, type SourcesEnv } from "./env.js";

interface ReferenceFields extends AddSourceOptions {
  url?: string | undefined;
  authors?: string[] | undefined;
  year?: number | undefined;
}

export interface AddTalkInput extends ReferenceFields {
  title: string;
  durationSeconds?: number | undefined;
}

export interface AddBookInput extends ReferenceFields {
  /** Required without a PDF; with one it replaces the title found in the file. */
  title?: string | undefined;
  publisher?: string | undefined;
  edition?: string | undefined;
  isbn?: string | undefined;
  doi?: string | undefined;
  /** The absolute path of the book's PDF. */
  pdf?: string | undefined;
}

function checkUrl(url: string | undefined): string | undefined {
  const text = url?.trim();
  if (!text) { return undefined; }
  const parsed = parseUrl(text);
  if (!parsed || !/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) { throw new SourceError("invalid", "The address must be an http or https link without a user name or password"); }
  return parsed.href;
}

export function addTalk(env: SourcesEnv, input: AddTalkInput): Promise<AddSourceOutcome> {
  return runAdd(env, "talk", async () => {
    const title = input.title.trim();
    if (!title) { throw new SourceError("invalid", "The talk needs a title"); }
    const url = checkUrl(input.url);
    const { durationSeconds, authors, year } = input;
    const source = parseSourceDetails("talk", { ...(url ? { url } : {}), ...(durationSeconds !== undefined ? { durationSeconds } : {}) });
    if (!source) { throw new SourceError("invalid", "The length of the talk is not a number of seconds"); }
    const existingId = env.deps.findPaper({ kind: "talk", source, title, year });
    if (existingId) { return { status: "duplicate", existingId }; }
    const record = await createItem(env, input, { kind: "talk", source, sourceName: title, fields: { title, ...deriveMetadataFields({ authors, year, url }) } });
    return { status: "added", record, notices: [] };
  });
}

async function readPdf(env: SourcesEnv, file: string): Promise<{ bytes: Uint8Array; parsed: ParsedImport }> {
  const bytes = new Uint8Array(await fs.readFile(file));
  if (!isPdfBytes(bytes)) { throw new SourceError("invalid", "Not a PDF file"); }
  // The parser gets a copy: a PDF backend that transfers its buffer would leave an empty paper.pdf to write.
  return { bytes, parsed: await env.deps.parse(bytes.slice(), stemOf(path.basename(file))) };
}

export function addBook(env: SourcesEnv, input: AddBookInput): Promise<AddSourceOutcome> {
  return runAdd(env, "book", async () => {
    const url = checkUrl(input.url);
    const pdf = input.pdf === undefined ? undefined : await readPdf(env, input.pdf);
    const title = input.title?.trim() || pdf?.parsed.title;
    if (!title) { throw new SourceError("invalid", "The book needs a title"); }
    const { authors, year, publisher, edition, isbn, doi } = input;
    const fields = { ...(pdf ? deriveMetadataFields(pdf.parsed) : {}), ...deriveMetadataFields({ authors, year, publisher, edition, isbn, doi, url }) };
    const existingId = env.deps.findPaper({ kind: "book", title, doi: fields.doi, url: fields.url, year: fields.year });
    if (existingId) { return { status: "duplicate", existingId }; }
    const record = await createItem(env, input, {
      kind: "book", fields: { title, ...fields }, sourceName: input.pdf === undefined ? title : path.basename(input.pdf), ...(pdf ? { pdf: pdf.bytes } : {}),
    });
    return { status: "added", record, notices: [] };
  });
}
