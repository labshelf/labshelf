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
