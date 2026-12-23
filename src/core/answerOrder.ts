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

/** Whether anyone's answers use this item of the list; `responses` by its positions. A factor's use includes its layer. */
export function usesItem(responses: Responses, l: Lists, id: string): boolean {
  const names = (m: ComparisonMap | undefined, place: number) => Object.keys(m ?? {}).some((key) => key.split(',').includes(String(place)));
  const factor = l.criteria.findIndex((x) => x.id === id);
  const alternative = l.alternatives.findIndex((x) => x.id === id);
  return Object.values(responses).some((r) =>
    factor >= 0
      ? names(r.criteriaMatrix, factor) || some(r.alternativeMatrices[id])
      : Object.values(r.alternativeMatrices).some((m) => names(m, alternative)),
  );
}

/** The pairs of `m` with a position that names no item: past the end of `from`, which the answers are read with. */
const unnamed = (m: ComparisonMap | undefined, from: readonly string[]): [number, number, number][] =>
  Object.entries(m ?? {}).flatMap(([key, value]) => {
    const [i, j] = key.split(',').map(Number) as [number, number];
    return i < j && j >= from.length ? [[i, j, value]] : [];
  });

/**
 * Whether `r` holds an answer that names no item: a position past the end of the order it is read with, or answers under
 * a factor that order does not have (v0.23.4). An item was then removed after it was compared, or someone compared in an
 * earlier version after the list was changed in this one. A change made and compared in this version never leaves one.
 */
export function namesNoItem(r: ResponseDoc, l: Lists): boolean {
  const from = orderUsed(r, l);
  return (
    unnamed(r.criteriaMatrix, from.criteria).length > 0 ||
    Object.entries(r.alternativeMatrices ?? {}).some(
      ([factor, m]) => unnamed(m, from.alternatives).length > 0 || (some(m) && !from.criteria.includes(factor)),
    )
  );
}

/**
 * Those pairs, past the end of `to`: they name no item there either, however the two lists differ in length. A known
 * item of such a pair keeps its place; one that has left the list has none, and stands past the end too.
 */
function pastTheEnd(m: ComparisonMap | undefined, from: readonly string[], to: readonly string[]): ComparisonMap {
  const out: ComparisonMap = {};
  for (const [i, j, value] of unnamed(m, from)) {
    const known = from[i] === undefined ? -1 : to.indexOf(from[i]);
    const a = known >= 0 ? known : to.length + Math.max(0, i - from.length);
    const b = Math.max(a + 1, to.length + j - from.length);
    out[`${a},${b}`] = value;
  }
  return out;
}

/**
 * A file: `r` by the positions of `l`, with no order beside it, as a reader of any version takes them. An answer that
 * names no item still names none there, so a copy of an affected decision says what the original says (`namesNoItem`).
 */
export function inFileOrder(r: ResponseDoc, l: Lists): ResponseDoc {
  const shown = inListOrder(r, l);
  if (!namesNoItem(r, l)) return shown;
  const from = orderUsed(r, l);
  const to = orderOf(l);
  const criteriaMatrix = { ...shown.criteriaMatrix, ...pastTheEnd(r.criteriaMatrix, from.criteria, to.criteria) };
  const alternativeMatrices = { ...shown.alternativeMatrices };
  for (const [factor, m] of Object.entries(r.alternativeMatrices ?? {})) {
    const inOwnOrder = from.criteria.includes(factor);
    // A factor in no order names no item by its own id, unless the list has it: then its answers stand past the end too.
    const kept = !inOwnOrder && !to.criteria.includes(factor) ? m : pastTheEnd(m, inOwnOrder ? from.alternatives : [], to.alternatives);
    if (some(kept)) alternativeMatrices[factor] = { ...alternativeMatrices[factor], ...kept };
  }
  return { ...shown, criteriaMatrix, alternativeMatrices };
}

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
