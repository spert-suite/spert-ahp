// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** v0.23.4, R4: which results are shown, and beside which items. */
import { describe, expect, it } from 'vitest';
import { orderOf, type Lists } from '../answerOrder';
import { resultsShown, sameItems } from '../resultsOrder';
import type { ItemOrder, StructureDoc, SynthesisBundle } from '../../types/ahp';

const list = (criteria: string, alternatives: string, structureVersion = 99): StructureDoc => {
  const items = (s: string) => [...s].map((id) => ({ id, label: `the ${id}`, description: '' }));
  return { criteria: items(criteria), alternatives: items(alternatives), structureVersion };
};
const order = (criteria: string, alternatives: string): ItemOrder => orderOf(list(criteria, alternatives));
const factor: Record<string, number> = { C: 0.5, D: 0.3, E: 0.2 };
const alternative: Record<string, number> = { r: 0.6, b: 0.25, g: 0.15 };
const local = (a: string, c: string) => alternative[a]! * 10 + factor[c]!;

/** Results whose every number is known by its item: worked out for the factors `cs` and the alternatives `as`. */
function results(cs: string, as: string, itemOrder?: unknown): SynthesisBundle {
  const [F, A] = [[...cs], [...as]];
  const rows = A.map((a) => F.map((c) => local(a, c)));
  return {
    summary: { aggregatedWeights: F.map((c) => factor[c]!), globalScores: A.map((a) => alternative[a]!), localPriorities: rows, synthesisId: 's', ...(itemOrder ? { itemOrder } : {}) },
    individual: {
      individualPriorities: { u1: F.map((c) => factor[c]! + 1) }, individualAlternativeScores: { u1: A.map((a) => alternative[a]! + 1) },
      individualLocalPriorities: { u1: rows.map((r) => r.map((x) => x + 1)) }, individualCR: { u1: { criteria: { cr: 0.1 } } }, individualIncompleteCriteria: { u1: ['D'] },
    },
    diagnostics: { disagreement: { items: F.map((c) => ({ cv: factor[c]! + 2 })) }, pairwiseAgreement: { '0,1': 0.9 } },
  } as unknown as SynthesisBundle;
}

describe('results that name their items', () => {
  it('the same list: shown as they are', () => {
    const s = results('CDE', 'rbg', order('CDE', 'rbg'));
    expect(resultsShown(s, list('CDE', 'rbg'), null)).toEqual({ synthesis: s, results: 'shown' });
    expect(resultsShown(s, list('CDE', 'rbg'), null).synthesis).toBe(s);
  });

  it.each([['factors', 'ECD', 'rbg'], ['alternatives', 'CDE', 'gbr'], ['both', 'DEC', 'bgr']])('another order of the %s: every score is at its item’s place', (_what, cs, as) => {
    const { synthesis, results: said } = resultsShown(results('CDE', 'rbg', order('CDE', 'rbg')), list(cs, as), null);
    expect(said).toBe('shown');
    const { itemOrder, ...summary } = synthesis!.summary;
    expect(itemOrder).toEqual(order('CDE', 'rbg'));
    expect({ ...synthesis, summary }).toEqual(results(cs, as));
  });

  it.each<[string, Lists]>([
    ['an item was added', list('CDE', 'rbgy')], ['an item was removed', list('CDE', 'rb')], ['a factor was added', list('CDEF', 'rbg')],
    ['a factor was removed', list('CD', 'rbg')], ['one went and another came', list('CDE', 'rby')], ['one factor went and another came', list('CDF', 'rbg')],
  ])('%s: withheld, whatever else says', (_what, l) => {
    const s = results('CDE', 'rbg', order('CDE', 'rbg'));
    for (const version of [99, l.criteria.length + l.alternatives.length]) {
      expect(resultsShown(s, { ...l, structureVersion: version }, true)).toEqual({ synthesis: null, results: 'withheld' });
    }
  });

  it('a names list of a wrong shape names nothing: they need the proof of older results', () => {
    const s = results('CD', 'rb', { criteria: 'CD', alternatives: null });
    expect(resultsShown(s, list('CD', 'rb'), false).results).toBe('withheld');
    expect(resultsShown(s, list('CD', 'rb'), true).results).toBe('shown');
  });

  it('as many scores as items, or none', () => {
    expect(resultsShown({ ...results('CD', 'rbg', order('CDE', 'rbg')) }, list('CDE', 'rbg'), true).results).toBe('withheld');
    expect(resultsShown({ ...results('CDE', 'rb', order('CDE', 'rbg')) }, list('CDE', 'rbg'), true).results).toBe('withheld');
  });
});

describe('results from before v0.23.4', () => {
  const s = results('CDE', 'rbg');
  it.each<[string, StructureDoc, boolean | null, string]>([
    ['their own id comes out the same', list('CDE', 'rbg'), true, 'shown'],
    ['it comes out different', list('CDE', 'rbg'), false, 'withheld'],
    ['it is not known yet', list('CDE', 'rbg'), null, 'checking'],
    ['the list was only ever added to', list('CDE', 'rbg', 6), false, 'shown'],
    ['the same, before the id is known', list('CDE', 'rbg', 6), null, 'shown'],
    ['more alternatives than scores, whatever the id says', list('CDE', 'rbgy', 7), true, 'withheld'],
    ['fewer factors than weights, before the id is known', list('CD', 'rbg'), null, 'withheld'],
  ])('%s', (_what, l, confirmed, want) => {
    expect(resultsShown(s, l, confirmed)).toEqual({ synthesis: want === 'shown' ? s : null, results: want });
  });

  it('no results, or no decision: none', () => {
    expect(resultsShown(null, list('CDE', 'rbg'), true)).toEqual({ synthesis: null, results: 'none' });
    expect(resultsShown(s, null, true)).toEqual({ synthesis: null, results: 'none' });
  });
});

it('the same items: in any order; not with one more, one less or another; and with an id twice only in the same places', () => {
  const a = order('CDE', 'rbg');
  expect(sameItems(a, order('EDC', 'gbr'))).toBe(true);
  for (const b of [order('CDEF', 'rbg'), order('CD', 'rbg'), order('CDE', 'rby'), order('CDF', 'rbg')]) expect(sameItems(a, b)).toBe(false);
  expect(sameItems(order('CC', 'rr'), order('CC', 'rr'))).toBe(true);
  expect(sameItems(order('C', 'rrb'), order('C', 'brr'))).toBe(false);
});
