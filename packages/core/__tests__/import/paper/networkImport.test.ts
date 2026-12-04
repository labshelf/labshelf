/**
 * QA 0.0.4 G06 A4/A5: a paper already in the library is recognised whatever names it: its arXiv DOI, or a PDF of the
 * preprint without a DOI.
 */
import { importNetworkInput, type NetworkImportEnv, type PaperRecord, type ResolvedMetadata } from '@labshelf/core';

import { makeImportDeps } from '../../support/importFakes';
import { makeHarness, PAPERS } from '../../support/mutationHarness';
import { makeFindingHarness, pdf } from '../../support/pdfFindingHarness';

const TITLE = 'Generalizing Carleman linearization: nonlinear ODE systems';
const LIGO_TITLE = 'Observation of Gravitational Waves from a Binary Black Hole Merger';

const existing = (overrides: Partial<PaperRecord>): PaperRecord => ({
  id: 'x', citeKey: 'x', title: TITLE, path: `${PAPERS}/x`, status: 'unread', year: 2026, ...overrides,
});
const KOWALSKI = existing({
  id: 'kowalski2026generalizing', citeKey: 'kowalski2026generalizing', path: `${PAPERS}/kowalski2026generalizing`,
  authors: ['Andres M. Kowalski'], url: 'http://arxiv.org/abs/2611.38187v1', journal: 'arXiv preprint',
});
const LIGO = existing({
  id: 'collaboration2016observation', citeKey: 'collaboration2016observation', path: `${PAPERS}/collaboration2016observation`,
  title: LIGO_TITLE, year: 2016, authors: ['The LIGO Scientific Collaboration'], doi: '10.1103/PhysRevLett.116.061102',
  url: 'http://arxiv.org/abs/1602.03837v2',
});

function setup(records: PaperRecord[], metadata?: ResolvedMetadata): { env: NetworkImportEnv; deps: ReturnType<typeof makeImportDeps>; net: ReturnType<typeof makeFindingHarness> } {
  const h = makeHarness();
  const net = makeFindingHarness();
  const deps = makeImportDeps(records);
  const env: NetworkImportEnv = {
    ctx: h.ctx,
    tmpDir: '/lib/tmp',
    importDeps: () => deps,
    records: () => records,
    download: { fetch: net.opts().fetch!, headers: { 'User-Agent': 'Test/1' } },
    resolveIdentifier: jest.fn(async () => metadata),
  };
  return { env, deps, net };
}

describe('Add by DOI with the arXiv DOI of a paper already in the library (QA A4)', () => {
  it('reports the arXiv-added paper that has a journal DOI', async () => {
    const { env } = setup([LIGO], {
      title: LIGO_TITLE, authors: ['B. P. Abbott'], year: 2016, doi: '10.48550/arXiv.1602.03837', url: 'https://arxiv.org/abs/1602.03837',
    });

    expect(await importNetworkInput(env, '10.48550/arXiv.1602.03837', PAPERS)).toMatchObject({ status: 'duplicate', existingId: LIGO.id });
  });

  it('reports the arXiv-added paper that has no DOI', async () => {
    const { env } = setup([KOWALSKI], {
      title: TITLE, authors: ['Kowalski, Andres M.'], year: 2026, doi: '10.48550/arXiv.2611.38187', url: 'https://arxiv.org/abs/2611.38187',
    });

    expect(await importNetworkInput(env, '10.48550/arXiv.2611.38187', PAPERS)).toMatchObject({ status: 'duplicate', existingId: KOWALSKI.id });
  });
});

describe('Add a PDF of an arXiv paper without a DOI that is already in the library (QA A5)', () => {
  it('reports the existing paper instead of adding a copy', async () => {
    const { env, deps, net } = setup([KOWALSKI]);
    net.routes['https://example.org/preprint%20download.pdf'] = pdf;
    deps.parse.mockResolvedValue({
      title: TITLE, citeKey: 'kowalski2026generalizing', authors: ['Andres M. Kowalski'], year: 2026,
      url: 'https://arxiv.org/abs/2611.38187v1', confidence: 'high', source: 'xmp',
    });

    expect(await importNetworkInput(env, 'https://example.org/preprint%20download.pdf', PAPERS)).toMatchObject({ status: 'duplicate', existingId: KOWALSKI.id });
  });
});
