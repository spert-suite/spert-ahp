// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.3, R3: nothing of one decision is shown in, or saved to, another. Until then a decision with no results, opened
 * after one that had some, showed the first one's scores against its own factors and alternatives; and while a decision
 * was slow to open or to be created, the one before it stayed on the page and took what was typed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, renderHook, screen, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { STORES, addItem, brand, completed, factorField, fake, go, mountAt, openPlan, pageText, rate, seedComparable, storedMeta, titleField, typeInto, type Comparable } from './comparable';
import { flush, freshPage, h1, openTile } from './harness';
import { answerWrites, readDoc, releaseGets, seedDoc } from '../fakes/fakeFirestore';
import { callablesModule } from '../fakes/fakeCallables';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { useAHP } from '../../hooks/useAHP';
import { TestProvidersWithAdapter } from '../test-utils';

vi.setConfig({ testTimeout: 30_000 }); // real pauses and sign-out waits, on a busy machine too
beforeEach(freshPage);
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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

describe('an account: a refresh that is answered late, when another decision has been opened', () => {
  /** Plan is ana's, shared with ben; Sharing is at the bottom of Manage. */
  async function sharing(): Promise<void> {
    await seedComparable('account', PLAN);
    await seedComparable('account', OTHER);
    const path = 'spertahp_projects/m1';
    const d = readDoc(path) as { members: object; collaborators: object[]; responses: Record<string, object> };
    seedDoc(path, {
      ...d, members: { ...d.members, ben: 'editor' }, collaborators: [...d.collaborators, { userId: 'ben', role: 'editor', isVoting: true }],
      responses: { ...d.responses, ben: { ...d.responses['ana'], userId: 'ben' } },
    });
    await mountAt('account');
    await openTile('Plan');
    await go('Manage');
  }
  const sharedWith = () => JSON.stringify((readDoc('spertahp_projects/m1') as { collaborators: object[] }).collaborators.slice(1));
  const BEN = '{"userId":"ben","role":"editor","isVoting":true}';
  const REFRESHES: Record<string, { start: () => void; after: string }> = {
    'a role': { start: () => fireEvent.change(screen.getByLabelText('Role for ben'), { target: { value: 'viewer' } }), after: '[{"userId":"ben","role":"viewer","isVoting":true}]' },
    'a Voting box': { start: () => fireEvent.click(screen.getByLabelText('Voting rights for ben')), after: '[{"userId":"ben","role":"editor","isVoting":false}]' },
    'a removal': { start: () => fireEvent.click(screen.getByRole('button', { name: 'Remove' })), after: '[]' },
    'an invitation': {
      start: () => {
        fireEvent.change(screen.getByLabelText('Email addresses to invite'), { target: { value: 'cat@example.com' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
      },
      after: `[${BEN}]`,
    },
  };
  it.each(Object.keys(REFRESHES))('%s: the one opened since stays, with what is being typed in it', async (name) => {
    vi.stubGlobal('confirm', () => true);
    let answerInvite = () => {};
    vi.spyOn(callablesModule, 'callSendInvitationEmail').mockImplementation(() =>
      new Promise((r) => { answerInvite = () => r({ added: [], invited: ['cat@example.com'], failed: [] }); }));
    await sharing();
    expect(sharedWith()).toBe(`[${BEN}]`);
    fake.holdGets = 'spertahp_projects/m1';
    await act(async () => REFRESHES[name]!.start());
    await openOther();
    await act(async () => { titleField().focus(); fireEvent.change(titleField(), { target: { value: 'Other, half ty' } }); });
    const field = titleField();
    fake.events = [];
    await act(async () => { answerInvite(); releaseGets(); });
    await flush();
    expect(sharedWith(), 'the change itself is made').toBe(REFRESHES[name]!.after);
    expect(h1()).toBe('Other');
    expect(titleField(), 'the same field').toBe(field);
    expect(field.value).toBe('Other, half ty');
    await act(async () => fireEvent.blur(field));
    await flush();
    expect([storedMeta('account', 'm1').title, storedMeta('account', 'm2').title]).toEqual(['Plan', 'Other, half ty']);
  });

  it('one that was already reading when its decision went shows nothing either', async () => {
    const local = new LocalStorageAdapter();
    const { result } = renderHook(() => useAHP('u'), { wrapper: ({ children }) => <TestProvidersWithAdapter adapter={local}>{children}</TestProvidersWithAdapter> });
    await act(async () => { await result.current.createModel('A', ''); });
    const id = result.current.modelId!;
    const stored = await local.getModel(id);
    let answer = () => {};
    local.getModel = () => new Promise((r) => { answer = () => r(stored); });
    let refresh: Promise<void> = Promise.resolve();
    act(() => { refresh = result.current.loadModel(id, true); });
    await act(async () => { await result.current.deleteModel(); });
    expect(result.current.modelId).toBeNull();
    await act(async () => { answer(); await refresh; });
    expect(result.current.modelId).toBeNull();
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
    expect(body()).not.toContain('may be out of date');
    expect(storedMeta('account', 'm1').synthesisStatus).toBe('out_of_date');
    expect(storedMeta('account', 'm2').synthesisStatus).toBe('current');
  });

  it.each(['Manage', 'its tile'])('a Delete of the open decision, from %s, that ends after another was opened does not close that one', async (from) => {
    vi.stubGlobal('confirm', () => true);
    await openPlan('account', PLAN, OTHER);
    await go(from === 'Manage' ? 'Manage' : 'Decisions');
    await flush();
    fake.writes = 'late';
    await click(from === 'Manage' ? 'Delete Decision' : 'Delete decision: Plan');
    await openOther();
    await act(async () => answerWrites());
    await flush();
    expect(readDoc('spertahp_projects/m1')).toBeUndefined();
    expect(h1()).toBe('Other');
  });

  it('a Leave of the open decision that ends after another was opened does not close that one', async () => {
    fake.listen = true;
    await openPlan('account', { ...PLAN, as: 'editor' }, OTHER);
    await go('Manage');
    fake.holdGets = 'spertahp_projects/m1';
    await click('Leave decision');
    const dialog = document.querySelector('[role=alertdialog], [role=dialog][aria-modal]') as HTMLElement;
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: /^Leave/ })); });
    await openOther();
    await act(async () => releaseGets());
    await flush();
    expect(Object.keys(readDoc('spertahp_projects/m1')!['members'] as object)).not.toContain('ana');
    expect(h1()).toBe('Other');
  });

  it('a comparison refused after another decision was opened: "Save failed" is not said there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPlan('account', { id: 'm1', title: 'Plan', as: 'viewer' }, OTHER);
    await go('Compare');
    await rate();
    fake.writes = 'late';
    await openOther();
    await act(async () => answerWrites());
    await flush();
    await go('Results');
    expect(h1()).toBe('Other');
    expect(body()).toMatch(NONE);
  });
});

describe('an opening', () => {
  it('that is overtaken by New Decision shows nothing when its answer comes', async () => {
    await openPlan('account', PLAN, OTHER);
    await go('Decisions');
    await flush();
    fake.holdGets = 'spertahp_projects/m2';
    await openTile('Other');
    await go('Decisions');
    await flush();
    await click('New Decision');
    expect(h1()).toBe('Untitled decision');
    await act(async () => releaseGets());
    await flush();
    expect(h1()).toBe('Untitled decision');
  });

  it('is listened to while it is read, so its parts cost one round trip, and once when it is open', async () => {
    const local = new LocalStorageAdapter();
    let active = 0;
    let whileRead = 0;
    local.subscribeModel = () => { active++; return () => { active--; }; };
    const getModel = local.getModel.bind(local);
    local.getModel = (id) => { whileRead = active; return getModel(id); };
    const { result } = renderHook(() => useAHP('u'), { wrapper: ({ children }) => <TestProvidersWithAdapter adapter={local}>{children}</TestProvidersWithAdapter> });
    await act(async () => { await result.current.createModel('A', ''); });
    const id = result.current.modelId!;
    act(() => result.current.closeModel());
    expect(active).toBe(0);
    await act(async () => { await result.current.loadModel(id); });
    expect(whileRead).toBe(1);
    expect(active).toBe(1);
  });

  it('is not made by a snapshot that arrives as its decision closes', async () => {
    const local = new LocalStorageAdapter();
    let late: (d: unknown) => void = () => {};
    local.subscribeModel = (_id, cb) => { late = cb; return () => {}; };
    const { result } = renderHook(() => useAHP('u'), { wrapper: ({ children }) => <TestProvidersWithAdapter adapter={local}>{children}</TestProvidersWithAdapter> });
    await act(async () => { await result.current.createModel('A', ''); });
    const snapshot = { ...(await local.getModel(result.current.modelId!))!.meta, title: 'B', criteria: [], alternatives: [], collaborators: [], responses: {}, synthesis: null };
    act(() => late(snapshot));
    expect(result.current.model!.title, 'control: while it is open, a snapshot is shown').toBe('B');
    act(() => result.current.closeModel());
    act(() => late(snapshot));
    expect(result.current.modelId).toBeNull();
  });
});

describe.each(STORES)('deleting the open decision from its tile closes it (%s)', (store) => {
  it('and another decision’s tile leaves it open', async () => {
    vi.stubGlobal('confirm', () => true);
    fake.listen = true;
    await openPlan(store, PLAN, OTHER);
    await go('Decisions');
    await flush();
    await click('Delete decision: Other');
    await go('Decision');
    expect(h1()).toBe('Plan');
    await go('Decisions');
    await flush();
    await click('Delete decision: Plan');
    for (const page of ['Decision', 'Results', 'Compare']) {
      await go(page);
      expect(h1(), page).toBe('No decision open');
    }
    expect(screen.queryByRole('button', { name: 'Manage' }), 'Manage is offered only for an open decision').toBeNull();
  });
});

describe.each(STORES)('a changed list (%s)', (store) => {
  it('a new name leaves current results current, and the page shows it beside its score (v0.23.4)', async () => {
    await openPlan(store, PLAN);
    await runPlan();
    await go('Decision');
    await typeInto(factorField(1), 'Price');
    await flush();
    expect(storedMeta(store, 'm1').synthesisStatus).toBe('current');
    await go('Results');
    expect(pageText()).toContain('Factor Weights1.Price');
    expect(pageText()).not.toContain('may be out of date');
  });

  it('an added factor marks them out of date', async () => {
    await openPlan(store, PLAN);
    await runPlan();
    await go('Decision');
    await addItem('decision factor', 'Speed');
    await flush();
    expect(storedMeta(store, 'm1').synthesisStatus).toBe('out_of_date');
  });
});
