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

it.each(['browser', 'account'] as const)(`${HISTORIES} histories of ${STEPS} steps (%s)`, { timeout: 60_000 }, async (store) => {
  let [runs, shown, kept] = [0, 0, 0];
  for (let h = 1; h <= HISTORIES; h++) {
    const n = random(h);
    const tier = (1 + n(4)) as CompletionTier;
    const id = `h${h}`;
    const start = { criteria: ['Cost', 'Risk', 'Time'].slice(0, 2 + n(2)).map(item), alternatives: ['Red', 'Blue', 'Green', 'Grey'].slice(0, 2 + n(3)).map(item) };
    const local = new LocalStorageAdapter();
    const cloud = Object.fromEntries(PEOPLE.map((p) => [p, new FirestoreAdapter(p)])) as Record<Person, FirestoreAdapter>;
    const as = (p: Person): StorageAdapter => {
      if (store === 'browser') return local;
      authState.currentUser = makeUser(p);
      fake.authUid = p;
      return cloud[p];
    };
    if (store === 'browser') {
      await local.createModel(id, { ...createModelDoc('Plan', '', 'ana'), title: 'Plan', completionTier: tier }, { ...start, structureVersion: 1 });
      for (const p of PEOPLE) await local.createResponse(id, createResponseDoc(p));
      await local.addCollaborator(id, { userId: 'ana', role: 'owner', isVoting: true }).catch(() => {});
      await local.addCollaborator(id, { userId: 'ben', role: 'editor', isVoting: true });
    } else {
      seedAccountDecision(id, 'Plan', 'ana', { ben: 'editor' });
      const path = `spertahp_projects/${id}`;
      seedDoc(path, { ...readDoc(path)!, ...start, status: 'open', completionTier: tier });
    }
    const said: Record<Person, Said> = { ana: new Map(), ben: new Map() };
    const lists: StructureDoc[] = [(await as('ana').getStructure(id))!];
    let results: { bundle: SynthesisBundle; byItem: Record<string, number> } | null = null;
    const steps: string[] = [];
    for (let step = 0; step < STEPS; step++) {
      const who = PEOPLE[n(2)]!;
      const now = lists.at(-1)!;
      if (n(10) < 7) {
        const seen = lists[Math.max(0, lists.length - 1 - (n(4) ? 0 : n(3)))]!;
        const layer = n(3) ? seen.criteria[n(seen.criteria.length)]?.id ?? 'criteria' : 'criteria';
        const l = layer === 'criteria' ? seen.criteria : seen.alternatives;
        // One whole layer as the page would send it: what this person had answered of it there, and one more pair.
        const known: ComparisonMap = {};
        for (const { layer: of, a, b, value } of said[who].values()) {
          const [i, j] = [l.findIndex((x) => x.id === a), l.findIndex((x) => x.id === b)];
          if (of === layer && i >= 0 && j >= 0) known[i < j ? `${i},${j}` : `${j},${i}`] = i < j ? value : 1 / value;
        }
        if (l.length < 2) continue;
        for (let more = 1 + n(6); more > 0; more--) {
          const i = n(l.length - 1);
          const j = i + 1 + n(l.length - 1 - i);
          const value = [1, 2, 3, 5, 9, 1 / 2, 1 / 3, 1 / 7][n(8)]!;
          known[`${i},${j}`] = value;
          const [a, b] = [l[i]!.id, l[j]!.id];
          const key = `${layer}/${[a, b].sort().join('|')}`;
          said[who].set(key, a < b ? { layer, a, b, value } : { layer, a: b, b: a, value: 1 / value });
          steps.push(`${who} ${clean(layer)} ${clean(a)}:${clean(b)}=${value.toFixed(2)}${seen === now ? '' : ' (from an earlier list)'}`);
        }
        await as(who).saveComparisons(id, who, layer, known, orderOf(seen));
      } else {
        const which = n(3) ? 'alternatives' : 'criteria';
        const l = [...now[which]];
        const op = n(4);
        if (op === 0) l.push(item(`N${step}`));
        else if (op === 1 && l.length > 1) l.splice(n(l.length), 1);
        else if (op === 2 && l.length > 1) l.splice(n(l.length), 0, ...l.splice(n(l.length), 1));
        else if (l[0]) l[0] = { ...l[0], label: `renamed ${step}` };
        steps.push(`${who} ${which}: ${l.map((x) => clean(x.id)).join()}`);
        const next = { ...now, [which]: l, structureVersion: now.structureVersion + 1 };
        await as(who).updateStructure(id, next);
        lists.push(next);
      }

      const at = `history ${h}, tier ${tier}: ${steps.join('; ')}`;
      const list = (await as(who).getStructure(id))!;
      for (const p of PEOPLE) {
        const r = (await as(who).getResponse(id, p))!;
        const read = inListOrder(r, list);
        const want = equalled(wanted(said[p], list));
        expect(equalled(byName(read, list)), `${p}, ${at}`).toEqual(want);
        expect(namesNoItem(r, list), at).toBe(false);
        kept += Object.keys(want).length;
      }
      if (results) {
        const s = resultsShown(results.bundle, list, null).synthesis;
        if (s) {
          shown++;
          expect(close(scoresByName(s, list), results.byItem), at).toBe(true);
        } else expect(Object.keys(scoresByName(results.bundle, list)).sort(), at).not.toEqual(Object.keys(results.byItem).sort());
      }
      if (n(4) === 0) {
        const model = { ...createModelDoc('Plan', '', 'ana'), completionTier: tier };
        const run = (storage: StorageAdapter) => computeSynthesis({ modelId: id, structure: list, model, storage }).then((r) => r.bundle, (e: Error) => e.message);
        const [ours, theirs] = [await run(as(who)), await run(fresh(said, list))];
        if (typeof ours === 'string' || typeof theirs === 'string') expect(ours, at).toEqual(theirs);
        else {
          runs++;
          expect(close(scoresByName(ours, list), scoresByName(theirs, list)), at).toBe(true);
          results = { bundle: ours, byItem: scoresByName(ours, list) };
        }
      }
    }
    const file = await exportModel(as('ana'), id, 'ref');
    for (const r of Object.values(file.responses)) {
      expect(r).not.toHaveProperty('itemOrder');
      expect(r).not.toHaveProperty('orderBefore');
    }
    for (const p of PEOPLE) expect(equalled(byName(file.responses[p]!, file.structure)), `the file of history ${h}`).toEqual(equalled(wanted(said[p], file.structure)));
  }
  // The control: enough was compared, run and shown for the above to mean something.
  expect([runs > 300, shown > 500, kept > 50_000]).toEqual([true, true, true]);
});
