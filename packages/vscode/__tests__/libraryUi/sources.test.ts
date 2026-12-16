/** The list host's answers about sources: the picker it opens itself, results, cancelling, and which page opens each kind. */
import * as vscode from 'vscode';
import type { PaperRecord, SourceAddForm } from '@labshelf/core';
import { answerListMessage, type ListHostContext } from '../../src/libraryUi/handlers';
import type { SourcesPort } from '../../src/libraryUi/sources';

const SHA = 'b'.repeat(64);
const item = (id: string, extra: Partial<PaperRecord>): PaperRecord => ({ id, title: id, path: `/lib/papers/${id}`, citeKey: id, status: 'unread', ...extra });
const ITEMS: PaperRecord[] = [
  item('repo', { kind: 'repo', source: { kind: 'repo', origin: 'https://github.com/o/r', commit: 'a'.repeat(40) } }),
  item('web', { kind: 'web' }), item('log', { kind: 'transcript' }), item('talk', { kind: 'talk', source: { kind: 'talk', url: 'https://example.org/t' } }),
  item('data', { kind: 'dataset', source: { kind: 'dataset', files: [{ path: 'a.csv', bytes: 1, sha256: SHA, stored: true }, { path: 'b.bin', bytes: 2, sha256: SHA, stored: false }] } }),
];

function setup(overrides: Partial<SourcesPort> = {}, withPort = true) {
  const port: jest.Mocked<SourcesPort> = {
    add: jest.fn(async () => ({ status: 'added' as const, id: 'n', title: 'N', notices: [] })), addVersion: jest.fn(async () => ({ status: 'duplicate' as const, id: 'repo' })),
    checkForUpdate: jest.fn(async () => ({ status: 'checked' as const, commit: 'c', changed: false })), verify: jest.fn(async () => ({ status: 'checked' as const, files: [] })),
    listRepoFiles: jest.fn(), readRepoFile: jest.fn(), readItemFile: jest.fn(), listItemFiles: jest.fn(), hashRepoFiles: jest.fn(), fetchSnapshot: jest.fn(),
    ...overrides,
  } as jest.Mocked<SourcesPort>;
  const show = jest.fn(async () => undefined);
  const post = jest.fn(async (_message: unknown) => undefined);
  const notice = jest.fn();
  const ctx = {
    deps: { logger: { log: jest.fn(async () => {}), error: jest.fn(async () => {}) }, ...(withPort ? { sources: port, sourceViewer: { show } } : {}) },
    paths: () => ({ root: '/lib/papers', fromUi: (ui: string) => `/lib/${ui}` }), papers: async (ids: string[]) => ITEMS.filter((p) => ids.includes(p.id)), post, notice,
  } as unknown as ListHostContext;
  const add = (form: SourceAddForm): Promise<void> => answerListMessage(ctx, { type: 'source.add', requestId: 'r1', folder: 'papers/ML', form });
  return { port, show, post, notice, ctx, add };
}

const picker = vscode.window as unknown as { showOpenDialog: jest.Mock };
beforeEach(() => {
  picker.showOpenDialog = jest.fn(async () => undefined);
  (vscode.env as unknown as { openExternal: jest.Mock }).openExternal = jest.fn(async () => true);
});

describe('adding a source', () => {
  it('adds a repo into the folder in view without a picker', async () => {
    const { add, port, post } = setup();
    await add({ kind: 'repo', origin: 'https://github.com/o/r' });
    expect(picker.showOpenDialog).not.toHaveBeenCalled();
    expect(port.add).toHaveBeenCalledWith({ kind: 'repo', origin: 'https://github.com/o/r' }, [], '/lib/papers/ML', expect.any(AbortSignal));
    expect(post).toHaveBeenCalledWith({ type: 'source.addResult', requestId: 'r1', result: { status: 'added', id: 'n', title: 'N', notices: [] } });
  });

  it('asks for the files of a dataset itself, and a closed picker adds nothing', async () => {
    const { add, port, post } = setup();
    picker.showOpenDialog.mockResolvedValueOnce([{ fsPath: '/data/a.csv' }]);
    await add({ kind: 'dataset', title: 'D', pick: 'files' });
    expect(port.add).toHaveBeenCalledWith(expect.anything(), ['/data/a.csv'], expect.anything(), expect.anything());
    port.add.mockClear();
    await add({ kind: 'dataset', title: 'D', pick: 'folder' });
    expect(picker.showOpenDialog).toHaveBeenLastCalledWith(expect.objectContaining({ canSelectFolders: true }));
    expect(port.add).not.toHaveBeenCalled();
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ result: { status: 'cancelled' } }));
  });

  it('cancels the running add', async () => {
    const { ctx, add, post } = setup({ add: jest.fn((_form, _paths, _dir, signal) => new Promise((resolve) => { signal.addEventListener('abort', () => resolve({ status: 'cancelled' })); })) });
    const running = add({ kind: 'web', url: 'https://a.org' });
    await new Promise((resolve) => setImmediate(resolve));
    await answerListMessage(ctx, { type: 'source.cancel', requestId: 'r1' });
    await running;
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ result: { status: 'cancelled' } }));
  });

  it('answers with a failure where the window has no sources', async () => {
    const { add, post } = setup({}, false);
    await add({ kind: 'talk', title: 'T' });
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ result: expect.objectContaining({ status: 'failed' }) }));
  });
});

it('answers the checks of a repo and a dataset', async () => {
  const { ctx, post } = setup();
  await answerListMessage(ctx, { type: 'source.checkUpdate', id: 'repo' });
  await answerListMessage(ctx, { type: 'source.verify', id: 'data' });
  expect(post.mock.calls.map(([m]) => (m as { type: string }).type)).toEqual(['source.updateResult', 'source.verifyResult']);
});

describe('opening a source', () => {
  const open = async (id: string, file?: string, withPort = true) => {
    const s = setup({}, withPort);
    await answerListMessage(s.ctx, { type: 'source.open', id, ...(file === undefined ? {} : { file }) });
    return s;
  };

  it('shows a repo, a page, a transcript and a dataset in the viewer', async () => {
    for (const id of ['repo', 'web', 'log', 'data']) {
      expect((await open(id)).show).toHaveBeenCalledWith(expect.objectContaining({ id }), undefined);
    }
  });

  it('shows only the stored files a dataset declares', async () => {
    expect((await open('data', 'a.csv')).show).toHaveBeenCalledWith(expect.objectContaining({ id: 'data' }), 'a.csv');
    for (const file of ['b.bin', 'metadata.yaml']) {
      const { show, notice } = await open('data', file);
      expect(show).not.toHaveBeenCalled();
      expect(notice).toHaveBeenCalledWith('info', expect.stringContaining(file));
    }
  });

  it('opens the link of a talk, and says so where the window has no sources', async () => {
    await open('talk');
    expect(vscode.env.openExternal).toHaveBeenCalledTimes(1);
    expect((await open('repo', undefined, false)).notice).toHaveBeenCalledWith('info', expect.stringContaining('cannot add or read sources'));
  });
});
