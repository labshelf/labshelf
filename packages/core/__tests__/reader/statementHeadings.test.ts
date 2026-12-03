// Tests finding statement and section headings on page lines, and building the document's heading index.
import { findHeadingLines, indexHeadings } from '../../src/reader/statementHeadings';
import type { TextLine } from '../../src/reader/textLines';

function page(...texts: string[]): TextLine[] {
  return texts.map((text, i) => ({ text, x: 72, xEnd: 72 + text.length * 5, y: 700 - i * 14, height: 10, column: 0 }));
}

const keys = (...texts: string[]): string[] => findHeadingLines(page(...texts)).map((h) => h.key);

describe('findHeadingLines', () => {
  it('finds statement headings closed by a period, a name in parentheses or a colon', () => {
    expect(keys(
      'Lemma 2.1. Let I = (a1, . . . , aq) ⊂ R, and let b = (b1, . . . , bq) ∈ KM(a). If',
      'Theorem I. Let m ≥ 3 and r ≥ 1, and let',
      'Theorem II (Parameterized flat division). Let C ⊂ R be closed.',
      'Proposition A.2. For every compact set K ⊂ R3, the',
      'Definição 3.1: Seja',
    )).toEqual(['lemma:2.1', 'theorem:I', 'theorem:II', 'proposition:A.2', 'definition:3.1']);
  });

  it('does not take prose that opens with a reference for a heading', () => {
    expect(keys(
      'Proposition 6.2 proves Theorem I.',
      'Lemma 2.1 to the extended row gives the asserted nonzero Tor class. □',
      'Lemma 7.4, applied separately to the row and relation, gives positive scalars sn on Dn and',
      'Proof. Proposition 7.1 transfers (1) to the projection module in Proposition 7.2, whose di-',
    )).toEqual([]);
  });

  it('does not take a reference wrapped to the start of a line for a heading', () => {
    expect(keys('The same bound was used in', 'Lemma 4.1. Hence the claim follows.')).toEqual([]);
  });

  it('finds numbered section headings, display and run-in', () => {
    expect(keys(
      '1. INTRODUCTION',
      'Does a smooth submersion induce a flat homomorphism of ordinary smooth-function rings?',
      '5. A GLOBAL ROW WITH UNBOUNDED LOCAL COMPLEXITY',
      '7.1. Faithfulness without flatness. For m ≥ 3 and r ≥ 1, the projection Rm+r → Rm is flat.',
      '7.3. Independence of the fiber dimension.',
      'APPENDIX A. CLOSED ŁOJASIEWICZ IDEALS AND TENSOR INJECTIVITY',
      '3 Results',
    )).toEqual(['section:1', 'section:5', 'section:7.1', 'section:7.3', 'section:A', 'section:3']);
  });

  it('does not take formula lines or a year for a section heading', () => {
    expect(keys(
      '1 (R/I, M).',
      '2 d(x) ≤ δ(x) ≤ d(x), |δ(k)(x)| ≤ Ckd(x)1−k.',
      '0 −→ I −→ R −→ R/I −→ 0',
      '2020 Mathematics Subject Classification. Primary 13C11, 46E25; Secondary 13D07, 58A05.',
      '2 C∞(R)',
    )).toEqual([]);
  });

  it('skips a printed table of contents', () => {
    expect(keys('7.2. A fiber-evaluation map 11', 'Appendix A. Closed Łojasiewicz ideals and tensor injectivity 26')).toEqual([]);
    // PLATFORM: the entry's page number may be extracted as a line of its own.
    expect(keys('CONTENTS', '1. Introduction', '2', 'Lemma 2.1. Let')).toEqual(['lemma:2.1']);
  });
});

describe('indexHeadings', () => {
  const at = (pageNumber: number, texts: string[]) =>
    findHeadingLines(page(...texts)).map((h) => ({ ...h, pageNumber }));

  it('keeps the first statement heading, and a section heading over its contents entry', () => {
    const index = indexHeadings([
      ...at(1, ['1. Introduction']),
      ...at(2, ['1. INTRODUCTION', 'Lemma 2.1. Let']),
      ...at(5, ['Lemma 2.1. Restated.']),
    ]);
    expect(index.get('section:1')?.pageNumber).toBe(2);
    expect(index.get('lemma:2.1')?.pageNumber).toBe(2);
  });

  it('drops running heads', () => {
    const index = indexHeadings([
      ...at(4, ['4 QINGYUN ZENG', '2. THE ALGEBRAIC FLATNESS CRITERION']),
      ...at(6, ['6 QINGYUN ZENG']),
      ...at(30, ['30 REFERENCES']),
    ]);
    expect([...index.keys()]).toEqual(['section:2']);
  });
});
