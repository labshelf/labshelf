// Tests alphabetic-key citations ("[Zen26]", "[B¨ac09; Wei19]") and numeric citations with a locator ("[12, Thm. 3]").
import { findInTextReferences, foldCitationKey, isCitationKey, type InTextReference } from '../../src/reader/inTextReferences';

const kinds = (text: string, kind: InTextReference['kind']): InTextReference[] =>
  findInTextReferences(text).filter((r) => r.kind === kind);

const keysOf = (text: string): string[][] =>
  kinds(text, 'key').map((r) => (r.kind === 'key' ? r.keys : []));

describe('alphabetic-key citations', () => {
  it('finds a single key with its exact range', () => {
    const text = 'This higher-dimensional witness is distinct from the planar counterexample in [Zen26],';
    const [ref] = kinds(text, 'key');
    expect(ref).toEqual({ kind: 'key', start: text.indexOf('[Zen26]'), end: text.indexOf('[Zen26]') + 7, keys: ['Zen26'] });
  });

  it.each([
    ['[AB+19]', ['AB+19']],
    ['[vdW05]', ['vdW05']],
    ['[Zen26a]', ['Zen26a']],
    ['[Bäc09; Wei19]', ['Bac09', 'Wei19']],
    ['[KM97, Wei19]', ['KM97', 'Wei19']],
    ['[Stacks]', ['Stacks']],
  ])('reads %s', (bracket, keys) => {
    expect(keysOf(`as shown in ${bracket} before`)).toEqual([keys]);
  });

  it('ignores the locator after a key', () => {
    expect(keysOf('the positive cases of [Ste23, Lemma 4.0.27, pp. 161–162] concern principal ideals')).toEqual([['Ste23']]);
    expect(keysOf('see [Gro55, §3] and [CR13, Definition 4.55, p. 1076 and Conjecture 4.59, p. 1078]')).toEqual([['Gro55'], ['CR13']]);
    expect(keysOf('[Stacks, Tag 06LE]')).toEqual([['Stacks']]);
  });

  // PLATFORM: pdf.js extracts "ä" from a TeX font as a spacing diaeresis before the base letter.
  it('tolerates spacing accents split from their letter', () => {
    expect(keysOf('the MathOverflow discussions [B¨ac09; Wei19] for')).toEqual([['Bac09', 'Wei19']]);
    expect(keysOf('[Tr`e67, §51]')).toEqual([['Tre67']]);
    expect(keysOf('[B ¨ac09]')).toEqual([['Bac09']]);
  });

  it.each(['[Section 3]', '[sic]', '[x]', '[0,1]', '[a, b]', '[H, F]', '[x, y, z]', '[math.AG]', '[t − 8i]', '[x1, x2]'])(
    'does not read %s as a citation key',
    (bracket) => {
      expect(kinds(`we take ${bracket} here`, 'key')).toEqual([]);
    },
  );

  it('folds keys for comparison', () => {
    expect(foldCitationKey('B¨ac09')).toBe(foldCitationKey('Bäc09'));
    expect(foldCitationKey('Bäc09')).toBe('bac09');
    expect(isCitationKey('Stacks')).toBe(false);
    expect(isCitationKey('Stacks', true)).toBe(true);
  });
});

describe('numeric citations with a locator', () => {
  it.each([
    ['[12, Thm. 3]', [12]],
    ['[3, p. 5]', [3]],
    ['[4, Chapter 2]', [4]],
    ['[1, 2, Section 4.1]', [1, 2]],
  ])('reads %s', (bracket, numbers) => {
    const refs = kinds(`as proved in ${bracket}.`, 'numeric');
    expect(refs.map((r) => (r.kind === 'numeric' ? r.numbers : []))).toEqual([numbers]);
  });

  it('does not take math after a number for a locator', () => {
    expect(kinds('on [1, x] and [2, ab]', 'numeric')).toEqual([]);
  });

  it('does not report the locator as a statement reference', () => {
    expect(kinds('as proved in [12, Thm. 3].', 'statement')).toEqual([]);
  });
});
