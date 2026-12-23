// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.3, R1: leaving saves every comparison that is waiting out its 1.5 s pause, to the decision and the factor it was
 * made in. Since v0.18.0 a matrix that went away took its waiting comparison with it, unsaved and unsaid.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { STORES, brand, completed, fake, go, held, layer, openPlan, pageText, rate, seedComparable, signOutAsks, stored, storedMeta, wait, type Comparable } from './comparable';
import { emitAuth, flush, freshPage, h1, makeUser, openTile } from './harness';
import { releaseGets } from '../fakes/fakeFirestore';
import { authState, resetAuth } from '../fakes/fakeAuth';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import ComparisonPanel from '../../components/comparison/ComparisonPanel';
import type { UseAHPReturn } from '../../types/ahp';
import { createModelDoc, createResponseDoc } from '../../core/models/AHPModel';

vi.setConfig({ testTimeout: 30_000 }); // real pauses and sign-out waits, on a busy machine too
beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

const PLAN: Comparable = { id: 'm1', title: 'Plan' };
const OTHER: Comparable = { id: 'm2', title: 'Other', factors: ['Speed', 'Price'], comparisons: { criteria: { '0,1': 2 } } };

/** Each way to leave a factor's comparisons, and how to come back to them. */
const WAYS = {
  'another factor': { leave: () => layer('Risk'), back: () => layer('Cost') },
  'another page': { leave: () => go('Results'), back: async () => { await go('Compare'); await layer('Cost'); } },
  'another decision': {
    leave: async () => { await go('Decisions'); await flush(); await openTile('Other'); },
    back: async () => { await go('Decisions'); await flush(); await openTile('Plan'); await go('Compare'); await layer('Cost'); },
  },
} as const;

describe.each(STORES)('a comparison waiting when its matrix goes away (%s)', (store) => {
  for (const [way, { leave, back }] of Object.entries(WAYS)) {
    it.each([100, 1400, 1700])(`is kept: ${way}, after %i ms (1700 is the control: saved before leaving)`, async (ms) => {
      await openPlan(store, PLAN, OTHER);
      await go('Compare');
      await layer('Cost');
      await rate();
      await wait(ms);
      await leave();
      await flush();
      expect(stored(store, 'm1')).toEqual({ criteria: {}, factors: { Cost: { '0,1': 5 } } });
      expect(stored(store, 'm2')).toEqual({ criteria: { '0,1': 2 }, factors: {} });
      await back();
      expect(completed()).toBe('1/1');
    });
  }

  it('several set in quick succession are all kept', async () => {
    await openPlan(store, { ...PLAN, alternatives: ['A', 'B', 'C'] });
    await go('Compare');
    await layer('Cost');
    for (const nth of [0, 1, 2]) { await rate(nth); await wait(200); }
    await layer('Risk');
    await flush();
    expect(stored(store, 'm1').factors['Cost']).toEqual({ '0,1': 5, '0,2': 5, '1,2': 5 });
  });

  it('is sent once: the pause that was cut short does not send it again', async () => {
    await openPlan(store, PLAN);
    await go('Compare');
    await rate();
    await go('Results');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    fake.log = [];
    await wait(1700);
    expect(fake.log).toEqual([]);
    expect(setItem.mock.calls.filter(([k]) => k.includes('/responses/'))).toEqual([]);
    setItem.mockRestore();
  });

  it('Run Synthesis straight after one, and after two, counts them', async () => {
    await openPlan(store, { ...PLAN, comparisons: { factors: { Risk: { '0,1': 3 } } } });
    await go('Compare');
    await rate();
    await layer('Cost');
    await rate();
    await go('Results');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Run Synthesis' })); });
    await flush();
    expect(pageText()).not.toContain("Synthesis can't run yet");
    expect(storedMeta(store, 'm1').synthesisStatus).toBe('current');
    expect(pageText()).toMatch(/Factor Weights1\.Cost83\.3%/);

    await go('Compare');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Set comparison to position -8' })); });
    await go('Results');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Re-run Synthesis' })); });
    await flush();
    expect(pageText()).toMatch(/Factor Weights1\.Cost90\.0%/);
    expect(storedMeta(store, 'm1').synthesisStatus).toBe('current');
    expect(pageText()).not.toContain('comparisons changed');
  });
});

/** Decision Factors stays mounted under a chosen factor, so both can be waiting at once. */
async function twoWaiting(): Promise<void> {
  await go('Compare');
  await rate();
  await wait(100);
  await layer('Cost');
  await rate();
}
const BOTH = { criteria: { '0,1': 5 }, factors: { Cost: { '0,1': 5 } } };

describe.each(STORES)('two comparisons waiting at once (%s)', (store) => {
  const ways: Record<string, () => Promise<void>> = {
    'another page': () => go('Results'),
    'the SPERT AHP title': brand,
    'another decision': async () => { await go('Decisions'); await flush(); await openTile('Other'); },
    'a closing tab': async () => { await act(async () => { window.dispatchEvent(new Event('pagehide')); }); },
  };
  it.each(Object.keys(ways))('are both kept: %s', async (way) => {
    await openPlan(store, PLAN, OTHER);
    await twoWaiting();
    fake.log = [];
    await ways[way]!();
    await flush();
    expect(stored(store, 'm1')).toEqual(BOTH);
    // This page lives on after `pagehide`; a real one is gone as soon as its first write has left, so both must be in
    // that one. (In Chrome, with the page served over HTTP/1.1, closing and reloading: with two writes, one after the
    // other, the second was lost.)
    if (store === 'account') expect(fake.log.filter((l) => l.includes('/m1')), 'one write').toHaveLength(1);
    if (way !== 'another page') return;
    await go('Compare'); // and in the page's own copy
    expect(completed()).toBe('1/1');
    await layer('Cost');
    expect(completed()).toBe('1/1');
  });

  it('control: one waiting at a closing tab is saved, as it was before v0.23.3', async () => {
    await openPlan(store, PLAN);
    await go('Compare');
    await rate();
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    await flush();
    expect(stored(store, 'm1').criteria).toEqual({ '0,1': 5 });
  });
});

describe('two comparisons waiting at once, and a sign-out by choice', () => {
  it('are both in the account, and nothing is asked', async () => {
    await openPlan('account', PLAN);
    await twoWaiting();
    expect(await signOutAsks()).toBeNull();
    expect(stored('account', 'm1')).toEqual(BOTH);
    expect(held()).toEqual({});
  });
});

describe('what a sign-out has settled is not sent again by the clean-up that follows it', () => {
  it('a comparison set while the question is open goes with "Sign out anyway"', async () => {
    await openPlan('account', PLAN);
    await go('Compare');
    await rate();
    fake.writes = 'hang';
    const q = await signOutAsks();
    expect(q).not.toBeNull();
    fake.writes = 'ok';
    fake.log = [];
    await layer('Cost');
    await rate();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign out anyway' })); });
    await flush();
    await wait(1700);
    expect(fake.log.filter((l) => l.includes('spertahp_projects'))).toEqual([]);
    expect(held()).toEqual({});
  });

  it('a session that ended elsewhere holds it once, and sends nothing', async () => {
    await openPlan('account', PLAN);
    await twoWaiting();
    fake.log = [];
    await act(async () => emitAuth(null));
    await flush();
    await wait(1700);
    expect(fake.log.filter((l) => l.includes('spertahp_projects'))).toEqual([]);
    expect(Object.keys(localStorage).filter((k) => k.startsWith('ahp/acct/held/'))).toHaveLength(1);
    expect(held()['m1']!.responses['ana']).toMatchObject({ criteriaMatrix: { '0,1': 5 }, alternativeMatrices: { 'id-Cost': { '0,1': 5 } } });
  });
});

describe('a comparison belongs to the decision on screen when it was set', () => {
  it('a tile, then Compare, before the decision has loaded: nothing of the one before is there to be set', async () => {
    await openPlan('account', { ...PLAN, comparisons: { criteria: { '0,1': 9 } } }, OTHER);
    await go('Compare');
    expect(completed()).toBe('1/1');
    await go('Decisions');
    await flush();
    fake.holdGets = 'spertahp_projects/m2';
    await openTile('Other');
    await go('Compare');
    expect(h1()).toBe('No decision open');
    expect(screen.queryAllByRole('button', { name: /^Set comparison/ })).toEqual([]);
    await act(async () => releaseGets());
    await flush();
    expect(h1()).toBe('Other');
    await wait(1700);
    expect(stored('account', 'm2')).toEqual({ criteria: { '0,1': 2 }, factors: {} });
    expect(stored('account', 'm1')).toEqual({ criteria: { '0,1': 9 }, factors: {} });
  });

  it('a decision replaced under a mounted matrix: its comparison is saved to it, and not shown in the next', async () => {
    const saved: string[] = [];
    const state = (id: string, title: string, criteriaMatrix = {}): UseAHPReturn => ({
      modelId: id, model: createModelDoc(title, '', 'ana'), collaborators: [], synthesis: null, loading: false, error: null, membership: null,
      structure: { criteria: ['X', 'Y'].map((l) => ({ id: l, label: l, description: '' })), alternatives: ['A', 'B'].map((l) => ({ id: l, label: l, description: '' })), structureVersion: 1 },
      responses: { ana: { ...createResponseDoc('ana'), criteriaMatrix } },
      saveComparisons: async (l: string, c: object) => { saved.push(`${title} ${l} ${JSON.stringify(c)}`); },
    }) as unknown as UseAHPReturn;
    const view = render(<main><ComparisonPanel ahpState={state('m1', 'Plan')} userId="ana" /></main>);
    await rate();
    view.rerender(<main><ComparisonPanel ahpState={state('m2', 'Other')} userId="ana" /></main>);
    expect(saved).toEqual(['Plan criteria {"0,1":5}']);
    expect(completed()).toBe('0/1');
    await wait(1700);
    expect(saved).toHaveLength(1);
  });
});

describe('the account: comparison saves of one decision that start together go out in one write', () => {
  const cloud = () => {
    resetAuth();
    authState.currentUser = makeUser('ana');
    fake.authUid = 'ana';
    return new FirestoreAdapter('ana');
  };

  it('four started together, two of them in one factor, are all kept, beside what was stored', async () => {
    const a = cloud();
    await seedComparable('account', { ...PLAN, factors: ['Cost', 'Risk', 'Time'], alternatives: ['A', 'B', 'C'], comparisons: { criteria: { '0,2': 2 }, factors: { Cost: { '1,2': 2 } } } });
    fake.log = [];
    await Promise.all([a.saveComparisons('m1', 'ana', 'criteria', { '0,1': 5 }), a.saveComparisons('m1', 'ana', 'id-Cost', { '0,1': 3 }), a.saveComparisons('m1', 'ana', 'id-Cost', { '0,2': 4 }), a.saveComparisons('m1', 'ana', 'id-Risk', { '0,1': 7 })]);
    expect(stored('account', 'm1')).toEqual({ criteria: { '0,1': 5, '0,2': 2 }, factors: { Cost: { '0,1': 3, '0,2': 4, '1,2': 2 }, Risk: { '0,1': 7 } } });
    expect(fake.log).toEqual(['update spertahp_projects/m1']);
  });

  it('a refusal reaches every one of them', async () => {
    const a = cloud();
    await seedComparable('account', { ...PLAN, as: 'viewer' });
    const saves = ['criteria', 'id-Cost'].map((l) => a.saveComparisons('m1', 'ana', l, { '0,1': 5 }).then(() => 'saved', (e: { code: string }) => e.code));
    expect(await Promise.all(saves)).toEqual(['permission-denied', 'permission-denied']);
  });

  it('one that starts when the write has left is sent after it, and keeps what that one carried, answered or not', async () => {
    const a = cloud();
    await seedComparable('account', PLAN);
    fake.writes = 'late';
    void a.saveComparisons('m1', 'ana', 'criteria', { '0,1': 5 });
    await wait(20);
    void a.saveComparisons('m1', 'ana', 'id-Cost', { '0,1': 3 });
    await wait(20);
    expect(stored('account', 'm1')).toEqual({ criteria: { '0,1': 5 }, factors: { Cost: { '0,1': 3 } } });
  });

  it('none is held up by an unanswered write, by a refused one, or by another decision', async () => {
    const a = cloud();
    await seedComparable('account', PLAN);
    await seedComparable('account', OTHER);
    fake.writes = 'late';
    void a.saveComparisons('m1', 'ana', 'criteria', { '0,1': 5 });
    void a.saveComparisons('m1', 'ana', 'id-Cost', { '0,1': 3 });
    fake.holdGets = 'spertahp_projects/m1';
    void a.saveComparisons('m2', 'ana', 'id-Speed', { '0,1': 7 });
    await wait(20);
    expect(stored('account', 'm2').factors).toEqual({ Speed: { '0,1': 7 } });
    releaseGets();
    await wait(20);
    expect(stored('account', 'm1')).toEqual({ criteria: { '0,1': 5 }, factors: { Cost: { '0,1': 3 } } });
    fake.writes = 'ok';
    const refused = a.saveComparisons('m1', 'nobody', 'criteria', { '0,1': 9 });
    const next = a.saveComparisons('m1', 'ana', 'id-Risk', { '0,1': 9 });
    await expect(refused).rejects.toThrow('not found');
    await next;
    expect(stored('account', 'm1').factors['Risk']).toEqual({ '0,1': 9 });
  });

  it('one whose read failed is refused with those that joined it, and the next one is not', async () => {
    const a = cloud();
    await seedComparable('account', PLAN);
    fake.offline = true; // the read itself rejects: the owner removed this person, say, who is later invited again
    const failed = ['criteria', 'id-Cost'].map((l) => a.saveComparisons('m1', 'ana', l, { '0,1': 5 }).then(() => 'saved', () => 'refused'));
    expect(await Promise.all(failed)).toEqual(['refused', 'refused']);
    fake.offline = false;
    await a.saveComparisons('m1', 'ana', 'id-Risk', { '0,1': 7 });
    expect(stored('account', 'm1')).toEqual({ criteria: {}, factors: { Risk: { '0,1': 7 } } });
  });

  it('saves whose session ends while they read are refused, never sent in the next person’s', async () => {
    const a = cloud();
    await seedComparable('account', { ...PLAN, as: 'editor' }); // ben owns it: his session could write ana's response
    fake.holdGets = 'spertahp_projects/m1';
    const first = a.saveComparisons('m1', 'ana', 'criteria', { '0,1': 5 }).catch(() => 'refused');
    const second = a.saveComparisons('m1', 'ana', 'id-Cost', { '0,1': 5 }).catch(() => 'refused');
    const { replaceFakeDb } = await import('../fakes/fakeFirestore');
    await replaceFakeDb();
    authState.currentUser = makeUser('ben');
    fake.authUid = 'ben';
    fake.log = [];
    releaseGets();
    expect(await Promise.all([first, second])).toEqual(['refused', 'refused']);
    expect(fake.log).toEqual([]);
  });

  it('a save of the same person’s next session does not join a read of the one that ended', async () => {
    const a = cloud();
    await seedComparable('account', PLAN);
    fake.holdGets = 'spertahp_projects/m1';
    const before = a.saveComparisons('m1', 'ana', 'criteria', { '0,1': 5 }).catch(() => 'refused');
    const { replaceFakeDb } = await import('../fakes/fakeFirestore');
    await replaceFakeDb();
    const after = a.saveComparisons('m1', 'ana', 'id-Cost', { '0,1': 5 });
    releaseGets();
    expect(await before).toBe('refused');
    await after;
    expect(stored('account', 'm1')).toEqual({ criteria: {}, factors: { Cost: { '0,1': 5 } } });
  });
});

