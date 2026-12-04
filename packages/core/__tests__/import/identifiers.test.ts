/**
 * QA 0.0.4 G07 (F3 = L3): SICI DOIs contain `<`, `>`, `;` and `:`; every DOI parser must keep them whole.
 */
import { extractDoi, extractIdentifiersFromInput, readBibtexLibrary } from '@labshelf/core';

const LORENZ = '10.1175/1520-0469(1963)020<0130:DNF>2.0.CO;2';
const JBM = '10.1002/(SICI)1097-4636(199706)35:4<501::AID-JBM10>3.0.CO;2-X';

describe('SICI DOIs are kept whole', () => {
  it.each([LORENZ, JBM])('extractDoi keeps %s', (doi) => {
    expect(extractDoi(doi)).toBe(doi);
    expect(extractDoi(`https://doi.org/${doi}`)).toBe(doi);
  });

  it.each([LORENZ, JBM])('Add by DOI reads %s whole', (doi) => {
    expect(extractIdentifiersFromInput(doi)).toEqual([{ type: 'doi', value: doi }]);
  });

  it('BibTeX import stores the full SICI DOI', () => {
    const library = readBibtexLibrary(`@article{dupA,\n  title = {Deterministic Nonperiodic Flow},\n  year = {1963},\n  doi = {${LORENZ}}\n}\n`, { name: 'big' });

    expect(library.items[0]!.fields.doi).toBe(LORENZ);
  });
});
