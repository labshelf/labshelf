// Tests matching a PDF reference entry to the source bibliography: by printed label, by title, by bibitem order, and no guessing.
import { cleanBibTitle, findBibByLabel, matchBibEntry } from '../../src/reader/sourceBibMatch';
import type { SourceBibEntry } from '../../src/paperSource/types';

const bib: SourceBibEntry[] = [
  { key: 'Steffens2023', title: 'Derived $C^\\infty$-Geometry I: Foundations', year: 2023, arxivId: '2304.08671' },
  { key: 'Nagel1973', title: 'Factorization of Flat Functions', year: 1973 },
  { key: 'StacksProject', title: 'The {Stacks} project' },
  { key: 'Malgrange1966', title: 'Ideals of Differentiable Functions' },
];

describe('cleanBibTitle', () => {
  it('turns inline math into readable symbols', () => {
    expect(cleanBibTitle('Derived $C^\\infty$-Geometry I: Foundations')).toBe('Derived C∞-Geometry I: Foundations');
    expect(cleanBibTitle('On \\(\\alpha_{n}\\) and {II}')).toBe('On α_n and II');
  });
});

describe('matchBibEntry', () => {
  it('matches the printed alpha label to the .bbl label, accents folded', () => {
    const labelled: SourceBibEntry[] = [{ key: 'baec', label: 'Bäc09', title: 'X' }, { key: 'w', label: 'Wei19' }];
    expect(findBibByLabel('B¨ac09', labelled)?.key).toBe('baec');
    expect(matchBibEntry({ text: 'anything', key: 'Wei19' }, labelled)?.key).toBe('w');
  });

  it('matches by a title mostly contained in the entry text', () => {
    const text = '[Ste23] P. Steffens, Derived C∞-geometry I: foundations, arXiv:2304.08671, 2023.';
    expect(matchBibEntry({ text, key: 'Ste23' }, bib)?.key).toBe('Steffens2023');
    expect(matchBibEntry({ text: '[Nag73] A. Nagel, Factorization of flat functions, Indiana Univ. Math. J. 22 (1973).' }, bib)?.key).toBe('Nagel1973');
  });

  it('reads accents pdf.js extracted as spacing marks', () => {
    const french: SourceBibEntry[] = [{ key: 'tm', title: 'Idéaux de fonctions différentiables. II' }, { key: 'o', title: 'Other Paper Title Here' }];
    expect(matchBibEntry({ text: '[TM70] J.-C. Tougeron. “Id´eaux de fonctions diff´erentiables. II”. 1970.' }, french)?.key).toBe('tm');
  });

  it('ignores titles shorter than three words and ambiguous ties', () => {
    expect(matchBibEntry({ text: 'The Stacks project authors, 2026.' }, bib)?.key).toBe('StacksProject');
    expect(matchBibEntry({ text: 'Stacks project' }, bib)).toBeNull();
    const twins: SourceBibEntry[] = [{ key: 'a', title: 'Ideals of Smooth Functions' }, { key: 'b', title: 'Ideals of Smooth Functions' }];
    expect(matchBibEntry({ text: 'B. Malgrange, Ideals of smooth functions, 1966' }, twins)).toBeNull();
  });

  it('uses the n-th bibitem only when the source lists bibitems that agree with the entry', () => {
    const items: SourceBibEntry[] = [{ key: 'x', text: 'A. Author, First paper, 2001.' }, { key: 'y', text: 'B. Writer, Second work on rings, 2002.' }];
    expect(matchBibEntry({ text: '[2] B. Writer, Second work on rings, 2002.', number: 2 }, items)?.key).toBe('y');
    expect(matchBibEntry({ text: '[2] C. Someone, Unrelated, 1999.', number: 2 }, items)).toBeNull();
    expect(matchBibEntry({ text: '[2] whatever', number: 2 }, bib)).toBeNull();
  });
});
