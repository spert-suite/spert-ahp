// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * A comparison stays with its own two items (v0.23.4). A response stores its comparisons by position ("0,1"), and an
 * order beside them says which items those positions mean:
 *
 *  - `itemOrder`, written by the person's own save: the list they were looking at, then every other item they answered for;
 *  - `orderBefore`, given by a change of the list to whoever had answers and no order: the list as it was before it.
 *
 * With neither, the positions mean the list as it is: nothing was changed since (by v0.23.4 or later). The storages hand
 * over what is stored. Whoever uses the answers turns them into the list in hand (`inListOrder`): the page, the list on
 * the page; a run, the list it started with; an export, the list it writes. Reading never writes.
 */
import type { ComparisonMap, ItemOrder, ResponseDoc, StructureDoc } from '../types/ahp';

export type Lists = Pick<StructureDoc, 'criteria' | 'alternatives'>;
type Responses = Record<string, ResponseDoc>;

export const orderOf = (l: Lists): ItemOrder => ({
  criteria: l.criteria.map((x) => x.id),
  alternatives: l.alternatives.map((x) => x.id),
});

const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((id) => typeof id === 'string');

/** Another member can write anything here, and an order of the wrong shape is no order. */
export function isOrder(v: unknown): v is ItemOrder {
  const o = v as Partial<ItemOrder> | null | undefined;
  return typeof o === 'object' && o !== null && isIds(o.criteria) && isIds(o.alternatives);
}

const storedOrder = (r: ResponseDoc): ItemOrder | undefined => [r.itemOrder, r.orderBefore].find(isOrder);

/** The items the positions of `r` mean; `l` is the list `r` was read beside. */
export const orderUsed = (r: ResponseDoc, l: Lists): ItemOrder => storedOrder(r) ?? orderOf(l);

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/** The same items in the same places: a new name alone changes nothing. */
export const sameOrder = (a: ItemOrder, b: ItemOrder): boolean =>
  sameIds(a.criteria, b.criteria) && sameIds(a.alternatives, b.alternatives);

const some = (m: ComparisonMap | undefined) => Object.keys(m ?? {}).length > 0;

/** For a place in `from`, where the same item stands in `to`; undefined when there is no such item in either. */
function placesIn(to: readonly string[], from: readonly string[]): (i: number) => number | undefined {
  // By place, not by id, when nothing moved: a file made by hand can hold one id twice.
  if (sameIds(from, to)) return (i) => (i < from.length ? i : undefined);
  const places = new Map(to.map((id, i) => [id, i]));
  return (i) => places.get(from[i]!);
}

/**
 * `m`, whose positions mean `from`, by the positions of `to`: 1/value when the two items stand the other way round there.
 * A pair with an item `to` does not have is left out, and so is a position past the end of `from`, which names no item.
 */
function turned(m: ComparisonMap | undefined, from: readonly string[], to: readonly string[]): ComparisonMap {
  const placeOf = placesIn(to, from);
  const out: ComparisonMap = {};
  for (const [key, value] of Object.entries(m ?? {})) {
    const [i, j] = key.split(',').map(Number) as [number, number];
    const a = i < j ? placeOf(i) : undefined;
    const b = placeOf(j);
    if (a === undefined || b === undefined || a === b) continue;
    if (a < b) out[`${a},${b}`] = value;
    else out[`${b},${a}`] = 1 / value;
  }
  return out;
}

function inOrder(r: ResponseDoc, from: ItemOrder, to: ItemOrder): ResponseDoc {
  const { itemOrder: _own, orderBefore: _given, ...rest } = r;
  return {
    ...rest,
    criteriaMatrix: turned(r.criteriaMatrix, from.criteria, to.criteria),
    alternativeMatrices: Object.fromEntries(
      Object.entries(r.alternativeMatrices ?? {})
        .filter(([factor]) => to.criteria.includes(factor))
        .map(([factor, m]) => [factor, turned(m, from.alternatives, to.alternatives)]),
    ),
  };
}

/** Reading: `r` by the positions of `l`, with no order beside it. What concerns an item `l` does not have is left out. */
export const inListOrder = (r: ResponseDoc, l: Lists): ResponseDoc => inOrder(r, orderUsed(r, l), orderOf(l));

export const allInListOrder = (responses: Responses, l: Lists): Responses =>
  Object.fromEntries(Object.entries(responses).map(([userId, r]) => [userId, inListOrder(r, l)]));

/** `first`, then the ids of `more` it does not have. */
const then = (first: readonly string[], more: readonly string[]) => [
  ...first,
  ...[...new Set(more)].filter((id) => !first.includes(id)),
];

/**
 * Writing: `comparisons` of one layer were set beside the list `seen`; `stored` is the list the stored response `r` was
 * read beside. The whole response goes into the order of `seen`. Nothing that names an item is lost: the other items it
 * knows go behind, with their pairs, and so does a factor that has answers and is in no order.
 */
export function withAnswers(r: ResponseDoc, stored: Lists, seen: ItemOrder, layer: string, comparisons: ComparisonMap): ResponseDoc {
  const from = orderUsed(r, stored);
  const answered = Object.entries(r.alternativeMatrices ?? {}).flatMap(([factor, m]) => (some(m) ? [factor] : []));
  const itemOrder: ItemOrder = {
    criteria: then(seen.criteria, [...from.criteria, ...answered, ...(layer === 'criteria' ? [] : [layer])]),
    alternatives: then(seen.alternatives, from.alternatives),
  };
  const next: ResponseDoc = { ...inOrder(r, from, itemOrder), itemOrder };
  if (layer === 'criteria') return { ...next, criteriaMatrix: { ...next.criteriaMatrix, ...comparisons } };
  const alternativeMatrices = { ...next.alternativeMatrices, [layer]: { ...next.alternativeMatrices[layer], ...comparisons } };
  return { ...next, alternativeMatrices };
}

export const holdsAnAnswer = (r: ResponseDoc): boolean =>
  some(r.criteriaMatrix) || Object.values(r.alternativeMatrices ?? {}).some(some);

/**
 * A change of the list gives each response that holds an answer and has no order the list as it was `before` it, whoever
 * it belongs to. `given` names them; no one's comparisons or save time change.
 */
export function withOrderBefore(responses: Responses, before: Lists): { responses: Responses; given: string[] } {
  const given = Object.keys(responses).filter((u) => !storedOrder(responses[u]!) && holdsAnAnswer(responses[u]!));
  const orderBefore = orderOf(before);
  return { responses: { ...responses, ...Object.fromEntries(given.map((u) => [u, { ...responses[u]!, orderBefore }])) }, given };
}
