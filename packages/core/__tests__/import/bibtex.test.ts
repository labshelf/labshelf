/**
 * QA 0.0.4 G04: the bib.bib / labshelf.bib entry must be valid BibTeX for any metadata text: special characters escaped,
 * math and user braces kept, corporate authors braced, no invented author, and an imported entry's fields kept.
 */
import { createBibtexEntry, derivePaperInput, parseBibEntries, readBibtexLibrary } from '@labshelf/core';
import type { PaperRecord } from '@labshelf/core';

const paper = (overrides: Partial<PaperRecord> = {}): PaperRecord => ({
  id: 'carleman2026', title: 'A title', path: '/lib/papers/carleman2026', citeKey: 'carleman2026', status: 'unread',
  authors: ['Andres M. Kowalski'], year: 2026, ...overrides,
});
const fieldLine = (entry: string, name: string): string | undefined =>
  entry.split('\n').find((line) => line.trimStart().startsWith(`${name} =`))?.trim();

describe('createBibtexEntry escapes and preserves content (QA C9 = M2)', () => {
  it('escapes & % # _ outside math, keeps $...$ math and the braces the user typed', () => {
    const entry = createBibtexEntry(paper({ title: 'Généralisation of Carleman & ODEs: 50% {faster} with $x_1$ #1 under_score' }), { includeFile: false });

    expect(fieldLine(entry, 'title')).toBe(String.raw`title = {Généralisation of Carleman \& ODEs: 50\% {faster} with $x_1$ \#1 under\_score},`);
  });
});

describe('createBibtexEntry authors (QA A2, C10)', () => {
  it('braces a corporate author so BibTeX does not split it into first/von/last', () => {
    const entry = createBibtexEntry(paper({ authors: ['The LIGO Scientific Collaboration', 'the Virgo Collaboration'] }), { includeFile: false });

    expect(fieldLine(entry, 'author')).toBe('author = {{The LIGO Scientific Collaboration} and {the Virgo Collaboration}},');
  });

  it('writes no author field, and no invented "Unknown", for a paper without authors', () => {
    const entry = createBibtexEntry(paper({ authors: [] }), { includeFile: false });

    expect(entry).not.toContain('Unknown');
    expect(fieldLine(entry, 'author')).toBeUndefined();
  });
});

describe('BibTeX import then bib.bib keeps fields (QA L4)', () => {
  const BIB = '@book{strogatz,\n  title = {Nonlinear Dynamics and Chaos},\n  author = {Strogatz, Steven H.},\n  year = {2015},\n  edition = {2},\n  pages = {0--10},\n  publisher = {CRC Press}\n}\n';

  it('keeps edition and the en-dash page range of an imported @book', () => {
    const item = readBibtexLibrary(BIB, { name: 'big' }).items[0]!;
    const input = derivePaperInput(item, []);
    const entry = createBibtexEntry({ ...paper(), ...input.fields, citeKey: 'strogatz' } as PaperRecord, { includeFile: false });
    const fields = parseBibEntries(entry)[0]!.fields;

    expect(fields.get('pages')).toBe('0--10');
    expect(fields.get('edition')).toBe('2');
  });
});
