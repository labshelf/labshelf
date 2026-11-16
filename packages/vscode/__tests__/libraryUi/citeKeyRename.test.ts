// Tests the list panel's cite key rename: paper.citeKeyUses is answered from the project sources and notes, and paper.setFields
// with updateReferences rewrites a source (through an open editor when there is one) and a project note.
import { posixPathOps, type HostToUi, type PaperRecord } from '@labshelf/core';
import { answerListMessage, type ListHostContext } from '../../src/libraryUi/handlers';
import { createCiteKeyRenameIo } from '../../src/libraryUi/citeKeyRenameIo';

const DIR = '/proj';
const PAPER = { id: 'p1', citeKey: 'old2020', title: 'T', path: '/lib/papers/p1', status: 'unread' } as PaperRecord;

function harness(openFiles: Record<string, string> = {}) {
  const files = new Map<string, string>([
    [`${DIR}/labshelf.yaml`, 'id: p\nformat: latex\n'],
    [`${DIR}/main.tex`, '\\cite{a,old2020}\n'],
    [`${DIR}/ch.tex`, '\\citep[p]{old2020}\n'],
    [`${DIR}/n.qmd`, 'labshelf:old2020#p3\n'],
  ]);
  const open = new Map(Object.entries(openFiles));
  const isDir = (p: string): boolean => [...files.keys()].some((f) => f.startsWith(`${p}/`));
  const fs = {
    stat: async (p: string) => (files.has(p) ? { isFile: true, isDirectory: false, size: 1 } : isDir(p) ? { isFile: false, isDirectory: true, size: 0 } : undefined),
    listDir: async (p: string) => [...new Set([...files.keys()].filter((f) => f.startsWith(`${p}/`)).map((f) => f.slice(p.length + 1).split('/')[0]!))],
    readText: async (p: string) => { const t = files.get(p); if (t === undefined) throw new Error(`missing ${p}`); return t; },
    writeText: async (p: string, t: string) => { files.set(p, t); },
    exists: async (p: string) => files.has(p),
  };
  const project = { kind: 'ready', folder: DIR, main: 'main.tex', settings: { id: 'p', title: 'Thesis', format: 'latex' } };
  const projects = { list: () => [project], paths: posixPathOps, fs, data: { listProjectFiles: async () => ['n.qmd'] } };
  const logger = { log: jest.fn(async () => {}), error: jest.fn(async () => {}) };
  const paperService = { listPapers: async () => [PAPER], updatePaperFields: jest.fn(async () => true) };
  const services = { paperService, paperNotesStore: { read: async () => ({ segments: [] }), editItem: jest.fn() } };
  const io = () => createCiteKeyRenameIo({
    services: () => services as never, projects: projects as never, logger: logger as never,
    open: {
      text: (file) => open.get(file),
      replace: async (file, text) => { if (!open.has(file)) { return false; } open.set(file, text); return true; },
    },
  });
  const posted: HostToUi[] = [];
  const ctx = {
    deps: { logger, paperService, pathOps: { ...posixPathOps, sep: '/' }, citeKeyRename: io },
    paths: () => null,
    post: jest.fn(async (m: HostToUi) => { posted.push(m); }),
    notice: jest.fn(),
    papers: async (ids: readonly string[]) => (ids.includes('p1') ? [PAPER] : []),
  } as unknown as ListHostContext;
  return { ctx, files, open, posted, paperService };
}

describe('cite key rename in the list panel', () => {
  it('answers paper.citeKeyUses with the citations, files and notes', async () => {
    const { ctx, posted } = harness();
    await answerListMessage(ctx, { type: 'paper.citeKeyUses', id: 'p1' });
    expect(posted).toContainEqual({ type: 'citeKeyUses', id: 'p1', citations: 2, files: 2, notes: 1 });
  });

  it('rewrites a source, an open source and a note after saving the new key with updateReferences', async () => {
    const { ctx, files, open, posted, paperService } = harness({ [`${DIR}/ch.tex`]: '\\citep[p]{old2020} unsaved\n' });
    await answerListMessage(ctx, { type: 'paper.setFields', id: 'p1', fields: { citeKey: 'new2020' }, updateReferences: true });
    expect(paperService.updatePaperFields).toHaveBeenCalledWith('p1', { fields: { citeKey: 'new2020' } });
    expect(files.get(`${DIR}/main.tex`)).toContain('\\cite{a,new2020}\n');
    expect(files.get(`${DIR}/labshelf.bib`)).toContain('{new2020,');
    expect(open.get(`${DIR}/ch.tex`)).toBe('\\citep[p]{new2020} unsaved\n');
    expect(files.get(`${DIR}/ch.tex`)).toBe('\\citep[p]{old2020}\n');
    expect(files.get(`${DIR}/n.qmd`)).toBe('labshelf:new2020#p3\n');
    expect(ctx.notice).toHaveBeenCalledWith('ok', 'Updated 2 citations in 2 files and 1 note.');
    expect(posted).toContainEqual({ type: 'sidecarChanged', id: null });
  });

  it('only renames the key without updateReferences', async () => {
    const { ctx, files } = harness();
    await answerListMessage(ctx, { type: 'paper.setFields', id: 'p1', fields: { citeKey: 'new2020' } });
    expect(files.get(`${DIR}/main.tex`)).toBe('\\cite{a,old2020}\n');
  });
});
