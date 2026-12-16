/**
 * QA 0.0.4 G06 A6: the cite key takes the surname whatever form the author is stored in, and DataCite authors are
 * stored in the same "Given Family" form as every other registry's.
 */
import { createCiteKey, fetchDataciteByDoi } from '@labshelf/core';

const TITLE = 'Generalizing Carleman linearization: nonlinear ODE systems';

describe('createCiteKey takes the family name (QA A6)', () => {
  it('reads the surname of a "Family, Given" author', () => {
    expect(createCiteKey({ authors: ['Kowalski, Andres M.'], year: 2026, title: TITLE }, TITLE)).toBe('kowalski2026generalizing');
  });

  it('gives the same key for both author forms', () => {
    const fromDatacite = createCiteKey({ authors: ['Kowalski, Andres M.'], year: 2026, title: TITLE }, TITLE);
    const fromArxiv = createCiteKey({ authors: ['Andres M. Kowalski'], year: 2026, title: TITLE }, TITLE);

    expect(fromDatacite).toBe(fromArxiv);
  });
});

describe('DataCite author form (QA A6)', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });

  it('stores a personal creator as "Given Family", like the arXiv and CrossRef paths', async () => {
    const body = { data: { attributes: {
      doi: '10.48550/arxiv.2611.38187', titles: [{ title: TITLE }], publicationYear: 2026,
      creators: [{ name: 'Kowalski, Andres M.', nameType: 'Personal', givenName: 'Andres M.', familyName: 'Kowalski' }],
    } } };
    global.fetch = jest.fn(async () => ({ ok: true, text: async () => JSON.stringify(body) })) as unknown as typeof fetch;

    expect((await fetchDataciteByDoi({}, '10.48550/arXiv.2611.38187'))?.authors).toEqual(['Andres M. Kowalski']);
  });
});

describe('createCiteKey for an item without an author', () => {
  const repo = { kind: 'repo' as const, source: { kind: 'repo' as const, origin: 'https://github.com/ana/My-Tool.git', commit: 'a'.repeat(40) } };

  it('names a repo after its origin, with the year when known', () => {
    expect(createCiteKey({ ...repo, year: 2026, title: 'Some headline' }, '')).toBe('mytool2026');
    expect(createCiteKey(repo, '')).toBe('mytool');
  });

  it('names a page after its host and first title word', () => {
    expect(createCiteKey({ kind: 'web', url: 'https://www.distill.pub/2017/x', title: 'The Feature Visualization' }, '')).toBe('distillpubfeature');
  });

  it('names a dataset after its title, cut to a readable length', () => {
    expect(createCiteKey({ kind: 'dataset', title: 'MNIST digits' }, '')).toBe('mnistdigits');
    expect(createCiteKey({ kind: 'dataset', title: 'word '.repeat(30) }, '')).toHaveLength(40);
  });

  it('uses the name when no word of it stands alone', () => {
    expect(createCiteKey({ kind: 'talk', title: 'On A' }, '')).toBe('ona');
  });

  it('keeps authorYearWord when there is an author, and for papers', () => {
    expect(createCiteKey({ ...repo, authors: ['Ana Silva'], year: 2026, title: 'Tool' }, '')).toBe('silva2026tool');
    expect(createCiteKey({ year: 2026, title: 'Tool' }, '')).toBe('2026tool');
  });
});
