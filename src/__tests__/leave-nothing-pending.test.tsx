// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * Leaving or deleting a decision (v0.21.7, A-01 C; changed in v0.23.3, R1). Leave and Delete are offered on the Manage
 * tab and on the Decisions tiles, where no matrix is mounted. Until v0.23.3 a comparison set just before was cancelled
 * on the way there, so nothing could be pending. Now it is saved on the way, and its save, or the status change that
 * follows it, may still be on its way when the decision goes. Neither Leave nor Delete waits for it. Once either
 * succeeds, the decision's registered edits are forgotten: a later sign-out neither asks about it nor holds it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('./fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('./fakes/fakeAuth')).authModule);
vi.mock('../lib/firebase', async () => (await import('./fakes/fakeAuth')).firebaseLibModule);
vi.mock('../lib/callables', async () => (await import('./fakes/fakeCallables')).callablesModule);

import { fake, go, held, openPlan, rate, signOutAsks, stored, storedMeta, titleField, typeInto, wait, type Comparable } from './account/comparable';
import { flush, freshPage, openTile } from './account/harness';
import { answerWrites, readDoc, seedDoc } from './fakes/fakeFirestore';
import { FirestoreAdapter } from '../storage/FirestoreAdapter';
import { hasUnconfirmedWrites, holdPlan, resetPendingWrites } from '../account/pendingWrites';

const onRefusal = () => {}; // a status change refused because its decision is gone: the app says nothing
vi.setConfig({ testTimeout: 30_000 }); // real pauses and sign-out waits, on a busy machine too
beforeEach(() => {
  freshPage();
  fake.listen = true;
  vi.stubGlobal('confirm', () => true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  process.on('unhandledRejection', onRefusal);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); process.off('unhandledRejection', onRefusal); });

const full = { criteria: { '0,1': 3 }, factors: { Cost: { '0,1': 3 }, Risk: { '0,1': 3 } } };
const plan = (as: Comparable['as']): Comparable => ({ id: 'm1', title: 'Plan', as, comparisons: full, meta: { synthesisStatus: 'current' } });
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
const confirmLeave = async () => {
  const dialog = document.querySelector('[role=alertdialog], [role=dialog][aria-modal]') as HTMLElement;
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: /^Leave/ })); });
};

const GONE = {
  'Delete, from Manage': { as: 'owner', from: 'Manage', act: () => press('Delete Decision') },
  'Delete, from its tile': { as: 'owner', from: 'Decisions', act: () => press('Delete decision: Plan') },
  'Leave, from Manage': { as: 'editor', from: 'Manage', act: async () => { await press('Leave decision'); await confirmLeave(); } },
  'Leave, from its tile': { as: 'editor', from: 'Decisions', act: async () => { await press('Leave decision: Plan'); await confirmLeave(); } },
} as const;

const isGone = () => {
  const d = readDoc('spertahp_projects/m1');
  return d === undefined || !('ana' in (d['members'] as object));
};

describe('straight after a comparison', () => {
  it.each(Object.keys(GONE) as (keyof typeof GONE)[])('%s: nothing waits for the save, and a sign-out then asks nothing and holds nothing', async (name) => {
    const { as, from, act: leave } = GONE[name];
    await openPlan('account', plan(as));
    await go('Compare');
    await rate();
    fake.writes = 'late'; // the save is on its way, unanswered
    await go(from);
    await flush();
    expect(stored('account', 'm1').criteria, 'saved on the way').toEqual({ '0,1': 5 });
    await leave();
    await flush();
    expect(isGone(), 'gone before the save was answered').toBe(true);
    await act(async () => answerWrites());
    await flush();
    await wait(50);
    expect(hasUnconfirmedWrites()).toBe(false);
    expect(await signOutAsks()).toBeNull();
    expect(held()).toEqual({});
  });

  it('with no connection, a Leave changes nothing, and the comparison is still the person’s to keep', async () => {
    await openPlan('account', plan('editor'));
    await go('Compare');
    await rate();
    fake.writes = 'hang'; // offline, a save waits
    await go('Manage');
    await press('Leave decision');
    fake.writes = 'fail'; // and a Leave is refused
    await confirmLeave();
    await flush();
    expect(screen.getByRole('alert').textContent).toContain('the server could not be reached');
    expect(isGone()).toBe(false);
    expect(holdPlan().holds.map((h) => h.bundle.responses['ana']!.criteriaMatrix)).toEqual([{ '0,1': 5 }]);
  });
});

describe('a new session', () => {
  it('does not inherit the decisions the last one lost', async () => {
    await openPlan('account', plan('owner'));
    const cloud = new FirestoreAdapter('ana');
    await cloud.deleteModel('m1');
    fake.writes = 'hang';
    void cloud.updateModel('m1', { title: 'x' });
    expect(hasUnconfirmedWrites(), 'control: in the same session it is gone').toBe(false);
    resetPendingWrites();
    void cloud.updateModel('m1', { title: 'x' });
    expect(hasUnconfirmedWrites()).toBe(true);
  });
});

describe('a comparison is saved when Compare is left, once', () => {
  it('on the way to Manage', async () => {
    await openPlan('account', plan('owner'));
    await go('Compare');
    await rate();
    fake.log = [];
    await go('Manage');
    expect(screen.queryByRole('button', { name: /^Set comparison/ }), 'Compare is not mounted on Manage').toBeNull();
    await wait(1800);
    expect(stored('account', 'm1').criteria).toEqual({ '0,1': 5 });
    expect(storedMeta('account', 'm1').synthesisStatus).toBe('out_of_date');
    expect(fake.log.filter((l) => l.includes('m1'))).toHaveLength(2); // the comparison, then the status
  });
});

describe('only the decision that went is forgotten, and only while it is gone', () => {
  it('another decision’s unsent edit is still asked about', async () => {
    await openPlan('account', plan('owner'), { id: 'm2', title: 'Other' });
    await go('Decisions');
    await flush();
    await openTile('Other');
    fake.writes = 'fail';
    await typeInto(titleField(), 'Other 2');
    await flush();
    fake.writes = 'ok';
    await go('Decisions');
    await flush();
    await press('Delete decision: Plan');
    await flush();
    expect((await signOutAsks())?.textContent).toContain("Some changes haven't reached your account yet.");
  });

  it('a decision left, then shared again and opened, has its edits kept track of again', async () => {
    const shared = plan('editor');
    await openPlan('account', shared);
    const again = readDoc('spertahp_projects/m1')!;
    await go('Manage');
    await press('Leave decision');
    await confirmLeave();
    await flush();
    const cloud = new FirestoreAdapter('ana');
    fake.writes = 'fail';
    await cloud.updateModel('m1', { title: 'x' }).catch(() => {});
    expect(hasUnconfirmedWrites(), 'gone: not an unsent change').toBe(false);
    fake.writes = 'ok';
    seedDoc('spertahp_projects/m1', again);
    await act(async () => { window.dispatchEvent(new CustomEvent('spert:models-changed')); });
    await flush();
    await openTile('Plan');
    fake.writes = 'fail';
    await typeInto(titleField(), 'Plan 2');
    await flush();
    expect(holdPlan().holds.map((h) => h.bundle.meta.title)).toEqual(['Plan 2']);
  });
});
