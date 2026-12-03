/** "Export Library…": the save dialog, the zip written at the chosen path, the embed choice, the folder scope, progress, cancel and the Reveal button, driven with fakes over the real core. */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDict, PDFDocument } from 'pdf-lib';

import type { Annotation } from '@labshelf/core';
import { exportLibrary } from '../../src/command/exportLibrary';
import type { ExportLibraryDeps } from '../../src/command/exportLibrary';
import { makeGlue, PAPERS_ROOT } from '../library/paperServiceHarness';
import type { Glue } from '../library/paperServiceHarness';

const roots: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labshelf-export-'));
  roots.push(dir);
  return dir;
}

/** A real one-page PDF, so highlights can be embedded into it. */
async function realPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  return doc.save({ useObjectStreams: false });
}

function highlight(paperId: string): Annotation {
  return {
    id: `hl-${paperId}`, paperId, type: 'highlight', pageNumber: 1, content: 'selected text', color: 'yellow',
    position: { x: 0.1, y: 0.2, width: 0.5, height: 0.05 },
    createdAt: '2024-01-02T03:04:05.000Z', updatedAt: '2024-03-05T10:20:30.000Z',
  };
}

/** The /Annots of the first page of a PDF. */
async function annotationCount(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const annots = doc.getPages()[0]!.node.Annots();
  if (!annots) { return 0; }
  let count = 0;
  for (let i = 0; i < annots.size(); i += 1) { annots.lookup(i, PDFDict); count += 1; }
  return count;
}

interface Harness {
  glue: Glue;
  deps: ExportLibraryDeps;
  executeCommand: jest.Mock;
  homeDir: string;
  /** Where the save dialog answers with. */
  target: string;
  originalPdf: Uint8Array;
}

/** Two papers: `thesis1` under Thesis/ (with a highlight) and `loose1` at the library root, each with a real PDF. */
async function harness(extra: Partial<ExportLibraryDeps> = {}): Promise<Harness> {
  const glue = makeGlue();
  const homeDir = tempDir();
  const originalPdf = await realPdf();
  await glue.seed('thesis1', { title: 'Deep learning', authors: ['Smith, Jane'], year: 2020, hasPdf: false }, `${PAPERS_ROOT}/Thesis`);
  await glue.seed('loose1', { title: 'Loose paper', authors: ['Jones, Bob'], year: 2019, hasPdf: false });
  await glue.fs.writeFile(`${PAPERS_ROOT}/Thesis/thesis1/paper.pdf`, originalPdf);
  await glue.fs.writeFile(`${PAPERS_ROOT}/loose1/paper.pdf`, originalPdf);
  const executeCommand = jest.fn(async () => undefined);
  const target = path.join(tempDir(), 'out.zip');
  (vscode.window.showSaveDialog as jest.Mock).mockResolvedValue(vscode.Uri.file(target));
  const deps: ExportLibraryDeps = {
    services: {
      mutations: glue.ctx,
      paperService: glue.service,
      paperDataStore: { getAnnotations: async (id: string) => (id === 'thesis1' ? [highlight('thesis1')] : []) },
      logger: glue.ctx.logger,
    },
    window: vscode.window,
    commands: { executeCommand } as never,
    homeDir,
    now: () => new Date(2026, 4, 7, 12, 0, 0),
    ...extra,
  };
  return { glue, deps, executeCommand, homeDir, target, originalPdf };
}

const unzipFile = (file: string): Record<string, Uint8Array> => unzipSync(new Uint8Array(fs.readFileSync(file)));
const pdfNames = (entries: Record<string, Uint8Array>): string[] => Object.keys(entries).filter((name) => name.endsWith('.pdf')).sort();

const progressWith = (token: Partial<vscode.CancellationToken>, report = jest.fn()) =>
  (vscode.window.withProgress as jest.Mock).mockImplementation(async (_options, task) => task({ report }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => {} }), ...token }));

beforeEach(() => {
  jest.clearAllMocks();
  for (const fn of [vscode.window.showSaveDialog, vscode.window.showErrorMessage, vscode.window.showInformationMessage]) {
    (fn as jest.Mock).mockReset().mockResolvedValue(undefined);
  }
  progressWith({});
});

afterAll(() => {
  for (const dir of roots) { fs.rmSync(dir, { recursive: true, force: true }); }
});

describe('exportLibrary — the save dialog', () => {
  it('6.3a asks where to save, starting in Downloads at the bundle name of the day', async () => {
    const { deps, homeDir } = await harness();

    await exportLibrary(deps, { embedHighlights: true });

    expect(vscode.window.showSaveDialog).toHaveBeenCalledTimes(1);
    const options = (vscode.window.showSaveDialog as jest.Mock).mock.calls[0]![0] as vscode.SaveDialogOptions;
    expect(options.defaultUri!.fsPath).toBe(path.join(homeDir, 'Downloads', 'LabShelf library 2026-05-07.zip'));
    expect(options.filters).toEqual({ Zip: ['zip'] });
    expect(options.saveLabel).toBe('Export');
  });

  it('6.3a returns undefined and writes no file when the dialog is cancelled', async () => {
    const { deps, target } = await harness();
    (vscode.window.showSaveDialog as jest.Mock).mockResolvedValue(undefined);

    const result = await exportLibrary(deps, { embedHighlights: true });

    expect(result).toBeUndefined();
    expect(fs.existsSync(target)).toBe(false);
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
  });
});

describe('exportLibrary — the zip', () => {
  it('6.3a writes the zip at the chosen path and returns that path', async () => {
    const { deps, target } = await harness();

    const result = await exportLibrary(deps, { embedHighlights: true });

    expect(result).toBe(target);
    expect(fs.existsSync(target)).toBe(true);
  });

  it('6.3a puts library.bib with both papers in the zip', async () => {
    const { deps, target } = await harness();

    await exportLibrary(deps, { embedHighlights: true });

    const entries = unzipFile(target);
    expect(Object.keys(entries)).toEqual(expect.arrayContaining(['library.bib', 'library.rdf', 'library.ris', 'library.json', 'README.txt']));
    const bib = strFromU8(entries['library.bib']!);
    expect(bib).toContain('Deep learning');
    expect(bib).toContain('Loose paper');
  });

  it('6.3a puts each paper PDF under files/, the one in a folder under its folder path', async () => {
    const { deps, target } = await harness();

    await exportLibrary(deps, { embedHighlights: true });

    const names = pdfNames(unzipFile(target));
    expect(names).toHaveLength(2);
    expect(names.every((name) => name.startsWith('files/'))).toBe(true);
    expect(names.filter((name) => name.startsWith('files/Thesis/'))).toHaveLength(1);
  });

  it('6.3a writes the highlights of a paper as Markdown beside its PDF', async () => {
    const { deps, target } = await harness();

    await exportLibrary(deps, { embedHighlights: true });

    const names = Object.keys(unzipFile(target));
    expect(names.filter((name) => name.startsWith('files/Thesis/') && name.endsWith(' - highlights.md'))).toHaveLength(1);
  });

  it('6.3a reads the highlights through the sidecar store', async () => {
    const getAnnotations = jest.fn(async (id: string) => (id === 'thesis1' ? [highlight('thesis1')] : []));
    const { deps, target } = await harness();
    deps.services.paperDataStore = { getAnnotations };

    await exportLibrary(deps, { embedHighlights: true });

    expect(getAnnotations).toHaveBeenCalledWith('thesis1');
    expect(getAnnotations).toHaveBeenCalledWith('loose1');
    expect(fs.existsSync(target)).toBe(true);
  });
});

describe('exportLibrary — embedding highlights', () => {
  it('6.3a embeds the highlights into the exported PDF copy when embedding is on', async () => {
    const { deps, target } = await harness();

    await exportLibrary(deps, { embedHighlights: true });

    const entries = unzipFile(target);
    const withHighlight = pdfNames(entries).find((name) => name.startsWith('files/Thesis/'))!;
    expect(await annotationCount(entries[withHighlight]!)).toBe(1);
  });

  it('6.3a leaves the exported PDF bytes as they are when embedding is off', async () => {
    const { deps, target, originalPdf } = await harness();

    await exportLibrary(deps, { embedHighlights: false });

    const entries = unzipFile(target);
    for (const name of pdfNames(entries)) {
      expect(Buffer.from(entries[name]!).equals(Buffer.from(originalPdf))).toBe(true);
    }
  });

  it('6.3a never modifies the library PDF, embedding or not', async () => {
    const { deps, glue, originalPdf } = await harness();

    await exportLibrary(deps, { embedHighlights: true });

    const stored = await glue.fs.readFile(`${PAPERS_ROOT}/Thesis/thesis1/paper.pdf`);
    expect(Buffer.from(stored).equals(Buffer.from(originalPdf))).toBe(true);
  });
});

describe('exportLibrary — the folder', () => {
  it('6.3a exports only the papers under the folder given as an absolute disk path', async () => {
    const { deps, target } = await harness();

    await exportLibrary(deps, { folder: `${PAPERS_ROOT}/Thesis`, embedHighlights: true });

    const entries = unzipFile(target);
    const bib = strFromU8(entries['library.bib']!);
    expect(bib).toContain('Deep learning');
    expect(bib).not.toContain('Loose paper');
    expect(pdfNames(entries)).toHaveLength(1);
  });

  it('6.3a keeps the files of a folder export relative to that folder', async () => {
    const { deps, target } = await harness();

    await exportLibrary(deps, { folder: `${PAPERS_ROOT}/Thesis`, embedHighlights: true });

    expect(pdfNames(unzipFile(target)).every((name) => !name.includes('Thesis/'))).toBe(true);
  });

  it('6.3a exports the whole library when the folder is the library root', async () => {
    const { deps, target } = await harness();

    await exportLibrary(deps, { folder: PAPERS_ROOT, embedHighlights: true });

    expect(pdfNames(unzipFile(target))).toHaveLength(2);
  });
});

describe('exportLibrary — progress and cancel', () => {
  it('6.3a runs under a cancellable notification titled LabShelf', async () => {
    const { deps } = await harness();

    await exportLibrary(deps, { embedHighlights: true });

    expect(vscode.window.withProgress).toHaveBeenCalledWith(
      expect.objectContaining({ location: vscode.ProgressLocation.Notification, title: 'LabShelf', cancellable: true }),
      expect.any(Function),
    );
  });

  it('6.3a reports Exporting <done> of <total> as the papers are built', async () => {
    const report = jest.fn();
    progressWith({}, report);
    const { deps } = await harness();

    await exportLibrary(deps, { embedHighlights: true });

    const messages = report.mock.calls.map(([value]) => (value as { message?: string }).message);
    expect(messages).toContain('Exporting 0 of 2');
    expect(messages).toContain('Exporting 2 of 2');
  });

  it('6.3a stops without a file when the progress is cancelled while building', async () => {
    const listeners: Array<() => void> = [];
    const report = jest.fn(() => { listeners.forEach((listener) => listener()); });
    progressWith({
      isCancellationRequested: true,
      onCancellationRequested: ((listener: () => void) => { listeners.push(listener); return { dispose: () => {} }; }) as never,
    }, report);
    const { deps, target } = await harness();

    const result = await exportLibrary(deps, { embedHighlights: true });

    expect(result).toBeUndefined();
    expect(fs.existsSync(target)).toBe(false);
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });

  it('6.3a stops without a file when the progress is already cancelled', async () => {
    progressWith({
      isCancellationRequested: true,
      onCancellationRequested: ((listener: () => void) => { listener(); return { dispose: () => {} }; }) as never,
    });
    const { deps, target } = await harness();

    const result = await exportLibrary(deps, { embedHighlights: true });

    expect(result).toBeUndefined();
    expect(fs.existsSync(target)).toBe(false);
  });
});

describe('exportLibrary — the result', () => {
  it('6.3a tells how many papers were exported with a Reveal button', async () => {
    const { deps } = await harness();

    await exportLibrary(deps, { embedHighlights: true });

    expect(vscode.window.showInformationMessage).toHaveBeenCalledTimes(1);
    const [text, ...buttons] = (vscode.window.showInformationMessage as jest.Mock).mock.calls[0]! as string[];
    expect(text).toMatch(/^Exported 2 papers to /);
    expect(buttons).toEqual(['Reveal']);
  });

  it('6.3a reveals the file in the OS when Reveal is chosen', async () => {
    const { deps, executeCommand, target } = await harness();
    (vscode.window.showInformationMessage as jest.Mock).mockResolvedValue('Reveal');

    await exportLibrary(deps, { embedHighlights: true });

    const call = executeCommand.mock.calls.find(([name]) => name === 'revealFileInOS') as unknown as [string, vscode.Uri];
    expect(call).toBeDefined();
    expect(call[1].fsPath).toBe(target);
  });

  it('6.3a reveals nothing when the message is dismissed', async () => {
    const { deps, executeCommand } = await harness();

    await exportLibrary(deps, { embedHighlights: true });

    expect(executeCommand).not.toHaveBeenCalled();
  });

  it('6.3a counts only the exported papers when a folder is given', async () => {
    const { deps } = await harness();

    await exportLibrary(deps, { folder: `${PAPERS_ROOT}/Thesis`, embedHighlights: true });

    expect((vscode.window.showInformationMessage as jest.Mock).mock.calls[0]![0]).toMatch(/^Exported 1 papers? to /);
  });
});
