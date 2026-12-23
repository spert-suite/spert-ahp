// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** v0.23.4, R1 and R2: which items a response's positions mean, and what a save and a list change make of them. */
import { describe, expect, it } from 'vitest';
import { allInListOrder, inFileOrder, inListOrder, isOrder, namesNoItem, orderOf, orderUsed, sameOrder, withAnswers, withOrderBefore, type Lists } from '../answerOrder';
import { createResponseDoc } from '../models/AHPModel';
import type { ComparisonMap, ItemOrder, ResponseDoc } from '../../types/ahp';

const list = (criteria: string, alternatives: string): Lists => {
  const items = (s: string) => [...s].map((id) => ({ id, label: `the ${id}`, description: '' }));
  return { criteria: items(criteria), alternatives: items(alternatives) };
};
const order = (criteria: string, alternatives: string): ItemOrder => orderOf(list(criteria, alternatives));
const answers = (criteriaMatrix: ComparisonMap, alternativeMatrices: Record<string, ComparisonMap> = {}, orders: Partial<ResponseDoc> = {}): ResponseDoc => ({
  ...createResponseDoc('ana'), lastModifiedAt: 7, criteriaMatrix, alternativeMatrices, ...orders,
});
/** Red over Blue 9, Red over Green 5, Green over Blue 9, in the list Red, Blue, Green. */
const RBG = { '0,1': 9, '0,2': 5, '1,2': 1 / 9 };

describe('reading: a response in the list its reader is using', () => {
  it.each([
    ['the same list', 'RBG', RBG],
    ['Red has gone', 'BG', { '0,1': 1 / 9 }],
    ['Blue and Green have changed places', 'RGB', { '0,2': 9, '0,1': 5, '1,2': 9 }],
    ['Green went to the top', 'GRB', { '1,2': 9, '0,1': 1 / 5, '0,2': 9 }],
    ['one was added in front', 'YRBG', { '1,2': 9, '1,3': 5, '2,3': 1 / 9 }],
    ['none of them is left', 'XY', {}],
  ])('%s', (_what, now, want) => {
    const factors = inListOrder(answers(RBG, {}, { itemOrder: order('RBG', '') }), list(now, 'ab'));
    expect(factors.criteriaMatrix).toEqual(want);
    const alternatives = inListOrder(answers({}, { C: RBG }, { itemOrder: order('C', 'RBG') }), list('C', now));
    expect(alternatives.alternativeMatrices).toEqual({ C: want });
  });

  it('the save’s own order outranks the one a list change gave; without either, the list as it is', () => {
    const both = answers(RBG, {}, { itemOrder: order('RBG', ''), orderBefore: order('GBR', '') });
    expect(orderUsed(both, list('XYZ', ''))).toEqual(order('RBG', ''));
    expect(orderUsed(answers(RBG, {}, { orderBefore: order('GBR', '') }), list('XYZ', ''))).toEqual(order('GBR', ''));
    expect(inListOrder(answers(RBG), list('XYZ', '')).criteriaMatrix).toEqual(RBG);
  });

  it('a factor that is not in the list takes its layer with it, and no order is left beside the answers', () => {
    const r = inListOrder(answers({}, { C: { '0,1': 3 }, D: { '0,1': 4 } }, { itemOrder: order('CD', 'ab'), orderBefore: order('DC', 'ab') }), list('D', 'ab'));
    expect(r.alternativeMatrices).toEqual({ D: { '0,1': 4 } });
    expect(r).not.toHaveProperty('itemOrder');
    expect(r).not.toHaveProperty('orderBefore');
  });

  it('a position past the end of its own order names no item', () => {
    const past = { '0,1': 2, '1,2': 3, '0,9': 4 };
    expect(inListOrder(answers(past), list('RB', '')).criteriaMatrix).toEqual({ '0,1': 2 });
    expect(inListOrder(answers(past, {}, { itemOrder: order('RB', '') }), list('BRG', '')).criteriaMatrix).toEqual({ '0,1': 1 / 2 });
  });

  it('turning an answer over twice gives back the same number, for the whole scale', () => {
    for (let n = 1; n <= 9; n++) {
      for (const v of [n, 1 / n]) {
        const there = inListOrder(answers({ '0,1': v }, {}, { itemOrder: order('RB', '') }), list('BR', ''));
        const back = inListOrder({ ...there, itemOrder: order('BR', '') }, list('RB', ''));
        expect(back.criteriaMatrix).toEqual({ '0,1': v });
      }
    }
  });

  it('keeps the rest of the response, and changes nothing it was given', () => {
    const stored = answers(RBG, { C: RBG }, { itemOrder: order('RBG', 'RBG') });
    const copy = structuredClone(stored);
    const read = allInListOrder({ ana: stored }, list('GB', 'GB'))['ana']!;
    expect(read).toMatchObject({ userId: 'ana', status: 'in_progress', lastModifiedAt: 7, cr: {} });
    expect(stored).toEqual(copy);
  });

  it('a list with one id twice (a file made by hand) reads by place while nothing moved', () => {
    expect(inListOrder(answers(RBG), list('RRR', '')).criteriaMatrix).toEqual(RBG);
  });

  it.each([[null], [5], [[]], [{}], [{ criteria: ['R'] }], [{ criteria: ['R'], alternatives: [5] }]])('%j is no order', (bad) => {
    expect(isOrder(bad)).toBe(false);
    const r = answers(RBG, {}, { itemOrder: bad as unknown as ItemOrder, orderBefore: order('RBG', '') });
    expect(inListOrder(r, list('BG', '')).criteriaMatrix).toEqual({ '0,1': 1 / 9 });
  });
});

describe('writing: a save loses nothing', () => {
  it('writes the whole response in the order that was looked at; what has gone stands behind it with its pairs', () => {
    const r = answers({ '0,1': 3 }, { C: RBG }, { itemOrder: order('CD', 'RBG') });
    const next = withAnswers(r, list('CD', 'GB'), order('CD', 'GB'), 'C', { '0,1': 4 });
    expect(next.itemOrder).toEqual(order('CD', 'GBR'));
    expect(next.alternativeMatrices).toEqual({ C: { '0,1': 4, '1,2': 1 / 9, '0,2': 1 / 5 } });
    expect(next.criteriaMatrix).toEqual({ '0,1': 3 });
    expect(inListOrder(next, list('CD', 'RBG')).alternativeMatrices).toEqual({ C: { '0,1': 9, '0,2': 5, '1,2': 1 / 4 } });
  });

  it('takes the order it was set in, not the list as it has become', () => {
    const next = withAnswers(answers({ '0,1': 3 }), list('DC', ''), order('CD', ''), 'criteria', { '0,1': 7 });
    expect(inListOrder(next, list('DC', '')).criteriaMatrix).toEqual({ '0,1': 1 / 7 });
  });

  it('uses the order a list change gave, once, and then its own', () => {
    const next = withAnswers(answers(RBG, {}, { orderBefore: order('RBG', '') }), list('GB', ''), order('GB', ''), 'criteria', {});
    expect(next).not.toHaveProperty('orderBefore');
    expect(inListOrder(next, list('RBG', '')).criteriaMatrix).toEqual(RBG);
  });

  it('a factor that has answers and is in no order goes behind; one without answers does not', () => {
    const next = withAnswers(answers({}, { gone: { '0,1': 2 }, empty: {} }), list('C', 'ab'), order('C', 'ab'), 'C', { '0,1': 5 });
    expect(next.itemOrder!.criteria).toEqual(['C', 'gone']);
    expect(next.alternativeMatrices['gone']).toEqual({ '0,1': 2 });
  });

  it('the factor compared under is in the order, though the list it was set in has it no more', () => {
    const next = withAnswers(answers({}), list('C', 'ab'), order('C', 'ab'), 'gone', { '0,1': 5 });
    expect(next.itemOrder!.criteria).toEqual(['C', 'gone']);
    expect(namesNoItem(next, list('C', 'ab'))).toBe(false);
  });

  it('a position past the end of the stored order is dropped, not given to the items put behind', () => {
    const next = withAnswers(answers({ '0,1': 2, '0,2': 9 }, {}, { itemOrder: order('RB', '') }), list('RB', ''), order('XY', ''), 'criteria', {});
    expect(next.itemOrder!.criteria).toEqual(['X', 'Y', 'R', 'B']);
    expect(next.criteriaMatrix).toEqual({ '2,3': 2 });
  });
});

describe('a change of the list', () => {
  it('gives the list before it to whoever has answers and no order, and touches nothing else', () => {
    const people = {
      ana: answers(RBG), ben: answers({}, { C: { '0,1': 3 } }), carl: answers({}, { C: {} }),
      dora: answers(RBG, {}, { itemOrder: order('GB', '') }), eve: answers(RBG, {}, { orderBefore: order('BG', '') }),
    };
    const { responses, given } = withOrderBefore(people, list('RBG', 'ab'));
    expect(given).toEqual(['ana', 'ben']);
    expect(responses).toEqual({ ...people, ana: { ...people.ana, orderBefore: order('RBG', 'ab') }, ben: { ...people.ben, orderBefore: order('RBG', 'ab') } });
  });

  it('a new name is the same order; an add, a removal and another place are not', () => {
    const before = orderOf(list('CD', 'ab'));
    expect(sameOrder(before, orderOf({ ...list('CD', 'ab'), criteria: [{ id: 'C', label: 'New', description: '' }, { id: 'D', label: 'D', description: '' }] }))).toBe(true);
    for (const now of [list('CDE', 'ab'), list('C', 'ab'), list('DC', 'ab'), list('CD', 'ba')]) expect(sameOrder(before, orderOf(now))).toBe(false);
  });
});

/** Reads a file back as the import does: its positions mean its own list. */
const copyOf = (r: ResponseDoc, l: Lists): ResponseDoc => ({ ...inFileOrder(r, l), itemOrder: orderOf(l) });

describe('answers that name no item', () => {
  it.each<[string, ResponseDoc, Lists, boolean]>([
    ['every position in the list, and no order', answers(RBG, { R: RBG }), list('RBG', 'abc'), false],
    ['a factor position past the end of the list', answers(RBG), list('RB', 'abc'), true],
    ['an alternative position past it', answers({}, { R: RBG }), list('R', 'ab'), true],
    ['answers under a factor the list does not have', answers({}, { X: { '0,1': 2 } }), list('R', 'ab'), true],
    ['no answer under such a factor', answers({}, { X: {} }), list('R', 'ab'), false],
    ['an item has gone from the list, and the order has it', answers(RBG, { R: RBG }, { itemOrder: order('RBG', 'abc') }), list('B', 'a'), false],
    ['the same by the order a list change gave', answers(RBG, { R: RBG }, { orderBefore: order('RBG', 'abc') }), list('B', 'a'), false],
    ['a position past the end of the order, in the list', answers(RBG, {}, { orderBefore: order('RB', '') }), list('RBG', ''), true],
    ['answers under a factor the list has and the order does not', answers({}, { G: { '0,1': 2 } }, { itemOrder: order('RB', 'ab') }), list('RBG', 'ab'), true],
    ['nothing at all', answers({}), list('', ''), false],
  ])('%s', (_what, r, l, want) => {
    expect(namesNoItem(r, l)).toBe(want);
    expect(namesNoItem(copyOf(r, l), l)).toBe(want);
  });

  it('a file of answers that all name an item holds what the page shows, and nothing else', () => {
    const r = answers(RBG, { R: RBG, B: { '0,1': 2 } }, { itemOrder: order('RBG', 'abc') });
    for (const l of [list('RBG', 'abc'), list('GR', 'cb'), list('YRB', 'a')]) expect(inFileOrder(r, l)).toEqual(inListOrder(r, l));
  });

  it.each<[string, string, string, ComparisonMap, ComparisonMap]>([
    ['the order is shorter than the list', 'RB', 'RBGY', { '0,1': 9, '0,2': 5 }, { '0,1': 9, '0,4': 5 }],
    ['the order is longer than the list', 'RBG', 'BG', { '1,2': 9, '1,3': 5 }, { '0,1': 9, '0,2': 5 }],
    ['the order is as long as the list', 'RBG', 'GBR', { '0,1': 9, '0,4': 5 }, { '1,2': 1 / 9, '2,4': 5 }],
    ['one of the two has left the list, the other names nothing', 'RBG', 'BG', { '0,3': 5 }, { '2,3': 5 }],
    ['neither names anything', 'RB', 'RBG', { '2,3': 5 }, { '3,4': 5 }],
    ['the item at place 0, seen from the end', 'RB', 'BGR', { '0,2': 5 }, { '2,3': 5 }],
  ])('in a file they stand past the end of its list: %s', (_what, own, now, stored, want) => {
    expect(inFileOrder(answers(stored, {}, { itemOrder: order(own, '') }), list(now, '')).criteriaMatrix).toEqual(want);
    expect(inFileOrder(answers({}, { C: stored }, { orderBefore: order('C', own) }), list('C', now)).alternativeMatrices).toEqual({ C: want });
  });

  it('two that would stand in one place: one of them is enough to tell', () => {
    const r = answers({ '0,3': 5, '3,4': 6, '1,3': 7 }, {}, { itemOrder: order('RBG', '') });
    expect(inFileOrder(r, list('G', '')).criteriaMatrix).toEqual({ '1,2': 7 });
    expect(namesNoItem(copyOf(r, list('G', '')), list('G', ''))).toBe(true);
  });

  it('under a factor: its own id, when the list does not have it; past the end of the list as well as shown, when it has', () => {
    const r = answers({}, { X: { '0,1': 2 }, G: { '0,1': 3 }, B: { '0,1': 4, '0,2': 5 } }, { itemOrder: order('RB', 'ab') });
    expect(inFileOrder(r, list('RG', 'ba')).alternativeMatrices).toEqual({ X: { '0,1': 2 }, G: { '0,1': 1 / 3, '2,3': 3 }, B: { '1,2': 5 } });
  });

  it('a copy says it exactly when the original does, and so does a copy of the copy, in 4,000 random responses', () => {
    let seed = 20261222;
    const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
    const some = (from: string) => [...from].filter(() => rnd(3) > 0).sort(() => rnd(3) - 1).join('');
    const map = () => Object.fromEntries(Array.from({ length: rnd(3) }, () => { const i = rnd(3); return [`${i},${i + 1 + rnd(2)}`, 1 + rnd(9)]; }));
    const count = { said: 0, not: 0 };
    for (let k = 0; k < 4000; k++) {
      const orders = [{}, { itemOrder: order(some('RBGYP'), some('abcde')) }, { orderBefore: order(some('RBGYP'), some('abcde')) }][rnd(3)];
      const r = answers(map(), Object.fromEntries([...some('RBGX')].map((f) => [f, map()])), orders);
      const l = list(some('RBGYP'), some('abcde'));
      const copy = copyOf(r, l);
      expect(namesNoItem(copy, l)).toBe(namesNoItem(r, l));
      expect(namesNoItem(copyOf(copy, l), l)).toBe(namesNoItem(r, l));
      expect(inListOrder(copy, l)).toEqual(inListOrder(r, l));
      count[namesNoItem(r, l) ? 'said' : 'not']++;
    }
    expect(Math.min(count.said, count.not)).toBeGreaterThan(300);
  });
});
