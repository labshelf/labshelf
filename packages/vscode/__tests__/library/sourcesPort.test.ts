/** The sources port over a real library folder: adds write an item and read the library again, and reads stay inside the item. */
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BibtexService, createPaperFinder, type PaperRecord } from '@labshelf/core';
import { NodeLibraryFileSystem, nodePathOps, type SourcesEnv } from '@labshelf/core/node';
import { createSourcesPort } from '../../src/library/node/sourcesPort';

let root: string;
let papersRoot: string;
const reindex = jest.fn(async () => undefined);
const signal = new AbortController().signal;

function port() {
  const files = new NodeLibraryFileSystem(path.join(root, '.research', 'tmp'));
  const records: PaperRecord[] = [];
  const env: SourcesEnv = {
    libraryRoot: root,
    ctx: { fs: files, paths: nodePathOps, artifacts: new BibtexService(files), papersRoot, logger: { log: async () => undefined, error: async () => undefined } },
    deps: { findPaper: (query) => createPaperFinder(records)(query), takenIds: () => [], parse: async () => ({ title: 'T', citeKey: 't' }) },
    processEnv: { ...process.env, XDG_CACHE_HOME: path.join(root, 'cache'), XDG_STATE_HOME: path.join(root, 'state') },
  };
  return createSourcesPort({ env: () => env, reindex });
}

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'labshelf-sources-port-')));
  papersRoot = path.join(root, 'papers');
  await fs.mkdir(papersRoot);
  reindex.mockClear();
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

it('adds a transcript the user picked and reads it back', async () => {
  const file = path.join(root, 'chat.md');
  await fs.writeFile(file, '# Chat');
  const added = await port().add({ kind: 'transcript', title: 'Chat' }, [file], papersRoot, signal);
  expect(added).toMatchObject({ status: 'added', title: 'Chat' });
  expect(reindex).toHaveBeenCalledTimes(1);
  const [folder] = await fs.readdir(papersRoot);
  expect(await port().readItemFile({ path: path.join(papersRoot, folder!) } as PaperRecord, 'transcript.md')).toEqual({ status: 'text', text: '# Chat' });
});

it('adds a dataset from a folder', async () => {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'labshelf-dataset-'));
  await fs.writeFile(path.join(data, 'a.csv'), 'x,y\n1,2\n');
  const added = await port().add({ kind: 'dataset', title: 'D', pick: 'folder' }, [data], papersRoot, signal);
  await fs.rm(data, { recursive: true, force: true });
  expect(added.status).toBe('added');
});

it('reports a failure by its code and reads nothing again', async () => {
  expect(await port().add({ kind: 'repo', origin: 'http://example.org/r' }, [], papersRoot, signal)).toMatchObject({ status: 'failed', code: 'invalid' });
  expect(reindex).not.toHaveBeenCalled();
});

it('never reads outside the item, through .. or a link', async () => {
  const item = path.join(papersRoot, 'x');
  await fs.mkdir(item);
  await fs.writeFile(path.join(root, 'secret.txt'), 'secret');
  await fs.symlink(path.join(root, 'secret.txt'), path.join(item, 'page.md'));
  for (const file of ['../../secret.txt', 'page.md']) {
    expect(await port().readItemFile({ path: item } as PaperRecord, file)).toEqual({ status: 'missing' });
  }
  expect(await port().listItemFiles({ path: item } as PaperRecord, ['../../secret.txt', 'page.md'])).toEqual([]);
});

it('lists the stored files that are there, in the order asked', async () => {
  const item = path.join(papersRoot, 'y');
  await fs.mkdir(item);
  await fs.writeFile(path.join(item, 'page.txt'), 'text');
  expect(await port().listItemFiles({ path: item } as PaperRecord, ['page.md', 'page.txt'])).toEqual([{ path: 'page.txt', bytes: 4 }]);
});

it('says why a commit cannot be had, as a failure or a rejection', async () => {
  const item = { id: 'r', path: path.join(papersRoot, 'r') } as PaperRecord;
  expect(await port().fetchSnapshot(item, signal)).toMatchObject({ status: 'failed' });
  await expect(port().hashRepoFiles(item, ['a'], signal)).rejects.toThrow();
});
