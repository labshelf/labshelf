/** The sources of the open library on this computer: core's Node adds, checks and reads behind the list's SourcesPort. */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { checkRelativePath, describeSourceError, formatError, isBinaryContent, type SourceAddForm, type SourceAddResult } from '@labshelf/core';
import {
  DEFAULT_SOURCE_LIMITS, addBook, addDataset, addRepo, addTalk, addTranscript, addVersion, addWeb, checkForUpdate, ensureSnapshot, findFileInside, listSnapshotFiles, readSnapshotFile, verifyDataset,
  type AddSourceOptions, type AddSourceOutcome, type SourcesEnv, type SourceUnavailable,
} from '@labshelf/core/node';
import type { SourceReadFailure, SourcesPort, SourceText } from '../../libraryUi/index.js';

export interface SourcesPortDeps {
  env(): SourcesEnv;
  /** Reads the library again, so the list shows the new item. */
  reindex(): Promise<unknown>;
}

const toFailure = (unavailable: SourceUnavailable): SourceReadFailure => ({ status: 'failed', code: unavailable.reason, error: unavailable.message });

function toSourceText(read: Awaited<ReturnType<typeof readSnapshotFile>>): SourceText {
  switch (read.status) {
    case 'text': return { status: 'text', text: read.text };
    case 'unavailable': return toFailure(read);
    case 'refused': return { status: 'missing' };
    case 'ambiguous': return { status: 'failed', code: 'failed', error: read.message };
    default: return { status: read.status };
  }
}

function runForm(env: SourcesEnv, form: SourceAddForm, paths: string[], common: AddSourceOptions): Promise<AddSourceOutcome> {
  const { kind: _kind, ...fields } = form;
  const options = { ...common, description: form.description };
  switch (form.kind) {
    case 'repo': return addRepo(env, { ...options, origin: form.origin, ref: form.ref });
    case 'web': return addWeb(env, { ...options, url: form.url, title: form.title });
    case 'transcript': return addTranscript(env, { ...options, file: paths[0] ?? '', title: form.title });
    case 'dataset': return addDataset(env, {
      ...options, title: form.title, origin: form.origin, authors: form.authors, year: form.year, ...(form.pick === 'folder' ? { folder: paths[0] } : { files: paths }),
    });
    case 'talk': return addTalk(env, { ...fields, ...options, title: form.title });
    case 'book': return addBook(env, {
      ...options, title: form.title, authors: form.authors, year: form.year, publisher: form.publisher, edition: form.edition, isbn: form.isbn, doi: form.doi, url: form.url,
      ...(paths[0] === undefined ? {} : { pdf: paths[0] }),
    });
  }
}

async function readItemFile(folder: string, file: string): Promise<SourceText> {
  try {
    const found = await findInside(folder, file);
    if (found === undefined) { return { status: 'missing' }; }
    if ((await fs.stat(found)).size > DEFAULT_SOURCE_LIMITS.readBytes) { return { status: 'too-large' }; }
    const content = new Uint8Array(await fs.readFile(found));
    return isBinaryContent(content) ? { status: 'binary' } : { status: 'text', text: new TextDecoder().decode(content) };
  } catch (error) {
    return { status: 'failed', code: 'failed', error: formatError(error) };
  }
}

/** The real path of a file below `folder`; undefined when it is not there or a link leads out. */
async function findInside(folder: string, file: string): Promise<string | undefined> {
  if (checkRelativePath(file) !== undefined) { return undefined; }
  const found = await findFileInside(folder, file);
  return found === 'outside' ? undefined : found;
}

async function hashFiles(folder: string, files: readonly string[], signal: AbortSignal): Promise<Map<string, string>> {
  const hashes = new Map<string, string>();
  // One at a time, so a large repo does not fill the memory.
  for (const file of files) {
    signal.throwIfAborted();
    const found = await findInside(folder, file);
    if (found === undefined) { continue; }
    hashes.set(file, createHash('sha256').update(await fs.readFile(found)).digest('hex'));
  }
  return hashes;
}

async function listItemFiles(folder: string, files: readonly string[]): Promise<{ path: string; bytes: number }[]> {
  const listed: { path: string; bytes: number }[] = [];
  for (const file of files) {
    const found = await findInside(folder, file);
    if (found !== undefined) { listed.push({ path: file, bytes: (await fs.stat(found)).size }); }
  }
  return listed;
}

export function createSourcesPort(deps: SourcesPortDeps): SourcesPort {
  const finish = async (outcome: AddSourceOutcome): Promise<SourceAddResult> => {
    switch (outcome.status) {
      case 'added':
        await deps.reindex();
        return { status: 'added', id: outcome.record.id, title: outcome.record.title, notices: outcome.notices };
      case 'duplicate': return { status: 'duplicate', id: outcome.existingId };
      case 'failed': return outcome.code === 'cancelled' ? { status: 'cancelled' } : outcome;
    }
  };
  return {
    add: async (form, paths, targetDir, signal) => finish(await runForm(deps.env(), form, paths, { targetDir, signal })),
    addVersion: async (item, signal) => finish(await addVersion(deps.env(), item, { signal })),
    async checkForUpdate(item) {
      const check = await checkForUpdate(deps.env(), item);
      return check.status === 'checked' ? check : toFailure(check);
    },
    async verify(item) {
      try {
        return { status: 'checked', files: (await verifyDataset(deps.env(), item)).map(({ path, status }) => ({ path, status })) };
      } catch (error) {
        return { status: 'failed', error: `The files could not be read: ${formatError(error)}` };
      }
    },
    async listRepoFiles(item, signal) {
      const listing = await listSnapshotFiles(deps.env(), item, { signal });
      return listing.status === 'ready' ? listing : toFailure(listing);
    },
    async readRepoFile(item, file, signal) {
      return toSourceText(await readSnapshotFile(deps.env(), item, file, { signal }));
    },
    async hashRepoFiles(item, files, signal) {
      const snapshot = await ensureSnapshot(deps.env(), item, { signal });
      if (snapshot.status !== 'ready') { throw new Error(describeSourceError(snapshot.reason, snapshot.message)); }
      return hashFiles(snapshot.dir, files, signal);
    },
    async fetchSnapshot(item, signal) {
      const snapshot = await ensureSnapshot(deps.env(), item, { signal });
      return snapshot.status === 'ready' ? undefined : toFailure(snapshot);
    },
    listItemFiles: (item, files) => listItemFiles(item.path, files),
    readItemFile: (item, file) => readItemFile(item.path, file),
  };
}
