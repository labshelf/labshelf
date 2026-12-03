// Tests detection of statement and section references ("Lemma 4.1", "Section 3") and the guards against other papers' statements.
import { findInTextReferences } from '../../src/reader/inTextReferences';
import { deriveStatementKey, deriveStatementWord, findStatementReferences, type StatementReference } from '../../src/reader/statementReferences';

const labels = (text: string): string[] =>
  findInTextReferences(text)
    .filter((r): r is StatementReference => r.kind === 'statement')
    .map((r) => `${r.word} ${r.label}${r.section ? ' §' : ''}`);

describe('findStatementReferences', () => {
  it('finds a statement reference with its exact range', () => {
    const text = 'Lemma 2.1 to the extended row gives the asserted nonzero Tor class.';
    expect(findStatementReferences(text)).toEqual([{ kind: 'statement', start: 0, end: 9, word: 'lemma', label: '2.1', section: false }]);
  });

  it.each([
    ['Proposition 6.2 proves Theorem I.', ['proposition 6.2', 'theorem I']],
    ['the four-entry relation of Theorem II, with', ['theorem II']],
    ['by Thm. 4.0.27 and Cor 3', ['theorem 4.0.27', 'corollary 3']],
    ['Prop. A.2 shows why', ['proposition A.2']],
    ['proved in Section 8. Flatness', ['section 8 §']],
    ['see §7.1 and § 3', ['section 7.1 §', 'section 3 §']],
    ['in Appendix A we', ['appendix A §']],
    ['Chapter 2 and Subsection 7.3', ['chapter 2 §', 'section 7.3 §']],
    ['pelo Teorema 2.1 e a Proposição 3.4', ['theorem 2.1', 'proposition 3.4']],
    ['LEMMA 4.1. Let', ['lemma 4.1']],
  ])('reads %s', (text, expected) => {
    expect(labels(text)).toEqual(expected);
  });

  it('gives each label of a list its own reference', () => {
    expect(labels('Lemmas 4.1 and 4.2 give')).toEqual(['lemma 4.1', 'lemma 4.2']);
    expect(labels('Propositions 2.1–2.3 show')).toEqual(['proposition 2.1', 'proposition 2.3']);
    expect(labels('Theorems 1.2, 1.3 and 1.4')).toEqual(['theorem 1.2', 'theorem 1.3', 'theorem 1.4']);
    const text = 'Lemmas 4.1 and 4.2 give';
    const second = findStatementReferences(text)[1]!;
    expect(text.slice(second.start, second.end)).toBe('4.2');
  });

  it('does not run a singular word on into an unrelated number', () => {
    expect(labels('by Lemma 2.1, 3 is a root')).toEqual(['lemma 2.1']);
  });

  it('ignores words without a label and words inside other words', () => {
    expect(labels('the following lemma shows that Subsections are fine; Prepositional 3')).toEqual([]);
  });

  describe('statements of other works', () => {
    it.each([
      'the positive cases of [Ste23, Lemma 4.0.27, pp. 161–162] concern principal ideals',
      'conditions in group (1) of [Ste23, Proposition 4.0.2, pp. 153–154] imply the',
      'as proved in [12, Thm. 3].',
      'by Proposition 4.0.2 of [Ste23], the',
      'Theorem 3 in [12] gives',
      'Lemma 2 of Ref. 4 gives',
      'Theorem 1 of Steffens [Ste23] gives',
      'see [Ste23], Proposition 4.0.2 for',
    ])('ignores the statement in %s', (text) => {
      expect(labels(text)).toEqual([]);
    });

    it('ignores a statement inside a citation broken across lines', () => {
      expect(labels('The external-tensor conditions in [Ste23, Proposition 4.0.2 and')).toEqual([]);
      expect(labels('Theorem 3.2.7(2), p. 12]. The quasi-finite alternative (1) does not impose this graded-')).toEqual([]);
      expect(labels('Lemma 4.1.6, p. 19]. The scalar extensions')).toEqual([]);
    });

    it('keeps a statement before a half-open interval', () => {
      expect(labels('by Lemma 3.1 on (0, 1] the')).toEqual(['lemma 3.1']);
    });

    it('keeps a statement after a citation that closed the sentence', () => {
      expect(labels('as in [Zen26]. Lemma 3.1 shows')).toEqual(['lemma 3.1']);
    });
  });
});

describe('statement words and keys', () => {
  it.each([
    ['Thm.', 'theorem'], ['Lemmas', 'lemma'], ['Corollaries', 'corollary'], ['Appendices', 'appendix'],
    ['Proposições', 'proposition'], ['§', 'section'], ['Subsection', 'section'], ['Sec.', 'section'], ['Figure', null],
  ])('folds %s to %s', (printed, word) => {
    expect(deriveStatementWord(printed)).toBe(word);
  });

  it('keys statements by word and every section-like word alike', () => {
    expect(deriveStatementKey('lemma', '4.1', false)).toBe('lemma:4.1');
    expect(deriveStatementKey('appendix', 'a', true)).toBe('section:A');
    expect(deriveStatementKey('section', 'A', true)).toBe('section:A');
  });
});
