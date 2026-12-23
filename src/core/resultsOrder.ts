// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** v0.23.4 (R4): scores are shown only beside the items they were worked out for. */
import { isOrder, orderOf, sameOrder, type Lists } from './answerOrder';
import type { ItemOrder, ResultsState, StructureDoc, SynthesisBundle } from '../types/ahp';

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && new Set(a).size === a.length && a.every((id) => b.includes(id));

/** The same factors and the same alternatives, in any order. */
export const sameItems = (a: ItemOrder, b: ItemOrder): boolean =>
  sameOrder(a, b) || (sameSet(a.criteria, b.criteria) && sameSet(a.alternatives, b.alternatives));

/** `s`, whose scores stand in the order `from`, with each score at its item's place in `l` (the same items). */
function scoresInListOrder(s: SynthesisBundle, from: ItemOrder, l: Lists): SynthesisBundle {
  const to = orderOf(l);
  if (sameOrder(from, to)) return s;
  const factors = to.criteria.map((id) => from.criteria.indexOf(id));
  const alternatives = to.alternatives.map((id) => from.alternatives.indexOf(id));
  const moved = <T,>(v: T[] | undefined, places: number[]): T[] => (v ? places.map((i) => v[i]!) : []);
  const movedRows = (v: number[][] | undefined) => moved(v, alternatives).map((row) => moved(row, factors));
  const each = <T,>(o: Record<string, T> | undefined, f: (v: T) => T): Record<string, T> =>
    Object.fromEntries(Object.entries(o ?? {}).map(([voter, v]) => [voter, f(v)]));
  const { summary, individual, diagnostics } = s;
  return {
    summary: {
      ...summary,
      aggregatedWeights: moved(summary.aggregatedWeights, factors),
      globalScores: moved(summary.globalScores, alternatives),
      localPriorities: movedRows(summary.localPriorities),
    },
    individual: {
      ...individual,
      individualPriorities: each(individual?.individualPriorities, (v) => moved(v, factors)),
      individualAlternativeScores: each(individual?.individualAlternativeScores, (v) => moved(v, alternatives)),
      individualLocalPriorities: each(individual?.individualLocalPriorities, movedRows),
    },
    diagnostics: { ...diagnostics, disagreement: { items: moved(diagnostics?.disagreement?.items, factors) } },
  };
}

/**
 * What the page shows of the results its decision publishes (`synthesis`: those, or none, since v0.23.3's R3).
 *
 * Results that name their items (a run of v0.23.4 or later) are shown beside the same items in any order, each score at
 * its item's place. Results that don't are shown only when something says that nothing has moved since: a list that was
 * only ever added to, whose version is then its number of items; or `confirmed`, their own id made again from what is
 * stored (useShownResults). It is null until that is known, and then neither they nor the sentence is shown.
 */
export function resultsShown(
  synthesis: SynthesisBundle | null,
  structure: StructureDoc | null,
  confirmed: boolean | null,
): { synthesis: SynthesisBundle | null; results: ResultsState } {
  if (!synthesis || !structure) return { synthesis: null, results: 'none' };
  const withheld = { synthesis: null, results: 'withheld' } as const;
  const { itemOrder, globalScores, aggregatedWeights } = synthesis.summary;
  const { criteria, alternatives, structureVersion } = structure;
  if (aggregatedWeights?.length !== criteria.length || globalScores?.length !== alternatives.length) return withheld;
  if (isOrder(itemOrder)) {
    if (!sameItems(itemOrder, orderOf(structure))) return withheld;
    return { synthesis: scoresInListOrder(synthesis, itemOrder, structure), results: 'shown' };
  }
  if (structureVersion === criteria.length + alternatives.length || confirmed) return { synthesis, results: 'shown' };
  return confirmed === null ? { synthesis: null, results: 'checking' } : withheld;
}
