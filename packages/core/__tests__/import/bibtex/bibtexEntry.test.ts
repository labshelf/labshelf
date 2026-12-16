/**
 * The bib.bib entry carries the paper's real BibTeX type, its type's venue field, editors, isbn, abstract and
 * keywords+tags; metadata.yaml carries type, isbn and editors and drops them when a rewrite unsets them.
 */
import YAML from 'yaml';

import { BibtexService, createBibtexEntry, createPaperRecord, parseBibEntries, readBibField } from '@labshelf/core';
import type { IFileSystem, PaperRecord } from '@labshelf/core';

function memoryFs(initial: Record<string, string> = {}): IFileSystem & { files: Map<string, string> } {
  const files = new Map(Object.entries(initial));
  return {
    files,
    ensureDir: async () => undefined,
    writeText: async (p, content) => { files.set(p, content); },
    readText: async (p) => {
      const value = files.get(p);
      if (value === undefined) { throw new Error(`ENOENT ${p}`); }
      return value;
    },
    exists: async (p) => files.has(p),
  };
}

const FOLDER = '/lib/papers/imai1986';
const paper = (overrides: Partial<PaperRecord> = {}): PaperRecord => ({
  id: 'imai1986', title: 'Efficient Algorithms', path: FOLDER, citeKey: 'imai1986', status: 'unread', ...overrides,
});
const metadata = (fs: ReturnType<typeof memoryFs>) => YAML.parse(fs.files.get(`${FOLDER}/metadata.yaml`)!);
const lines = (entry: string): string[] => entry.split('\n');
const fieldNames = (entry: string): string[] => parseBibEntries(entry)[0]!.fields.size === 0 ? [] : [...parseBibEntries(entry)[0]!.fields.keys()];

describe('createBibtexEntry type and venue', () => {
  it('writes an arXiv paper\'s id as eprint with archivePrefix and primaryClass', () => {
    const entry = createBibtexEntry(paper({ arxiv: '1602.03837', arxivClass: 'gr-qc' }), { includeFile: false });
    expect(lines(entry).map((line) => line.replace(/,$/, ''))).toEqual(expect.arrayContaining(['  eprint = {1602.03837}', '  archivePrefix = {arXiv}', '  primaryClass = {gr-qc}']));
  });

  it('1.1c writes @inproceedings with booktitle and no journal', () => {
    const entry = createBibtexEntry(paper({ type: 'inproceedings', journal: 'Proc. of SoCG' }), { includeFile: false });

    expect(entry.startsWith('@inproceedings{imai1986,')).toBe(true);
    expect(entry).toContain('booktitle = {Proc. of SoCG}');
    expect(entry).not.toContain('journal =');
  });

  it('1.1c writes booktitle for incollection and inbook', () => {
    for (const type of ['incollection', 'inbook'] as const) {
      const entry = createBibtexEntry(paper({ type, journal: 'Handbook' }), { includeFile: false });
      expect(entry.startsWith(`@${type}{imai1986,`)).toBe(true);
      expect(entry).toContain('booktitle = {Handbook}');
      expect(entry).not.toContain('journal =');
    }
  });

  it('1.1c writes @book without a journal field and keeps the publisher', () => {
    const entry = createBibtexEntry(paper({ type: 'book', journal: 'Some Series', publisher: 'MIT Press' }), { includeFile: false });

    expect(entry.startsWith('@book{imai1986,')).toBe(true);
    expect(entry).not.toContain('journal =');
    expect(entry).not.toContain('booktitle =');
    expect(entry).toContain('publisher = {MIT Press}');
  });

  it('1.1c writes no venue field for booklet, manual, proceedings and unpublished', () => {
    for (const type of ['booklet', 'manual', 'proceedings', 'unpublished'] as const) {
      const entry = createBibtexEntry(paper({ type, journal: 'Some Venue' }), { includeFile: false });
      expect(entry.startsWith(`@${type}{imai1986,`)).toBe(true);
      expect(entry).not.toMatch(/\b(journal|booktitle|school|institution) =/);
    }
  });

  it('1.1c writes @phdthesis and @mastersthesis with school', () => {
    for (const type of ['phdthesis', 'mastersthesis'] as const) {
      const entry = createBibtexEntry(paper({ type, journal: 'University of Tokyo' }), { includeFile: false });
      expect(entry.startsWith(`@${type}{imai1986,`)).toBe(true);
      expect(entry).toContain('school = {University of Tokyo}');
      expect(entry).not.toContain('journal =');
    }
  });

  it('1.1c writes @techreport with institution', () => {
    const entry = createBibtexEntry(paper({ type: 'techreport', journal: 'INRIA' }), { includeFile: false });

    expect(entry.startsWith('@techreport{imai1986,')).toBe(true);
    expect(entry).toContain('institution = {INRIA}');
    expect(entry).not.toContain('journal =');
  });

  it('1.1c writes @misc with journal', () => {
    const entry = createBibtexEntry(paper({ type: 'misc', journal: 'arXiv' }), { includeFile: false });

    expect(entry.startsWith('@misc{imai1986,')).toBe(true);
    expect(entry).toContain('journal = {arXiv}');
  });

  it('1.1c writes @article with journal when the paper has no type', () => {
    const entry = createBibtexEntry(paper({ journal: 'JACM' }), { includeFile: false });

    expect(entry.startsWith('@article{imai1986,')).toBe(true);
    expect(entry).toContain('journal = {JACM}');
  });

  it('1.1c writes the editor line with editors joined by and', () => {
    const entry = createBibtexEntry(paper({ type: 'book', editors: ['Ed Itor', 'Jo Dee'] }), { includeFile: false });

    expect(entry).toContain('editor = {Ed Itor and Jo Dee}');
  });

  it('1.1c writes no editor line without editors', () => {
    expect(createBibtexEntry(paper(), { includeFile: false })).not.toContain('editor =');
    expect(createBibtexEntry(paper({ editors: [] }), { includeFile: false })).not.toContain('editor =');
  });

  it('1.1c writes the isbn line', () => {
    const entry = createBibtexEntry(paper({ type: 'book', isbn: '978-3-16-148410-0' }), { includeFile: false });

    expect(entry).toContain('isbn = {978-3-16-148410-0}');
  });

  it('1.1c writes the summary as abstract and no note line', () => {
    const entry = createBibtexEntry(paper({ summary: 'We show {things}.' }), { includeFile: false });

    expect(entry).toContain('abstract = {We show {things}.}');
    expect(entry).not.toContain('note =');
  });

  it('1.1c keeps the fields in order: title, author, editor, year, venue, publisher, volume, number, pages, doi, isbn, issn, url, language, abstract, file', () => {
    const entry = createBibtexEntry(paper({
      type: 'incollection', authors: ['A One'], editors: ['E Two'], year: 1986, journal: 'Handbook', publisher: 'Pub', volume: '3',
      issue: '4', pages: '1-9', doi: '10.1/x', isbn: '111', issn: '222', url: 'https://x.org', language: 'en', summary: 'Abs',
    }));

    expect(fieldNames(entry)).toEqual([
      'title', 'author', 'editor', 'year', 'booktitle', 'publisher', 'volume', 'number', 'pages', 'doi', 'isbn', 'issn', 'url',
      'language', 'abstract', 'file',
    ]);
  });

  it('1.1c keeps balanced braces and drops unmatched ones in editor and isbn values', () => {
    const entry = createBibtexEntry(paper({ editors: ['E {Two}'], isbn: '{12' }), { includeFile: false });

    expect(entry).toContain('editor = {E {Two}}');
    expect(entry).toContain('isbn = {12}');
  });
});

describe('createBibtexEntry keywords', () => {
  it('1.1d writes keywords from the keywords then the tags as the last field', () => {
    const entry = createBibtexEntry(paper({ keywords: ['graph search', 'planar'], tags: ['geometry', 'to-read'] }), { includeFile: false });

    const last = lines(entry).slice(-2);
    expect(last[0]).toBe('  keywords = {graph search, planar, geometry, to-read}');
    expect(last[1]).toBe('}');
  });

  it('1.1d de-duplicates keywords and tags ignoring case, first spelling wins', () => {
    const entry = createBibtexEntry(paper({ keywords: ['Graph Search', 'planar'], tags: ['graph search', 'Planar', 'geometry'] }), { includeFile: false });

    expect(entry).toContain('keywords = {Graph Search, planar, geometry}');
  });

  it('1.1d writes keywords from tags alone and from keywords alone', () => {
    expect(createBibtexEntry(paper({ tags: ['geometry'] }), { includeFile: false })).toContain('keywords = {geometry}');
    expect(createBibtexEntry(paper({ keywords: ['planar'] }), { includeFile: false })).toContain('keywords = {planar}');
  });

  it('1.1d writes keywords after the file line', () => {
    const entry = createBibtexEntry(paper({ tags: ['geometry'] }));

    const all = lines(entry);
    const fileAt = all.findIndex((l) => l.includes('file = {'));
    const keywordsAt = all.findIndex((l) => l.includes('keywords = {'));
    expect(fileAt).toBeGreaterThan(-1);
    expect(keywordsAt).toBeGreaterThan(fileAt);
    expect(all[fileAt]!.endsWith(',')).toBe(true);
  });

  it('1.1d writes no keywords line and no labshelf, imported when keywords and tags are empty', () => {
    for (const entry of [
      createBibtexEntry(paper(), { includeFile: false }),
      createBibtexEntry(paper({ keywords: [], tags: [] })),
      createBibtexEntry(paper({ keywords: ['  '], tags: [''] })),
    ]) {
      expect(entry).not.toContain('keywords');
      expect(entry).not.toContain('labshelf, imported');
    }
  });

  it('1.1d leaves the entry parseable when the file line is the last field', () => {
    const entry = createBibtexEntry(paper({ authors: ['A One'], year: 1986 }));

    const last = lines(entry).slice(-2);
    expect(last[0]).toMatch(/^ {2}file = \{[^}]*\}$/);
    const [parsed] = parseBibEntries(entry);
    expect(parsed?.key).toBe('imai1986');
    expect(readBibField(parsed!, 'file')).toBe(`${FOLDER}/paper.pdf`);
  });

  it('1.1d leaves the entry parseable with no file and no keywords, dropping the last trailing comma', () => {
    const entry = createBibtexEntry(paper({ doi: '10.1/x' }), { includeFile: false });

    const last = lines(entry).slice(-2);
    expect(last[0]).toBe('  doi = {10.1/x}');
    expect(last[1]).toBe('}');
    const [parsed] = parseBibEntries(entry);
    expect(parsed?.key).toBe('imai1986');
    expect(readBibField(parsed!, 'doi')).toBe('10.1/x');
  });

  it('1.1d parses a full entry back with its type, abstract and keywords', () => {
    const entry = createBibtexEntry(paper({
      type: 'inproceedings', authors: ['A One'], year: 1986, journal: 'SoCG', summary: 'Abs', keywords: ['k1'], tags: ['t1'],
    }));

    const [parsed] = parseBibEntries(entry);
    expect(parsed?.type).toBe('inproceedings');
    expect(readBibField(parsed!, 'booktitle')).toBe('SoCG');
    expect(readBibField(parsed!, 'abstract')).toBe('Abs');
    expect(readBibField(parsed!, 'keywords')).toBe('k1, t1');
  });
});

describe('metadata.yaml type, isbn and editors', () => {
  it('1.1b writes type, isbn and editors into metadata.yaml', async () => {
    const fs = memoryFs();

    await new BibtexService(fs).writePaperArtifacts(FOLDER, paper({ type: 'book', isbn: '978-3-16-148410-0', editors: ['Ed Itor', 'Jo Dee'] }), 'paper.pdf');

    expect(metadata(fs)).toMatchObject({ type: 'book', isbn: '978-3-16-148410-0', editors: ['Ed Itor', 'Jo Dee'] });
  });

  it('1.1b does not write type for article', async () => {
    const fs = memoryFs();

    await new BibtexService(fs).writePaperArtifacts(FOLDER, paper({ type: 'article' }), 'paper.pdf');

    expect(metadata(fs)).not.toHaveProperty('type');
  });

  it('1.1b writes no type, isbn or editors for a paper without them', async () => {
    const fs = memoryFs();

    await new BibtexService(fs).writePaperArtifacts(FOLDER, paper({ editors: [] }), 'paper.pdf');

    const written = metadata(fs);
    expect(written).not.toHaveProperty('type');
    expect(written).not.toHaveProperty('isbn');
    expect(written).not.toHaveProperty('editors');
  });

  it('1.1b writes the keys in order: title, authors, editors, year, type, path, citekey, status, source', async () => {
    const fs = memoryFs();

    await new BibtexService(fs).writePaperArtifacts(FOLDER, paper({ type: 'book', editors: ['Ed Itor'], authors: ['A One'], year: 1986 }), 'paper.pdf');

    expect(Object.keys(metadata(fs)).slice(0, 9)).toEqual(['title', 'authors', 'editors', 'year', 'type', 'path', 'citekey', 'status', 'source']);
  });

  it('1.1b removes type, isbn and editors when a rewrite leaves them unset', async () => {
    const fs = memoryFs({ [`${FOLDER}/metadata.yaml`]: 'title: Old\ntype: book\nisbn: "111"\neditors: [Ed Itor]\nrating: 5\n' });

    await new BibtexService(fs).writePaperArtifacts(FOLDER, paper(), 'paper.pdf');

    const written = metadata(fs);
    expect(written).not.toHaveProperty('type');
    expect(written).not.toHaveProperty('isbn');
    expect(written).not.toHaveProperty('editors');
    expect(written).toMatchObject({ rating: 5 });
  });

  it('1.1b reads back what it wrote', async () => {
    const fs = memoryFs();
    const original = paper({ type: 'phdthesis', isbn: '111', editors: ['Ed Itor'], authors: ['A One'] });

    await new BibtexService(fs).writePaperArtifacts(FOLDER, original, 'paper.pdf');

    const read = createPaperRecord(metadata(fs), { id: 'imai1986', path: FOLDER, hasPdf: false });
    expect(read).toMatchObject({ type: 'phdthesis', isbn: '111', editors: ['Ed Itor'] });
  });
});

describe('bib.bib written with the paper', () => {
  it('A7 carries the real entry type and the tags and keywords, not labshelf, imported', async () => {
    const fs = memoryFs({ [`${FOLDER}/paper.pdf`]: '%PDF' });

    await new BibtexService(fs).writePaperArtifacts(FOLDER, paper({
      type: 'inproceedings', authors: ['A One'], year: 1986, journal: 'SoCG', keywords: ['graph search'], tags: ['geometry'],
    }), 'paper.pdf');

    const bib = fs.files.get(`${FOLDER}/bib.bib`)!;
    const [entry] = parseBibEntries(bib);
    expect(entry?.type).toBe('inproceedings');
    expect(readBibField(entry!, 'booktitle')).toBe('SoCG');
    expect(readBibField(entry!, 'keywords')).toBe('graph search, geometry');
    expect(bib).not.toContain('labshelf, imported');
    expect(bib).not.toContain('@article');
  });

  it('A7 writes no keywords line for a paper without keywords or tags', async () => {
    const fs = memoryFs();

    await new BibtexService(fs).writePaperArtifacts(FOLDER, paper(), 'paper.pdf');

    const bib = fs.files.get(`${FOLDER}/bib.bib`)!;
    expect(bib).not.toContain('keywords');
    expect(bib).not.toContain('labshelf, imported');
    expect(parseBibEntries(bib)[0]?.type).toBe('article');
  });
});

describe('createBibtexEntry per kind', () => {
  const sha256 = 'b'.repeat(64);
  const entryOf = (overrides: Partial<PaperRecord>): string => createBibtexEntry(paper({ year: 2026, ...overrides }), { includeFile: false });

  it('cites a repo as @misc with its origin, year and commit', () => {
    const commit = 'a'.repeat(40);
    const source = { kind: 'repo' as const, origin: 'https://github.com/ana/my_tool', commit };
    const entry = entryOf({ kind: 'repo', source });

    expect(entry.startsWith('@misc{imai1986,')).toBe(true);
    expect(entry).toContain('url = {https://github.com/ana/my_tool}');
    expect(entry).toContain('year = {2026}');
    expect(entry).toContain(`note = {Commit ${commit}}`);
    expect(entryOf({ kind: 'repo', source: { ...source, tag: 'v1_0' } })).toContain(`note = {Tag v1\\_0, commit ${commit}}`);
  });

  it('cites datasets, pages, talks and transcripts as @misc with their link, and a book as @book', () => {
    const capturedAt = '2026-10-15T10:00:00.000Z';
    expect(entryOf({ kind: 'dataset', source: { kind: 'dataset', files: [], origin: 'https://zenodo.org/1' } })).toMatch(/^@misc[^]*url = {https:\/\/zenodo.org\/1}/);
    expect(entryOf({ kind: 'web', source: { kind: 'web', url: 'https://distill.pub/a', capturedAt, sha256 } })).toMatch(/^@misc[^]*url = {https:\/\/distill.pub\/a}/);
    expect(entryOf({ kind: 'talk', source: { kind: 'talk', url: 'https://a.org/talk' } })).toMatch(/^@misc[^]*url = {https:\/\/a.org\/talk}/);
    expect(entryOf({ kind: 'transcript', source: { kind: 'transcript', sha256 } }).startsWith('@misc{')).toBe(true);
    expect(entryOf({ kind: 'book', url: 'https://a.org/book' })).toMatch(/^@book[^]*url = {https:\/\/a.org\/book}/);
  });

  it('keeps @article and no note for a paper', () => {
    expect(entryOf({}).startsWith('@article{')).toBe(true);
    expect(fieldNames(entryOf({}))).not.toContain('note');
  });
});
