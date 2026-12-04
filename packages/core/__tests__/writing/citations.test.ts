/**
 * QA 0.0.4 G06 C11: a second paper that takes an already-used cite key (a hand edit, a sync) must not silently replace
 * the paper the project already cites in labshelf.bib.
 */
import { createBibliography, readBibField, parseBibEntries } from '@labshelf/core';
import type { PaperRecord } from '@labshelf/core';

const record = (id: string, title: string): PaperRecord => ({
  id, citeKey: 'polczynski2026magnetic', title, path: `/lib/papers/${id}`, status: 'unread', authors: ['Jan Polczynski'], year: 2026,
});

describe('createBibliography with a duplicate cite key (QA C11)', () => {
  it('keeps the paper that owns the key (its id) when a later paper takes the same cite key', () => {
    const owner = record('polczynski2026magnetic', 'Magnetic resonance of things');
    const intruder = record('dupkey', 'Duplicate key paper');

    const bib = createBibliography(['polczynski2026magnetic'], [owner, intruder]);
    const entry = parseBibEntries(bib.text)[0]!;

    expect(readBibField(entry, 'title')).toBe('Magnetic resonance of things');
  });
});
