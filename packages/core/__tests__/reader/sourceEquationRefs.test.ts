// Tests that a bare "(3.2)" counts as an equation reference only where the paper's source has an \eqref with the same words around it.
import { deriveEquationContexts, findConfirmedEquationRefs } from '../../src/reader/sourceEquationRefs';
import type { SourceAnchor } from '../../src/paperSource/types';

const anchor = (kind: SourceAnchor['kind'], before: string, after: string, keys = ['eq:a']): SourceAnchor => ({ kind, command: kind, keys, before, after });
const contexts = deriveEquationContexts({
  anchors: [
    anchor('eqref', 'row agrees with the translated polynomial row Multiplying', 'by the cutoff therefore gives the global relation'),
    anchor('eqref', 'also gives where denotes that interval Leibniz\'s formula', 'and imply that every mixed derivative of is'),
    anchor('ref', 'as shown in', 'the map is injective', ['eq:b']),
    anchor('ref', 'Lemma', 'shows', ['lem:c']),
    anchor('cite', 'as proved in the paper', 'we get'),
  ],
  labels: [{ key: 'eq:a', env: 'equation' }, { key: 'eq:b', env: 'align' }, { key: 'lem:c', env: 'lemma' }],
});
const labels = (text: string, around = {}): string[] => findConfirmedEquationRefs(text, contexts, around).map((r) => (r.kind === 'float' ? r.label : ''));

describe('findConfirmedEquationRefs', () => {
  it('keeps \\eqref and \\ref to equation labels, drops the rest', () => {
    expect(contexts).toHaveLength(3);
  });

  it('confirms a label whose three preceding words match', () => {
    expect(labels('the translated polynomial row. Multiplying (4.3) by the cutoff')).toEqual(['4.3']);
  });

  it('reads accents, case and punctuation loosely', () => {
    expect(labels('AS SHOWN, IN (2.1b) the map is injective')).toEqual(['2.1b']);
  });

  it('confirms each label of a range from the shared context', () => {
    expect(labels('Leibniz’s formula (5.1)–(5.3) and imply that')).toEqual(['5.1', '5.3']);
  });

  it('takes the words before from the previous line when the label opens the line', () => {
    expect(labels('(4.3) by the cutoff', { previous: 'agrees with the translated polynomial row. Multiplying' })).toEqual(['4.3']);
    expect(labels('(4.3) by a constant', { previous: 'something else entirely' })).toEqual([]);
  });

  it('skips variables and reference numbers the source drops', () => {
    expect(labels('map on the tensor product. The class ξ from (6.5) satisfies')).toEqual([]);
    expect(findConfirmedEquationRefs('relation in Proposition 6.1. By (6.2), the nonzero', deriveEquationContexts({
      anchors: [anchor('eqref', 'Apply Lemma to the relation in Proposition By', 'the nonzero tensor')], labels: [],
    }))).toHaveLength(1);
  });

  it('confirms two words before with two words after', () => {
    expect(labels('x ≥ 0 shown in (7.1) the map')).toEqual(['7.1']);
  });

  it('ignores enumerations, coordinates and unrelated parentheses', () => {
    expect(labels('the following hold: (1) every ideal is closed; (2) the map')).toEqual([]);
    expect(labels('on the interval (0, 1) and at (2.5) the value')).toEqual([]);
  });

  it('finds nothing without source contexts or inside references already found', () => {
    expect(findConfirmedEquationRefs('polynomial row. Multiplying (4.3) by', [])).toEqual([]);
    expect(findConfirmedEquationRefs('polynomial row Multiplying (4.3) by', contexts, {}, [[27, 32]])).toEqual([]);
  });
});
