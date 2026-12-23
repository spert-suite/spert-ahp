// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.4: random histories of one decision, in either storage, with the real adapters. Two people compare, from the list
 * as it is or from an earlier one, while items are added, removed, moved and renamed. What each person said is kept here
 * by the items' names, and after every step what would be read is held against that. A run is held against the same run
 * of a new decision with the same answers, and the results on the page against the items they were worked out for.
 * The seeds are fixed: a failure names its history and its steps.
 */
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);

import { fake, readDoc, resetFake, seedDoc } from '../fakes/fakeFirestore';
import { authState, makeUser, resetAuth } from '../fakes/fakeAuth';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { exportModel } from '../../storage/exportModel';
import { inListOrder, namesNoItem, orderOf } from '../../core/answerOrder';
import { resultsShown } from '../../core/resultsOrder';
import { computeSynthesis } from '../../hooks/synthesisPipeline';
import { createModelDoc, createResponseDoc } from '../../core/models/AHPModel';
import { resetPendingWrites } from '../../account/pendingWrites';
import type { ComparisonMap, CompletionTier, ResponseDoc, StorageAdapter, StructureDoc, StructuredItem, SynthesisBundle } from '../../types/ahp';
import { seedAccountDecision } from './harness';
import { byName } from './comparable';
import '../../contexts/AuthContext'; // installs the write guard's uid source

const HISTORIES = 400;
const STEPS = 25;
const PEOPLE = ['ana', 'ben'] as const;
type Person = (typeof PEOPLE)[number];

beforeEach(() => { localStorage.clear(); resetFake(); resetAuth(); resetPendingWrites(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });

const random = (seed: number) => {
  let s = seed * 7919 + 1;
  return (n: number) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 8) % n; };
};
const item = (label: string): StructuredItem => ({ id: `id-${label}`, label, description: '' });
const clean = (id: string) => id.replace('id-', '');

/** What was said, by name: 'Cost: A>B' is what A is over B, as `byName` gives it. */
type Said = Map<string, { layer: string; a: string; b: string; value: number }>;
function wanted(said: Said, s: StructureDoc): Record<string, number> {
  const has = (l: StructuredItem[], id: string) => l.some((x) => x.id === id);
  const out: Record<string, number> = {};
  for (const { layer, a, b, value } of said.values()) {
    const l = layer === 'criteria' ? s.criteria : s.alternatives;
    if (!has(l, a) || !has(l, b) || (layer !== 'criteria' && !has(s.criteria, layer))) continue;
    const name = layer === 'criteria' ? 'Factors' : clean(layer);
    out[value >= 1 ? `${name}: ${clean(a)}>${clean(b)}` : `${name}: ${clean(b)}>${clean(a)}`] = Math.round((value >= 1 ? value : 1 / value) * 1e6) / 1e6;
  }
  return out;
}
const equalled = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).map(([k, v]) => (v === 1 ? [k.replace(/: (.*)>(.*)/, (_x, a: string, b: string) => `: ${[a, b].sort().join('=')}`), 1] : [k, v])));

/** The same decision, new: its answers laid out by hand at the places of the list, and no order beside them. */
function fresh(said: Record<Person, Said>, s: StructureDoc): StorageAdapter {
  const laid = (person: Person): ResponseDoc => {
    const r = createResponseDoc(person);
    for (const { layer, a, b, value } of said[person].values()) {
      const l = (layer === 'criteria' ? s.criteria : s.alternatives).map((x) => x.id);
      const [i, j] = [l.indexOf(a), l.indexOf(b)];
      if (i < 0 || j < 0 || (layer !== 'criteria' && !s.criteria.some((c) => c.id === layer))) continue;
      const m: ComparisonMap = layer === 'criteria' ? r.criteriaMatrix : (r.alternativeMatrices[layer] ??= {});
      m[i < j ? `${i},${j}` : `${j},${i}`] = i < j ? value : 1 / value;
    }
    return r;
  };
  return {
    getCollaborators: async () => PEOPLE.map((userId, i) => ({ userId, role: i ? 'editor' : 'owner', isVoting: true })),
    getResponse: async (_id: string, uid: string) => laid(uid as Person),
  } as unknown as StorageAdapter;
}
const scoresByName = (b: SynthesisBundle, s: StructureDoc) => ({
  ...Object.fromEntries(s.criteria.map((c, i) => [`weight ${c.id}`, b.summary.aggregatedWeights[i]!])),
  ...Object.fromEntries(s.alternatives.map((a, i) => [`score ${a.id}`, b.summary.globalScores[i]!])),
});
const close = (a: Record<string, number>, b: Record<string, number>) => Object.keys(a).sort().join() === Object.keys(b).sort().join() && Object.keys(a).every((k) => Math.abs(a[k]! - b[k]!) < 1e-9);

/** One decision and what its two people said, with the ways to change it and to judge it. */
interface History {
  id: string;
  tier: CompletionTier;
  n: (below: number) => number;
  as: (p: Person) => StorageAdapter;
  said: Record<Person, Said>;
  /** Every list it has had. */
  lists: StructureDoc[];
  steps: string[];
  results: { bundle: SynthesisBundle; byItem: Record<string, number> } | null;
  count: { runs: number; shown: number; kept: number };
}
const at = (h: History) => `${h.id}, tier ${h.tier}: ${h.steps.join('; ')}`;

async function begin(store: 'browser' | 'account', nth: number, count: History['count']): Promise<History> {
  const n = random(nth);
  const tier = (1 + n(4)) as CompletionTier;
  const id = `h${nth}`;
  const start = { criteria: ['Cost', 'Risk', 'Time'].slice(0, 2 + n(2)).map(item), alternatives: ['Red', 'Blue', 'Green', 'Grey'].slice(0, 2 + n(3)).map(item) };
  let as: History['as'];
  if (store === 'browser') {
    const local = new LocalStorageAdapter();
    as = () => local;
    await local.createModel(id, { ...createModelDoc('Plan', '', 'ana'), title: 'Plan', completionTier: tier }, { ...start, structureVersion: 1 });
    for (const p of PEOPLE) await local.createResponse(id, createResponseDoc(p));
    for (const p of PEOPLE) await local.addCollaborator(id, { userId: p, role: p === 'ana' ? 'owner' : 'editor', isVoting: true });
  } else {
    const cloud = { ana: new FirestoreAdapter('ana'), ben: new FirestoreAdapter('ben') };
    as = (p) => {
      authState.currentUser = makeUser(p);
      fake.authUid = p;
      return cloud[p];
    };
    seedAccountDecision(id, 'Plan', 'ana', { ben: 'editor' });
    const path = `spertahp_projects/${id}`;
    seedDoc(path, { ...readDoc(path)!, ...start, status: 'open', completionTier: tier });
  }
  return { id, tier, n, as, said: { ana: new Map(), ben: new Map() }, lists: [(await as('ana').getStructure(id))!], steps: [], results: null, count };
}

/** What this person had answered of a layer, by the places of `l`: the page sends the whole layer. */
function answered(said: Said, layer: string, l: StructuredItem[]): ComparisonMap {
  const out: ComparisonMap = {};
  for (const { layer: of, a, b, value } of said.values()) {
    const [i, j] = [l.findIndex((x) => x.id === a), l.findIndex((x) => x.id === b)];
    if (of === layer && i >= 0 && j >= 0) out[i < j ? `${i},${j}` : `${j},${i}`] = i < j ? value : 1 / value;
  }
  return out;
}

/** Someone compares a few pairs of one layer, in the list as it is or, one time in four, as it was up to two changes ago. */
async function compare(h: History, who: Person): Promise<void> {
  const { n, said, lists } = h;
  const seen = lists[Math.max(0, lists.length - 1 - (n(4) ? 0 : n(3)))]!;
  const layer = n(3) ? (seen.criteria[n(seen.criteria.length)]?.id ?? 'criteria') : 'criteria';
  const l = layer === 'criteria' ? seen.criteria : seen.alternatives;
  if (l.length < 2) return;
  const comparisons = answered(said[who], layer, l);
  for (let more = 1 + n(6); more > 0; more--) {
    const i = n(l.length - 1);
    const j = i + 1 + n(l.length - 1 - i);
    const value = [1, 2, 3, 5, 9, 1 / 2, 1 / 3, 1 / 7][n(8)]!;
    comparisons[`${i},${j}`] = value;
    const [a, b] = [l[i]!.id, l[j]!.id];
    said[who].set(`${layer}/${[a, b].sort().join('|')}`, { layer, a, b, value });
    h.steps.push(`${who} ${clean(layer)} ${clean(a)}:${clean(b)}=${value.toFixed(2)}${seen === lists.at(-1) ? '' : ' (from an earlier list)'}`);
  }
  await h.as(who).saveComparisons(h.id, who, layer, comparisons, orderOf(seen));
}

/** Someone adds, removes, moves or renames an item. */
async function changeTheList(h: History, who: Person): Promise<void> {
  const { n } = h;
  const now = h.lists.at(-1)!;
  const which = n(3) ? 'alternatives' : 'criteria';
  const l = [...now[which]];
  const change = [
    () => l.push(item(`N${h.steps.length}`)),
    () => l.length > 1 && l.splice(n(l.length), 1),
    () => l.length > 1 && l.splice(n(l.length), 0, ...l.splice(n(l.length), 1)),
    () => { l[0] = { ...l[0]!, label: `renamed ${h.steps.length}` }; },
  ][n(4)]!;
  change();
  h.steps.push(`${who} ${which}: ${l.map((x) => clean(x.id)).join()}`);
  const next = { ...now, [which]: l, structureVersion: now.structureVersion + 1 };
  await h.as(who).updateStructure(h.id, next);
  h.lists.push(next);
}

/** Everyone's answers are what they said; the last results are beside their own items, or withheld when one came or went. */
async function judge(h: History, who: Person): Promise<StructureDoc> {
  const list = (await h.as(who).getStructure(h.id))!;
  for (const p of PEOPLE) {
    const r = (await h.as(who).getResponse(h.id, p))!;
    const want = equalled(wanted(h.said[p], list));
    expect(equalled(byName(inListOrder(r, list), list)), `${p}, ${at(h)}`).toEqual(want);
    expect(namesNoItem(r, list), at(h)).toBe(false);
    h.count.kept += Object.keys(want).length;
  }
  if (!h.results) return list;
  const { synthesis } = resultsShown(h.results.bundle, list, null);
  if (synthesis) {
    h.count.shown++;
    expect(close(scoresByName(synthesis, list), h.results.byItem), at(h)).toBe(true);
  } else expect(Object.keys(scoresByName(h.results.bundle, list)).sort(), at(h)).not.toEqual(Object.keys(h.results.byItem).sort());
  return list;
}

/** A run: the numbers, or the refusal, of the same run of a new decision. */
async function runIt(h: History, who: Person, list: StructureDoc): Promise<void> {
  const model = { ...createModelDoc('Plan', '', 'ana'), completionTier: h.tier };
  const run = (storage: StorageAdapter) =>
    computeSynthesis({ modelId: h.id, structure: list, model, storage }).then((r) => r.bundle, (e: Error) => e.message);
  const [ours, theirs] = [await run(h.as(who)), await run(fresh(h.said, list))];
  if (typeof ours === 'string' || typeof theirs === 'string') {
    expect(ours, at(h)).toEqual(theirs);
    return;
  }
  h.count.runs++;
  expect(close(scoresByName(ours, list), scoresByName(theirs, list)), at(h)).toBe(true);
  h.results = { bundle: ours, byItem: scoresByName(ours, list) };
}

/** A file of it: the same answers in the order of its own list, and no order beside them. */
async function judgeItsFile(h: History): Promise<void> {
  const file = await exportModel(h.as('ana'), h.id, 'ref');
  for (const p of PEOPLE) {
    const r = file.responses[p]!;
    expect([r.itemOrder, r.orderBefore]).toEqual([undefined, undefined]);
    expect(equalled(byName(r, file.structure)), `the file of ${at(h)}`).toEqual(equalled(wanted(h.said[p], file.structure)));
  }
}

it.each(['browser', 'account'] as const)(`${HISTORIES} histories of ${STEPS} steps (%s)`, { timeout: 60_000 }, async (store) => {
  const count = { runs: 0, shown: 0, kept: 0 };
  for (let nth = 1; nth <= HISTORIES; nth++) {
    const h = await begin(store, nth, count);
    for (let step = 0; step < STEPS; step++) {
      const who = PEOPLE[h.n(2)]!;
      await (h.n(10) < 7 ? compare(h, who) : changeTheList(h, who));
      const list = await judge(h, who);
      if (h.n(4) === 0) await runIt(h, who, list);
    }
    await judgeItsFile(h);
  }
  // The control: enough was compared, run and shown for the above to mean something.
  expect([count.runs > 300, count.shown > 500, count.kept > 50_000], JSON.stringify(count)).toEqual([true, true, true]);
});
