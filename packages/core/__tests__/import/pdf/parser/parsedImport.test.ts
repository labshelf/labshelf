import { SOURCE_TRUST, type ResolvedMetadata } from '@labshelf/core';

import { createParsedPaperRecord } from '../../../../src/import/pdf/parser';

function recordFrom(...sources: Array<{ name: string; trust: number; metadata: ResolvedMetadata }>) {
  return createParsedPaperRecord({
    sources,
    fileStem: 'download',
    frontMatter: '',
    textIsReadable: true,
    identifiers: [],
    identifierConfirmed: false,
    resolvedOnline: false,
    origin: undefined,
    usedOcr: false,
  });
}

const FITNESS = { title: 'Fitness flux and ubiquity of adaptive evolution', authors: ['Ville Mustonen', 'Michael Lässig'], year: 2009 };

describe('buildParsedRecord cite key', () => {
  it('leaves the surname out when the authors come only from the page layout', () => {
    const layoutAuthor = 'SIAM J. COMPUT. © 1986 Society for Industrial';
    const record = recordFrom({
      name: 'layout',
      trust: SOURCE_TRUST.layout,
      metadata: { title: 'Downloaded 12/01/24 to 143.107.45.12', authors: [layoutAuthor], year: 1986 },
    });

    expect(record.citeKey).toBe('1986downloaded');
    expect(record.authors).toEqual([layoutAuthor]);
  });

  it('leaves the surname out when a trusted source gives the title but not the authors', () => {
    const record = recordFrom(
      { name: 'xmp', trust: SOURCE_TRUST.xmp, metadata: { title: FITNESS.title, year: 2009 } },
      { name: 'info', trust: SOURCE_TRUST.info, metadata: { authors: ['Someone Else'] } },
    );
    expect(record.citeKey).toBe('2009fitness');
  });

  it('builds authorYearWord from XMP authors', () => {
    expect(recordFrom({ name: 'xmp', trust: SOURCE_TRUST.xmp, metadata: FITNESS }).citeKey).toBe('mustonen2009fitness');
  });

  it('builds authorYearWord from a confirmed identifier record', () => {
    const record = recordFrom(
      { name: 'registry', trust: SOURCE_TRUST.confirmedIdentifier, metadata: FITNESS },
      { name: 'layout', trust: SOURCE_TRUST.layout, metadata: { authors: ['Wrong Name'] } },
    );
    expect(record.citeKey).toBe('mustonen2009fitness');
  });
});

describe('buildParsedRecord fallback from page 1', () => {
  function fallback(frontMatter: string, fileStem: string, ...sources: Array<{ name: string; trust: number; metadata: ResolvedMetadata }>) {
    return createParsedPaperRecord({
      sources, fileStem, frontMatter, textIsReadable: true, identifiers: [], identifierConfirmed: false, resolvedOnline: false, origin: undefined, usedOcr: false,
    });
  }

  it('takes the year printed on page 1 over the PDF timestamp, and keeps the hyphen of the title', () => {
    const record = fallback('Análise não-linear de pêndulos acoplados\nJoão Ávila, Inês Conceição\nRevista Brasileira de Ensino de Física, 2024', 'Análise não-linear (2024) final v3',
      { name: 'info', trust: SOURCE_TRUST.info, metadata: { year: 2026 } },
      { name: 'layout', trust: SOURCE_TRUST.layout, metadata: { title: 'Análise não-linear de pêndulos acoplados' } });
    expect(record.year).toBe(2024);
    expect(record.title).toBe('Análise não-linear de pêndulos acoplados');
  });

  it('takes a year from the file name before the PDF timestamp', () => {
    expect(fallback('', 'Some paper (2019)', { name: 'info', trust: SOURCE_TRUST.info, metadata: { year: 2026 } }).year).toBe(2019);
  });

  it('reads the year of a journal line such as "412 (2019)"', () => {
    expect(fallback('Journal of Sound and Vibration 412 (2019) 1-20', 'scan').year).toBe(2019);
  });
});
