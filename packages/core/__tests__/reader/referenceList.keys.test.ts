// Tests splitting an alphabetic reference list ("[Zen26] Q. Zeng, …") and looking entries up by key.
import { findEntryByKey, findEntryByNumber, splitReferenceEntries } from '../../src/reader/referenceList';
import type { TextLine } from '../../src/reader/textLines';

function lines(...texts: string[]): TextLine[] {
  return texts.map((text, i) => ({ text, x: text.startsWith('[') ? 50 : 70, xEnd: 500, y: 700 - i * 12, height: 10, column: 0 }));
}

const LIST = lines(
  '[B¨ac09] Michael B¨achtold. Are submersions of differentiable manifolds flat morphisms?',
  'MathOverflow. 2009. URL: https://mathoverflow.net/questions/1217 (visited on',
  '09/04/2026).',
  '[KM97] Andreas Kriegl and Peter W. Michor. The Convenient Setting of Global Analysis.',
  'Mathematical Surveys and Monographs 53. Providence, RI: American Mathematical',
  '[Stacks] The Stacks project authors. The Stacks project. 2026. URL:',
  '[Ste23] Pelle Steffens. Derived C∞-Geometry I: Foundations. 2023. arXiv: 2304.08671v2',
  '[math.AG].',
  '[Tr`e67] Franc¸ois Tr`eves. Topological Vector Spaces, Distributions and Kernels. Pure and Applied',
  '[Zen26] Qingyun Zeng. “Nonflatness of the planar coordinate projection”. Companion',
);

describe('alphabetic reference lists', () => {
  it('splits entries on their keys and keeps the key', () => {
    const entries = splitReferenceEntries(LIST);
    expect(entries.map((e) => e.key)).toEqual(['B¨ac09', 'KM97', 'Stacks', 'Ste23', 'Tr`e67', 'Zen26']);
    expect(entries.map((e) => e.number)).toEqual([null, null, null, null, null, null]);
    expect(entries[3]!.text).toBe('[Ste23] Pelle Steffens. Derived C∞-Geometry I: Foundations. 2023. arXiv: 2304.08671v2 [math.AG].');
  });

  it('drops a page header before the first key', () => {
    const entries = splitReferenceEntries(lines('30 REFERENCES', '[Blo10] Jonathan Block.', '[CR13] David Carchedi.'));
    expect(entries.map((e) => e.key)).toEqual(['Blo10', 'CR13']);
  });

  it('finds an entry by key, ignoring spacing accents and case', () => {
    const entries = splitReferenceEntries(LIST);
    expect(findEntryByKey(entries, 'Bac09')?.key).toBe('B¨ac09');
    expect(findEntryByKey(entries, 'Bäc09')?.key).toBe('B¨ac09');
    expect(findEntryByKey(entries, 'Tre67')?.key).toBe('Tr`e67');
    expect(findEntryByKey(entries, 'stacks')?.key).toBe('Stacks');
    expect(findEntryByKey(entries, 'Wei19')).toBeNull();
  });

  it('leaves numbered lists numbered, without keys', () => {
    const entries = splitReferenceEntries(lines('[1] A. Smith. Title.', '[2] B. Jones. Other.'));
    expect(entries.map((e) => [e.number, e.key])).toEqual([[1, null], [2, null]]);
    expect(findEntryByNumber(entries, 2)?.text).toBe('[2] B. Jones. Other.');
  });
});
