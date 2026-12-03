/** "Import Library from Zotero, Mendeley or Paperpile…": the source pick, the preview, the confirmation, the apply and its feedback, driven with fakes over the real core. */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { PDFDocument } from 'pdf-lib';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import type { MigrationLibrary } from '@labshelf/core';
import { ZoteroLockedError } from '@labshelf/core/node';
import { answerImportConfirm, cancelLibraryTask, runLibraryImport } from '../../src/command/importLibrary';
import type { ImportLibraryDeps } from '../../src/command/importLibrary';
import { exportLibrary } from '../../src/command/exportLibrary';
import { registerLibraryImportCommands } from '../../src/command/node/libraryImportCommands';
import { makeGlue, pdfBytes, PAPERS_ROOT } from '../library/paperServiceHarness';
import type { Glue } from '../library/paperServiceHarness';

const LOCKED = 'Zotero is open and holds its database. Quit Zotero and try again.';

const BIB = `
@article{lee2020study,
  title = {A Study of Things},
  author = {Lee, Alice},
  year = {2020},
  journal = {Journal of Tests},
  file = {A.pdf:files/a.pdf:application/pdf}
}

@inproceedings{kim2021second,
  title = {Second Paper},
  author = {Kim, Bo},
  year = {2021},
  file = {B.pdf:files/b.pdf:application/pdf}
}
`;

interface Preview {
  requestId: string;
  sourceLabel: string;
  rootFolder: string;
  counts: Record<string, number>;
  items: Array<{ title: string; state: string; folder: string; problem?: string }>;
}

const roots: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labshelf-import-'));
  roots.push(dir);
  return dir;
}

function writeZip(dir: string, name = 'My Library.zip'): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, zipSync({ 'library.bib': strToU8(BIB), 'files/a.pdf': pdfBytes('a'), 'files/b.pdf': pdfBytes('b') }));
  return file;
}

function writeExportFolder(dir: string): void {
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'first.bib'), '@article{first2019, title = {First File Paper}, author = {Ng, Cy}, year = {2019}}\n');
  fs.writeFileSync(path.join(dir, 'second.bib'), BIB);
  fs.writeFileSync(path.join(dir, 'files', 'a.pdf'), pdfBytes('a'));
  fs.writeFileSync(path.join(dir, 'files', 'b.pdf'), pdfBytes('b'));
}

const pick = (...files: string[]): void => {
  (vscode.window.showOpenDialog as jest.Mock).mockResolvedValue(files.length ? files.map((file) => vscode.Uri.file(file)) : undefined);
};

interface Harness {
  glue: Glue;
  deps: ImportLibraryDeps;
  post: jest.Mock;
  executeCommand: jest.Mock;
  reindex: jest.Mock;
}

function harness(extra: Partial<ImportLibraryDeps> = {}, homeDir = tempDir()): Harness {
  const glue = makeGlue();
  const post = jest.fn(async () => undefined);
  const executeCommand = jest.fn(async () => undefined);
  const reindex = jest.fn(() => glue.reindex());
  const deps: ImportLibraryDeps = {
    services: {
      mutations: glue.ctx,
      paperService: glue.service,
      library: glue.store,
      reindexLibrary: reindex,
      logger: glue.ctx.logger,
      paperDataStore: { importAnnotations: async () => [] },
    },
    view: { post },
    window: vscode.window,
    commands: { executeCommand } as never,
    homeDir,
    ...extra,
  };
  return { glue, deps, post, executeCommand, reindex };
}

async function waitFor<T>(read: () => T | undefined, what: string): Promise<T> {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const value = read();
    if (value !== undefined) { return value; }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const previewsOf = (post: jest.Mock): Preview[] =>
  post.mock.calls.map(([message]) => message as { type: string; preview: Preview }).filter((message) => message.type === 'importLibraryPreview').map((message) => message.preview);

const waitForPreview = (post: jest.Mock, index = 0): Promise<Preview> => waitFor(() => previewsOf(post)[index], `preview ${index}`);

const shown = (): string[] =>
  [vscode.window.showInformationMessage, vscode.window.showWarningMessage, vscode.window.showErrorMessage]
    .flatMap((fn) => (fn as jest.Mock).mock.calls.map(([text]) => String(text)));

const titlesOf = (glue: Glue): string[] => glue.rows.map((row) => row.title).sort();

const progressWith = (token: Partial<vscode.CancellationToken>, report = jest.fn()) =>
  (vscode.window.withProgress as jest.Mock).mockImplementation(async (_options, task) => task({ report }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => {} }), ...token }));

beforeEach(() => {
  jest.clearAllMocks();
  for (const fn of [vscode.window.showOpenDialog, vscode.window.showSaveDialog, vscode.window.showErrorMessage, vscode.window.showInformationMessage, vscode.window.showWarningMessage]) {
    (fn as jest.Mock).mockReset().mockResolvedValue(undefined);
  }
  progressWith({});
});

afterAll(() => {
  for (const dir of roots) { fs.rmSync(dir, { recursive: true, force: true }); }
});

describe('runLibraryImport — a zipped BibTeX export', () => {
  it('4.2a posts the preview of the zip to the library view and writes nothing until it is confirmed', async () => {
    const { deps, post, glue } = harness();
    pick(writeZip(tempDir()));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);

    expect(post.mock.calls[0]![0]).toMatchObject({ type: 'importLibraryPreview' });
    expect(preview.requestId).toEqual(expect.any(String));
    expect(preview.requestId).not.toBe('');
    expect(preview.sourceLabel).toBe('My Library.zip');
    expect(preview.rootFolder).toMatch(/^From /);
    expect(preview.counts).toMatchObject({ new: 2, held: 0, problems: 0 });
    expect(preview.items.map((item) => ({ title: item.title, state: item.state }))).toEqual([
      { title: 'A Study of Things', state: 'new' },
      { title: 'Second Paper', state: 'new' },
    ]);
    expect(glue.rows).toEqual([]);

    answerImportConfirm(preview.requestId, false);
    await run;
  });

  it('4.2a creates the From folder with the papers and their PDFs once confirmed', async () => {
    const { deps, post, glue } = harness();
    pick(writeZip(tempDir()));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);
    answerImportConfirm(preview.requestId, true);
    const result = await run;

    expect(result).toMatchObject({ cancelled: false, rootFolder: preview.rootFolder });
    expect(result!.outcomes.map((outcome) => outcome.status)).toEqual(['added', 'added']);
    expect(await glue.fs.exists(`${PAPERS_ROOT}/${preview.rootFolder}`)).toBe(true);
    expect(titlesOf(glue)).toEqual(['A Study of Things', 'Second Paper']);
    for (const row of glue.rows) {
      expect(row.path.startsWith(`${PAPERS_ROOT}/${preview.rootFolder}/`)).toBe(true);
      expect(await glue.fs.exists(`${row.path}/paper.pdf`)).toBe(true);
    }
  });

  it('4.2a reindexes, summarises with the shared counts and reveals the new folder', async () => {
    const { deps, post, executeCommand, reindex } = harness();
    pick(writeZip(tempDir()));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);
    answerImportConfirm(preview.requestId, true);
    await run;

    expect(reindex).toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith('LabShelf: 2 added');
    expect(executeCommand).toHaveBeenCalledWith('labshelf.openListTab', { label: preview.rootFolder, dirPath: path.join(PAPERS_ROOT, preview.rootFolder) });
  });

  it('4.2a posts no progress or done messages to the view, the notification carries them', async () => {
    const { deps, post } = harness();
    pick(writeZip(tempDir()));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);
    answerImportConfirm(preview.requestId, true);
    await run;

    expect(post.mock.calls.map(([message]) => (message as { type: string }).type)).toEqual(['importLibraryPreview']);
  });

  it('4.2a applies inside a cancellable LabShelf notification that names each paper', async () => {
    const report = jest.fn();
    progressWith({}, report);
    const { deps, post } = harness();
    pick(writeZip(tempDir()));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);
    answerImportConfirm(preview.requestId, true);
    await run;

    expect((vscode.window.withProgress as jest.Mock).mock.calls[0]![0]).toMatchObject({
      location: vscode.ProgressLocation.Notification, title: 'LabShelf', cancellable: true,
    });
    const messages = report.mock.calls.map(([step]) => String((step as { message?: string }).message));
    expect(messages).toEqual(expect.arrayContaining([expect.stringMatching(/^Importing \d+ of 2: "A Study of Things"$/), expect.stringMatching(/^Importing \d+ of 2: "Second Paper"$/)]));
  });

  it('4.2a writes nothing and posts nothing more when the preview is not confirmed', async () => {
    const { deps, post, glue, reindex } = harness();
    pick(writeZip(tempDir()));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);
    answerImportConfirm(preview.requestId, false);

    expect(await run).toBeUndefined();
    expect(glue.rows).toEqual([]);
    expect(await glue.fs.listDir(PAPERS_ROOT)).toEqual([]);
    expect(post).toHaveBeenCalledTimes(1);
    expect(vscode.window.withProgress).not.toHaveBeenCalled();
    expect(reindex).not.toHaveBeenCalled();
    expect(shown()).toEqual([]);
  });

  it('4.2a cancelLibraryTask on a waiting preview resolves it as not confirmed', async () => {
    const { deps, post, glue } = harness();
    pick(writeZip(tempDir()));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);
    cancelLibraryTask(preview.requestId);

    expect(await run).toBeUndefined();
    expect(await glue.fs.listDir(PAPERS_ROOT)).toEqual([]);
  });

  it('4.2a ignores an unknown requestId in both answers and keeps the waiting preview alive', async () => {
    const { deps, post, glue } = harness();
    pick(writeZip(tempDir()));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);
    expect(() => answerImportConfirm('no-such-request', true)).not.toThrow();
    expect(() => cancelLibraryTask('no-such-request')).not.toThrow();
    expect(glue.rows).toEqual([]);

    answerImportConfirm(preview.requestId, true);
    expect(await run).toMatchObject({ cancelled: false });
    expect(titlesOf(glue)).toEqual(['A Study of Things', 'Second Paper']);
  });

  it('4.2a starting a new import while a preview waits resolves the old one as not confirmed', async () => {
    const { deps, post, glue } = harness();
    pick(writeZip(tempDir()));

    const first = runLibraryImport(deps);
    const firstPreview = await waitForPreview(post, 0);
    const second = runLibraryImport(deps);
    const secondPreview = await waitForPreview(post, 1);

    expect(await first).toBeUndefined();
    expect(secondPreview.requestId).not.toBe(firstPreview.requestId);
    expect(glue.rows).toEqual([]);

    answerImportConfirm(secondPreview.requestId, true);
    expect(await second).toMatchObject({ cancelled: false });
    expect(titlesOf(glue)).toEqual(['A Study of Things', 'Second Paper']);
  });

  it('4.2a stops and says so when the notification is cancelled', async () => {
    progressWith({ onCancellationRequested: (listener: (event: unknown) => unknown) => { listener(undefined); return { dispose: () => {} }; } } as never);
    const { deps, post, glue } = harness();
    pick(writeZip(tempDir()));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);
    answerImportConfirm(preview.requestId, true);
    const result = await run;

    expect(result).toMatchObject({ cancelled: true });
    expect(glue.rows).toEqual([]);
    expect(shown().some((text) => text.startsWith('LabShelf: Import cancelled. '))).toBe(true);
  });

  it('4.2a aborts the apply when cancelLibraryTask arrives during it', async () => {
    const { deps, post, glue } = harness();
    pick(writeZip(tempDir()));
    let requestId = '';
    (vscode.window.withProgress as jest.Mock).mockImplementation(async (_options, task) => {
      cancelLibraryTask(requestId);
      return task({ report: jest.fn() }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => {} }) });
    });

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);
    requestId = preview.requestId;
    answerImportConfirm(preview.requestId, true);
    const result = await run;

    expect(result).toMatchObject({ cancelled: true });
    expect(glue.rows).toEqual([]);
  });
});

describe('runLibraryImport — the source pick', () => {
  it('4.2a asks for a file or a folder with the documented title, filters and no default when ~/Zotero is missing', async () => {
    const { deps, post } = harness();
    pick();

    expect(await runLibraryImport(deps)).toBeUndefined();

    const options = (vscode.window.showOpenDialog as jest.Mock).mock.calls[0]![0];
    expect(options).toMatchObject({
      canSelectFiles: true,
      canSelectFolders: true,
      title: 'Choose a Zotero data folder, an export folder, a .zip or a .bib/.ris/.json file',
    });
    const extensions = Object.values(options.filters as Record<string, string[]>).flat().map((extension) => extension.replace(/^\./, ''));
    expect(extensions).toEqual(expect.arrayContaining(['bib', 'ris', 'json', 'rdf', 'zip', 'sqlite']));
    expect(options.defaultUri).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
    expect(shown()).toEqual([]);
  });

  it('4.2a starts the dialog at ~/Zotero when that folder exists', async () => {
    const home = tempDir();
    fs.mkdirSync(path.join(home, 'Zotero'));
    const { deps } = harness({}, home);
    pick();

    await runLibraryImport(deps);

    const options = (vscode.window.showOpenDialog as jest.Mock).mock.calls[0]![0];
    expect(options.defaultUri.fsPath).toBe(path.join(home, 'Zotero'));
  });

  it('4.2a imports the picked file, not the first export file of its folder', async () => {
    const folder = tempDir();
    writeExportFolder(folder);
    const { deps, post, glue } = harness();
    pick(path.join(folder, 'second.bib'));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);

    expect(preview.sourceLabel).toBe('second.bib');
    expect(preview.items.map((item) => item.title)).toEqual(['A Study of Things', 'Second Paper']);
    answerImportConfirm(preview.requestId, true);
    await run;
    expect(titlesOf(glue)).toEqual(['A Study of Things', 'Second Paper']);
    for (const row of glue.rows) { expect(await glue.fs.exists(`${row.path}/paper.pdf`)).toBe(true); }
  });

  it('4.2a reads a picked export folder through its detected file', async () => {
    const folder = path.join(tempDir(), 'Export');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'library.bib'), BIB);
    const { deps, post } = harness();
    pick(folder);

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);

    expect(preview.sourceLabel).toBe('Export');
    expect(preview.counts).toMatchObject({ new: 2 });
    answerImportConfirm(preview.requestId, false);
    await run;
  });

  it('4.2a says nothing was found in a folder with no export and writes nothing', async () => {
    const folder = path.join(tempDir(), 'Empty Place');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'notes.md'), 'nothing to see');
    const { deps, post, glue } = harness();
    pick(folder);

    expect(await runLibraryImport(deps)).toBeUndefined();

    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
      'LabShelf: Nothing to import in Empty Place. Choose a Zotero data folder, an export folder, a .zip or a .bib/.ris/.json file.',
    );
    expect(post).not.toHaveBeenCalled();
    expect(await glue.fs.listDir(PAPERS_ROOT)).toEqual([]);
  });
});

describe('runLibraryImport — a Zotero data folder', () => {
  const zoteroLibrary = (): MigrationLibrary => ({
    source: { kind: 'zotero', name: 'Zotero' },
    collections: [],
    items: [{
      key: 'K1', entryType: 'article', tags: [], keywords: [], collectionKeys: [], notes: [], attachments: [], annotations: [],
      fields: { title: 'From The Database', authors: ['Lee, Alice'], year: 2020 },
    }],
    problems: [],
  });

  function zoteroFolder(): string {
    const folder = path.join(tempDir(), 'zdata');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'zotero.sqlite'), '');
    return folder;
  }

  it('4.2b shows the quit-Zotero message, posts no preview and writes nothing when the database is locked', async () => {
    const readZoteroDatabase = jest.fn(async () => { throw new ZoteroLockedError(LOCKED); });
    const { deps, post, glue, reindex } = harness({ readZoteroDatabase });
    pick(zoteroFolder());

    expect(await runLibraryImport(deps)).toBeUndefined();

    expect(readZoteroDatabase).toHaveBeenCalledTimes(1);
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(`LabShelf: ${LOCKED}`);
    expect(post).not.toHaveBeenCalled();
    expect(glue.rows).toEqual([]);
    expect(await glue.fs.listDir(PAPERS_ROOT)).toEqual([]);
    expect(vscode.window.withProgress).not.toHaveBeenCalled();
    expect(reindex).not.toHaveBeenCalled();
  });

  it('4.2b lets any other read error go to the command runner', async () => {
    const readZoteroDatabase = jest.fn(async () => { throw new Error('schema too old'); });
    const { deps, post } = harness({ readZoteroDatabase });
    pick(zoteroFolder());

    await expect(runLibraryImport(deps)).rejects.toThrow('schema too old');
    expect(post).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });

  it('4.2a reads the folder with the Zotero reader and labels the preview Zotero', async () => {
    const folder = zoteroFolder();
    const readZoteroDatabase = jest.fn(async () => zoteroLibrary());
    const { deps, post } = harness({ readZoteroDatabase });
    pick(folder);

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);

    expect(readZoteroDatabase).toHaveBeenCalledWith(folder, expect.anything());
    expect(preview.sourceLabel).toBe('Zotero');
    expect(preview.rootFolder).toBe('From Zotero');
    expect(preview.items.map((item) => item.title)).toEqual(['From The Database']);
    answerImportConfirm(preview.requestId, false);
    await run;
  });

  it('4.2a reads the folder of a picked zotero.sqlite', async () => {
    const folder = zoteroFolder();
    const readZoteroDatabase = jest.fn(async () => zoteroLibrary());
    const { deps, post } = harness({ readZoteroDatabase });
    pick(path.join(folder, 'zotero.sqlite'));

    const run = runLibraryImport(deps);
    const preview = await waitForPreview(post);

    expect(readZoteroDatabase).toHaveBeenCalledWith(folder, expect.anything());
    answerImportConfirm(preview.requestId, false);
    await run;
  });
});

describe('registerLibraryImportCommands', () => {
  const commandHandler = (id: string): ((args?: unknown) => Promise<void>) => {
    const registered = (vscode.commands.registerCommand as jest.Mock).mock.calls.find(([name]) => name === id);
    if (!registered) { throw new Error(`${id} was not registered`); }
    return registered[1];
  };

  const register = (services: unknown) => {
    const context = { subscriptions: [] } as unknown as vscode.ExtensionContext;
    registerLibraryImportCommands(context, jest.fn(async () => services) as never);
    return context;
  };

  it('A8 registers labshelf.importLibrary, labshelf.exportLibrary and the two internal task commands', () => {
    const context = register(null);

    const names = (vscode.commands.registerCommand as jest.Mock).mock.calls.map(([name]) => name);
    expect(names).toEqual(expect.arrayContaining(['labshelf.importLibrary', 'labshelf.exportLibrary', 'labshelf.answerImportConfirm', 'labshelf.cancelLibraryTask']));
    expect(context.subscriptions.length).toBeGreaterThanOrEqual(4);
  });

  it('A8 leaves labshelf.addPaper and labshelf.addPaperByIdentifier to registerImportCommands', () => {
    register(null);

    const names = (vscode.commands.registerCommand as jest.Mock).mock.calls.map(([name]) => name);
    expect(names).not.toContain('labshelf.addPaper');
    expect(names).not.toContain('labshelf.addPaperByIdentifier');
  });

  it('A8 does nothing when no library is open', async () => {
    register(null);

    await commandHandler('labshelf.importLibrary')();

    expect(vscode.window.showOpenDialog).not.toHaveBeenCalled();
  });

  it('A8 runs the import from the command and posts the preview through the list tab command', async () => {
    const { deps, glue } = harness();
    register(deps.services);
    pick(writeZip(tempDir()));

    const run = commandHandler('labshelf.importLibrary')();
    const posted = await waitFor(
      () => (vscode.commands.executeCommand as jest.Mock).mock.calls.find(([name]) => name === 'labshelf.postToListTab'),
      'the preview posted to the list tab',
    );
    const message = posted[1] as { type: string; preview: Preview };
    expect(message.type).toBe('importLibraryPreview');
    expect(message.preview.counts).toMatchObject({ new: 2 });

    answerImportConfirm(message.preview.requestId, true);
    await run;

    expect(titlesOf(glue)).toEqual(['A Study of Things', 'Second Paper']);
  });

  it('A8 reports a failing import through the command runner instead of throwing', async () => {
    const { deps } = harness();
    register(deps.services);
    (vscode.window.showOpenDialog as jest.Mock).mockRejectedValue(new Error('dialog broke'));

    await expect(commandHandler('labshelf.importLibrary')()).resolves.toBeUndefined();

    expect(shown().some((text) => text.includes('LabShelf command failed') && text.includes('dialog broke'))).toBe(true);
  });

  /** Services for the export: a seeded library (a paper in Thesis/ with a highlight, one at the root) with real PDFs. */
  const exportServices = async () => {
    const glue = makeGlue();
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const original = await doc.save({ useObjectStreams: false });
    await glue.seed('thesis1', { title: 'Deep learning', authors: ['Smith, Jane'], year: 2020, hasPdf: false }, `${PAPERS_ROOT}/Thesis`);
    await glue.seed('loose1', { title: 'Loose paper', authors: ['Jones, Bob'], year: 2019, hasPdf: false });
    await glue.fs.writeFile(`${PAPERS_ROOT}/Thesis/thesis1/paper.pdf`, original);
    await glue.fs.writeFile(`${PAPERS_ROOT}/loose1/paper.pdf`, original);
    const highlight = {
      id: 'hl-1', paperId: 'thesis1', type: 'highlight', pageNumber: 1, content: 'selected text', color: 'yellow',
      position: { x: 0.1, y: 0.2, width: 0.5, height: 0.05 }, createdAt: '2024-01-02T03:04:05.000Z', updatedAt: '2024-03-05T10:20:30.000Z',
    };
    const services = {
      mutations: glue.ctx,
      paperService: glue.service,
      paperDataStore: { getAnnotations: async (id: string) => (id === 'thesis1' ? [highlight] : []) },
      logger: glue.ctx.logger,
    };
    return { services, original };
  };

  const saveTo = (): string => {
    const target = path.join(tempDir(), 'routed.zip');
    (vscode.window.showSaveDialog as jest.Mock).mockResolvedValue(vscode.Uri.file(target));
    return target;
  };

  const unzipped = (file: string): Record<string, Uint8Array> => unzipSync(new Uint8Array(fs.readFileSync(file)));
  const pdfEntries = (entries: Record<string, Uint8Array>): string[] => Object.keys(entries).filter((name) => name.endsWith('.pdf')).sort();

  it('A8 routes labshelf.exportLibrary to the export function, which asks where to save the zip', async () => {
    const { services } = await exportServices();
    register(services);

    await commandHandler('labshelf.exportLibrary')({ folder: undefined, embedHighlights: true });

    expect(vscode.window.showSaveDialog).toHaveBeenCalledTimes(1);
    expect(shown()).not.toContain('Export is not ready yet.');
  });

  it('A8 does nothing for labshelf.exportLibrary when no library is open', async () => {
    register(null);

    await commandHandler('labshelf.exportLibrary')({ embedHighlights: true });

    expect(vscode.window.showSaveDialog).not.toHaveBeenCalled();
  });

  it('A8 writes the library zip at the chosen path from labshelf.exportLibrary', async () => {
    const { services } = await exportServices();
    register(services);
    const target = saveTo();

    await commandHandler('labshelf.exportLibrary')({ embedHighlights: true });

    const entries = unzipped(target);
    expect(Object.keys(entries)).toEqual(expect.arrayContaining(['library.bib', 'README.txt']));
    expect(pdfEntries(entries)).toHaveLength(2);
  });

  it('A8 passes the folder of labshelf.exportLibrary to the export', async () => {
    const { services } = await exportServices();
    register(services);
    const target = saveTo();

    await commandHandler('labshelf.exportLibrary')({ folder: `${PAPERS_ROOT}/Thesis`, embedHighlights: true });

    const entries = unzipped(target);
    expect(strFromU8(entries['library.bib']!)).not.toContain('Loose paper');
    expect(pdfEntries(entries)).toHaveLength(1);
  });

  it('A8 passes embedHighlights false of labshelf.exportLibrary to the export', async () => {
    const { services, original } = await exportServices();
    register(services);
    const target = saveTo();

    await commandHandler('labshelf.exportLibrary')({ embedHighlights: false });

    const entries = unzipped(target);
    for (const name of pdfEntries(entries)) { expect(Buffer.from(entries[name]!).equals(Buffer.from(original))).toBe(true); }
  });

  it('A8 embeds the highlights when labshelf.exportLibrary gets no embedHighlights', async () => {
    const { services, original } = await exportServices();
    register(services);
    const target = saveTo();

    await commandHandler('labshelf.exportLibrary')();

    const entries = unzipped(target);
    const withHighlight = pdfEntries(entries).find((name) => name.startsWith('files/Thesis/'))!;
    expect(Buffer.from(entries[withHighlight]!).equals(Buffer.from(original))).toBe(false);
  });
});

describe('exportLibrary', () => {
  it('A8 asks where to save the zip instead of saying export is not ready', async () => {
    const glue = makeGlue();
    const homeDir = tempDir();

    const result = await exportLibrary({
      services: { mutations: glue.ctx, paperService: glue.service, paperDataStore: { getAnnotations: async () => [] }, logger: glue.ctx.logger },
      window: vscode.window,
      commands: { executeCommand: jest.fn(async () => undefined) } as never,
      homeDir,
      now: () => new Date(2026, 4, 7, 12, 0, 0),
    }, { embedHighlights: true });

    expect(result).toBeUndefined();
    expect(shown()).not.toContain('Export is not ready yet.');
    const options = (vscode.window.showSaveDialog as jest.Mock).mock.calls[0]![0] as vscode.SaveDialogOptions;
    expect(options.defaultUri!.fsPath).toBe(path.join(homeDir, 'Downloads', 'LabShelf library 2026-05-07.zip'));
  });
});
