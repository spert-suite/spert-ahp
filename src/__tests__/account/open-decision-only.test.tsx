// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.3, R3: nothing of one decision is shown in, or saved to, another. Until then a decision with no results, opened
 * after one that had some, showed the first one's scores against its own factors and alternatives; and while a decision
 * was slow to open or to be created, the one before it stayed on the page and took what was typed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { STORES, brand, completed, fake, go, openPlan, pageText, rate, storedMeta, titleField, typeInto, type Comparable } from './comparable';
import { flush, freshPage, h1, openTile } from './harness';
import { answerWrites, readDoc, releaseGets } from '../fakes/fakeFirestore';

vi.setConfig({ testTimeout: 30_000 }); // real pauses and sign-out waits, on a busy machine too
beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

const COMPARED = { criteria: { '0,1': 9 }, factors: { Cost: { '0,1': 9 }, Risk: { '0,1': 9 } } };
const PLAN: Comparable = { id: 'm1', title: 'Plan', comparisons: COMPARED };
const OTHER: Comparable = { id: 'm2', title: 'Other', factors: ['Speed', 'Fun'], alternatives: ['Boat', 'Bike'] };
const NONE = /^No synthesis results yet\.Run Synthesis$/;
const body = () => document.querySelector('main .sf-below')!.textContent!;
const click = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await flush(); };
const openOther = async () => { await go('Decisions'); await flush(); await openTile('Other'); };
const runPlan = async () => { await go('Results'); await click('Run Synthesis'); expect(body()).toContain('1.A90.0%'); };

describe.each(STORES)('results belong to the decision that is open (%s)', (store) => {
  it('one with results, then one with none, then a new one; and back to the first', async () => {
    await openPlan(store, PLAN, OTHER);
    await runPlan();
    await openOther();
    await go('Results');
    expect(h1()).toBe('Other');
    expect(body()).toMatch(NONE);
    await go('Compare');
    expect(completed()).toBe('0/1');
    await go('Decisions');
    await flush();
    await openTile('Plan');
    await go('Decisions');
    await flush();
    await click('New Decision');
    await go('Results');
    expect(h1()).toBe('Untitled decision');
    expect(body()).toMatch(NONE);
    await go('Decisions');
    await flush();
    await openTile('Plan');
    await go('Results');
    expect(body()).toContain('1.A90.0%');
  });

  it('the same decision opened again keeps its results', async () => {
    await openPlan(store, PLAN);
    await runPlan();
    await go('Decisions');
    await flush();
    await openTile('Plan');
    await go('Results');
    expect(body()).toContain('1.A90.0%');
  });
});

describe('an account: a refresh of the open decision, as Sharing does it, keeps everything', () => {
  it('while its answer is slow: the open decision’s own tile', async () => {
    await openPlan('account', PLAN);
    await runPlan();
    await go('Decisions');
    await flush();
    fake.holdGets = 'spertahp_projects/m1';
    await openTile('Plan');
    expect(h1()).toBe('Plan');
    await go('Results');
    expect(body()).toContain('1.A90.0%');
    await act(async () => releaseGets());
    await flush();
    expect(body()).toContain('1.A90.0%');
  });

  it('a voting box in Sharing', async () => {
    await openPlan('account', PLAN);
    await runPlan();
    await go('Manage');
    const voting = screen.getAllByRole('checkbox').find((b) => !(b as HTMLInputElement).name.startsWith('show'))!;
    await act(async () => { fireEvent.click(voting); });
    await flush();
    expect(h1()).toBe('Plan');
    await go('Results');
    expect(body()).toContain('1.A90.0%');
  });
});

describe('an account: while another decision is slow to open', () => {
  it('no page says anything of the one before, or anything false of the next; then all of it is there', async () => {
    await openPlan('account', PLAN, { ...OTHER, comparisons: { criteria: { '0,1': 3 } } });
    await runPlan();
    await go('Decisions');
    await flush();
    fake.holdGets = 'spertahp_projects/m2';
    await openTile('Other');
    expect(pageText()).toBe('No decision openCreate a new decision or load an existing one from Decisions.Go to Decisions');
    expect(screen.queryByLabelText('Title')).toBeNull();
    await go('Results');
    expect(pageText()).toBe('No decision openCreate a decision first.');
    await go('Compare');
    expect(pageText()).toBe('No decision openCreate a decision first in the Decisions tab.');
    // The title and factors are read; the comparisons are not yet: nothing is shown as "Not set" meanwhile.
    await act(async () => { releaseGets(); fake.holdGets = 'spertahp_projects/m2'; });
    await flush();
    expect(pageText()).toBe('No decision openCreate a decision first in the Decisions tab.');
    await act(async () => releaseGets());
    await flush();
    expect(h1()).toBe('Other');
    expect(completed()).toBe('1/1');
  });

  it('the person stays on the Decision page', async () => {
    await openPlan('account', PLAN, OTHER);
    await go('Decisions');
    await flush();
    fake.holdGets = 'spertahp_projects/m2';
    await openTile('Other');
    expect(screen.getByRole('button', { name: 'Decision' }).getAttribute('aria-current')).toBe('page');
    await act(async () => releaseGets());
    await flush();
    expect(titleField().value).toBe('Other');
  });

  it('an opening that was overtaken, by another tile or by the SPERT AHP title, shows nothing when its answer comes', async () => {
    await openPlan('account', PLAN, OTHER);
    await go('Decisions');
    await flush();
    fake.holdGets = 'spertahp_projects/m2';
    await openTile('Other');
    await go('Decisions');
    await flush();
    await openTile('Plan');
    await go('Compare');
    await act(async () => releaseGets());
    await flush();
    expect(h1()).toBe('Plan');
    expect(completed()).toBe('1/1');

    await go('Decisions');
    await flush();
    fake.holdGets = 'spertahp_projects/m2';
    await openTile('Other');
    await brand();
    await act(async () => releaseGets());
    await flush();
    await go('Decision');
    expect(h1()).toBe('No decision open');
  });

  it('a synthesis that ends after another decision was opened is not shown there, and is kept in its own', async () => {
    await openPlan('account', PLAN, OTHER);
    await go('Results');
    fake.writes = 'late';
    await click('Run Synthesis');
    fake.writes = 'ok';
    await openOther();
    await act(async () => answerWrites());
    await flush();
    await go('Results');
    expect(h1()).toBe('Other');
    expect(body()).toMatch(NONE);
    expect(storedMeta('account', 'm1').synthesisStatus).toBe('current');
    expect(storedMeta('account', 'm2').synthesisStatus).toBeNull();
  });
});

describe('an account: while a new decision is slow to be made', () => {
  it('there is nothing to type a title into, so the one that was open keeps its own', async () => {
    await openPlan('account', PLAN);
    await go('Decisions');
    await flush();
    fake.writes = 'late';
    await click('New Decision');
    expect(h1()).toBe('No decision open');
    expect(screen.queryByLabelText('Title')).toBeNull();
    await act(async () => answerWrites());
    await flush();
    expect(h1()).toBe('Untitled decision');
    expect(titleField().value).toBe('');
    await typeInto(titleField(), 'New idea');
    await flush();
    expect(storedMeta('account', 'm1').title).toBe('Plan');
  });

  it('when another is opened meanwhile, that one stays', async () => {
    await openPlan('account', PLAN);
    await go('Decisions');
    await flush();
    fake.writes = 'late';
    await click('New Decision');
    fake.writes = 'ok';
    await go('Decisions');
    await flush();
    await openTile('Plan');
    await act(async () => answerWrites());
    await flush();
    expect(h1()).toBe('Plan');
  });
});

describe('an account: what follows a save reaches only the decision that was saved', () => {
  it('a comparison in Plan marks Plan’s results out of date, not Other’s', async () => {
    const others = { criteria: { '0,1': 3 }, factors: { Speed: { '0,1': 3 }, Fun: { '0,1': 3 } } };
    await openPlan('account', PLAN, { ...OTHER, comparisons: others });
    await runPlan();
    await openOther();
    await go('Results');
    await click('Run Synthesis');
    await go('Decisions');
    await flush();
    await openTile('Plan');
    await go('Compare');
    await rate();
    fake.writes = 'late';
    await openOther();
    await act(async () => answerWrites());
    await flush();
    await go('Results');
    expect(h1()).toBe('Other');
    expect(body()).not.toContain('comparisons changed');
    expect(storedMeta('account', 'm1').synthesisStatus).toBe('out_of_date');
    expect(storedMeta('account', 'm2').synthesisStatus).toBe('current');
  });

  it('a Leave or a Delete of the open decision that ends after another was opened does not close that one', async () => {
    vi.stubGlobal('confirm', () => true);
    await openPlan('account', PLAN, OTHER);
    await go('Manage');
    fake.writes = 'late';
    await click('Delete Decision');
    await openOther();
    await act(async () => answerWrites());
    await flush();
    expect(readDoc('spertahp_projects/m1')).toBeUndefined();
    expect(h1()).toBe('Other');
  });
});

