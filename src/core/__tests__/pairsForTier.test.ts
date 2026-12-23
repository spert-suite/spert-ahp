// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** v0.23.4, R6: below "Complete" an answer given is never un-asked, and a list that never changed asks what it always did. */
import { describe, expect, it } from 'vitest';
import { checkConnectivity, pairsForTier, selectComparisonsForTier } from '../math/matrix';
import { aggregateIJ } from '../math/aggregation';
import type { ComparisonMap, ComparisonPair, CompletionTier } from '../../types/ahp';

const keys = (pairs: ComparisonPair[]) => pairs.map(([i, j]) => `${i},${j}`);
const map = (ks: string[], v = 2): ComparisonMap => Object.fromEntries(ks.map((k) => [k, v]));
const LOWER: CompletionTier[] = [1, 2, 3];
let seed = 7;
const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
const randomPairs = (n: number) => keys(selectComparisonsForTier(n, 4)).filter(() => rnd(3) === 0);

it.each([1, 2, 3, 4] as CompletionTier[])('tier %i: any part of the usual pairs answered, up to seven items: the usual pairs, in their order', (tier) => {
  for (let n = 0; n <= 7; n++) {
    const usual = keys(selectComparisonsForTier(n, tier));
    const parts = usual.length <= 10 ? Array.from({ length: 2 ** usual.length }, (_, bits) => usual.filter((_k, i) => bits & (1 << i))) : Array.from({ length: 200 }, () => usual.filter(() => rnd(2)));
    for (const part of parts) expect(keys(pairsForTier(n, tier, map(part.reverse())))).toEqual(usual);
  }
});

describe.each(LOWER)('tier %i, whatever was answered (300 random layers of 2 to 9 items)', (tier) => {
  const cases = Array.from({ length: 300 }, () => { const n = 2 + rnd(8); return { n, answered: randomPairs(n) }; });

  it('asks for every pair answered; for as many as the tier asks for; and so that they connect every item', () => {
    for (const { n, answered } of cases) {
      const asked = keys(pairsForTier(n, tier, map(answered)));
      expect(asked).toEqual(expect.arrayContaining(answered));
      expect(asked.length).toBeGreaterThanOrEqual(selectComparisonsForTier(n, tier).length);
      expect(checkConnectivity(n, map(asked)).connected).toBe(true);
      expect(asked).toEqual([...asked].sort((a, b) => Number(a[0]) - Number(b[0]) || Number(a[2]) - Number(b[2])));
    }
  });

  it('asks for nothing more than that: without its last new pair they would be too few, or leave an item out', () => {
    for (const { n, answered } of cases) {
      const usual = keys(selectComparisonsForTier(n, tier));
      const more = keys(pairsForTier(n, tier, map(answered))).filter((k) => !answered.includes(k));
      expect(more.every((k) => usual.includes(k))).toBe(true);
      const last = usual.filter((k) => more.includes(k)).pop();
      if (!last) continue;
      const without = [...answered, ...more.filter((k) => k !== last)];
      expect(without.length < usual.length || !checkConnectivity(n, map(without)).connected).toBe(true);
    }
  });
});

it('answers at places the list does not have ask for nothing', () => {
  expect(keys(pairsForTier(3, 1, map(['0,5', '1,2'])))).toEqual(['0,1', '1,2']);
});

describe('a run', () => {
  const voting = ['a', 'b'].map((userId) => ({ userId, isVoting: true }));
  const run = (n: number, tier: CompletionTier, a: ComparisonMap, b: ComparisonMap) =>
    aggregateIJ([{ userId: 'a', comparisons: a }, { userId: 'b', comparisons: b }], null, voting, n, tier);

  it('counts every pair a voter answered, also one the tier would not ask for', () => {
    const { consensusComparisons } = run(4, 1, { '0,1': 4, '0,2': 1, '0,3': 1, '2,3': 9 }, { '0,1': 1, '1,3': 5 });
    expect(consensusComparisons).toEqual({ '0,1': 2, '0,2': 1, '0,3': 1, '1,3': expect.closeTo(5, 9), '2,3': expect.closeTo(9, 9) });
  });

  it('is content with pairs other than the usual ones, when they are enough and connect every item', () => {
    expect(Object.keys(run(4, 1, { '0,1': 2, '1,2': 2 }, { '2,3': 2 }).consensusComparisons)).toEqual(['0,1', '1,2', '2,3']);
  });

  it.each<[string, ComparisonMap, ComparisonMap, [number, number]]>([
    ['too few', { '0,1': 2 }, { '1,2': 2 }, [0, 2]],
    ['enough, and an item left out', { '0,1': 2, '1,2': 2 }, { '0,2': 2 }, [0, 3]],
  ])('is refused, naming the first pair no one answered, when they are %s', (_what, a, b, pair) => {
    expect(() => run(4, 1, a, b)).toThrow(expect.objectContaining({ code: 'INSUFFICIENT_OVERLAP', pair }));
  });

  it('is not refused for a pair that someone finished is not asked for', () => {
    for (const tier of LOWER) for (let k = 0; k < 200; k++) {
      const n = 3 + rnd(5);
      const finished = map(keys(pairsForTier(n, tier, map(randomPairs(n)))));
      expect(() => run(n, tier, finished, map(randomPairs(n)))).not.toThrow();
    }
  });
});
