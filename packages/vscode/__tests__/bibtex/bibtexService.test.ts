import * as path from 'node:path';
import * as vscode from 'vscode';
import { BibtexService, createBibtexEntry } from '@labshelf/core';
import { VscodeFileSystem } from '../../src/library/fileSystem';
import type { PaperRecord } from '@labshelf/core';

function makePaper(overrides: Partial<PaperRecord> = {}): PaperRecord {
  return {
    id: 'test2024',
    title: 'A Test Paper',
    path: '/tmp/papers/test2024',
    citeKey: 'test2024',
    status: 'unread',
    ...overrides,
  };
}

let svc: BibtexService;

beforeEach(() => {
  jest.clearAllMocks();
  (vscode.workspace.fs.writeFile as jest.Mock).mockResolvedValue(undefined);
  (vscode.workspace.fs.createDirectory as jest.Mock).mockResolvedValue(undefined);
  svc = new BibtexService(new VscodeFileSystem('/tmp/labshelf-test', path, vscode.Uri.file));
});

describe('bibtexEntry', () => {
  it('generates a valid @article entry with citeKey', () => {
    const result = createBibtexEntry(makePaper());
    expect(result).toContain('@article{test2024,');
    expect(result).toContain('title = {A Test Paper}');
  });

  it('includes year when present', () => {
    const result = createBibtexEntry(makePaper({ year: 2024 }));
    expect(result).toContain('year = {2024}');
  });

  it('omits year when absent', () => {
    const result = createBibtexEntry(makePaper());
    expect(result).not.toContain('year =');
  });

  it('formats multiple authors with "and"', () => {
    const result = createBibtexEntry(makePaper({ authors: ['Alice Foo', 'Bob Bar'] }));
    expect(result).toContain('Alice Foo and Bob Bar');
  });

  it('writes no author field when the authors array is empty', () => {
    const result = createBibtexEntry(makePaper({ authors: [] }));
    expect(result).not.toContain('author =');
    expect(result).not.toContain('Unknown');
  });

  it('includes doi when present', () => {
    const result = createBibtexEntry(makePaper({ doi: '10.000/test' }));
    expect(result).toContain('doi = {10.000/test}');
  });

  it('keeps balanced curly braces in field values', () => {
    const result = createBibtexEntry(makePaper({ title: 'A {nested} title' }));
    expect(result).toContain('title = {A {nested} title}');
  });
});

// Writes land in a temp file that is renamed over the target, so the target is the rename's second argument.
const renameTargets = (): string[] =>
  (vscode.workspace.fs.rename as jest.Mock).mock.calls.map(([, target]: [vscode.Uri, vscode.Uri]) => target.fsPath);

describe('BibTeXService.writePaperArtifacts', () => {
  it('writes metadata.yaml and bib.bib', async () => {
    const paper = makePaper({ authors: ['Alice'], year: 2024 });
    const folder = '/tmp/papers/test2024';

    await svc.writePaperArtifacts(folder, paper, '/src/paper.pdf');

    expect(vscode.workspace.fs.writeFile).toHaveBeenCalledTimes(2);
    const paths = renameTargets();
    expect(paths.some(p => p.endsWith('metadata.yaml'))).toBe(true);
    expect(paths.some(p => p.endsWith('bib.bib'))).toBe(true);
  });
});

describe('BibTeXService — the bib file line follows the PDF on disk', () => {
  const bibText = (): string => {
    const rename = (vscode.workspace.fs.rename as jest.Mock).mock.calls.find(([, target]: [vscode.Uri, vscode.Uri]) => target.fsPath.endsWith('bib.bib'));
    const call = (vscode.workspace.fs.writeFile as jest.Mock).mock.calls.find(([uri]: [vscode.Uri]) => uri.fsPath === rename![0].fsPath);
    return Buffer.from(call![1] as Uint8Array).toString('utf8');
  };

  it('omits the file line when told there is no PDF', () => {
    expect(createBibtexEntry(makePaper())).toContain('file = {');
    expect(createBibtexEntry(makePaper(), { includeFile: false })).not.toContain('file =');
  });

  it('writes the file line only when paper.pdf exists in the folder', async () => {
    // Default mock stat resolves File, so exists() is true and the line is kept.
    await svc.writePaperArtifacts('/tmp/papers/test2024', makePaper(), '/src/paper.pdf');
    expect(bibText()).toContain('file = {');

    // No paper.pdf: stat for it rejects, the metadata sidecar still resolves.
    (vscode.workspace.fs.writeFile as jest.Mock).mockClear();
    (vscode.workspace.fs.rename as jest.Mock).mockClear();
    (vscode.workspace.fs.stat as jest.Mock).mockImplementation(async (uri: vscode.Uri) => {
      if (uri.fsPath.endsWith('paper.pdf')) { throw new Error('EntryNotFound'); }
      return { type: vscode.FileType.File };
    });
    await svc.writePaperArtifacts('/tmp/papers/test2024', makePaper(), '/src/paper.pdf');
    expect(bibText()).not.toContain('file =');
  });
});
