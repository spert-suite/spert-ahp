// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.6: other people's changes that arrive around one's own save, as the person at the page sees them. Until then an
 * update sent before a save was answered brought the answer of before back, and the next click stored it (fault a); what
 * a sign-out would hold could lack a change (b); and an update skipped while a save was on its way was never shown (c).
 * Ana is at the page. `ben` writes from elsewhere. The fake tells its listeners what the real SDK was seen to tell them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { addItem, byName, dragNamed, factorField, fake, go, held, layer, openPlan, pageText, rate, shownByName, signOutAsks, storedByName, storedLabels, storedMeta, titleField, typeInto, wait, type Comparable } from './comparable';
import { flush, freshPage, h1, openTile, signOutViaDialog } from './harness';
import { answerWrites, readDoc, releaseGets, writeElsewhere } from '../fakes/fakeFirestore';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { createResponseDoc } from '../../core/models/AHPModel';
import type { ComparisonMap } from '../../types/ahp';

const PATH = 'spertahp_projects/m1';
const refusals: unknown[] = [];
const onRefusal = (e: unknown) => { refusals.push(e); };
vi.setConfig({ testTimeout: 30_000 }); // real pauses and sign-out waits, on a busy machine too
beforeEach(() => { freshPage(); refusals.length = 0; process.on('unhandledRejection', onRefusal); fake.listen = true; });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); process.off('unhandledRejection', onRefusal); });

const T: ComparisonMap = { '0,1': 3, '0,2': 3, '1,2': 3 };
const PLAN: Comparable = { id: 'm1', title: 'Plan', factors: ['Cost', 'Risk'], alternatives: ['A', 'B', 'C'], comparisons: { criteria: { '0,1': 3 }, factors: { Cost: T, Risk: T } } };
const PAUSE = 1700;
const goal = () => screen.getByLabelText('Goal') as HTMLTextAreaElement;
/** Someone else's change arrives. */
const ben = async (patch: Record<string, unknown>) => { await act(async () => writeElsewhere(PATH, patch)); await flush(); };
const answer = async (n?: number) => { await act(async () => answerWrites(n)); await flush(); };
const release = async (failed = false) => { await act(async () => releaseGets(failed)); await flush(); };
const responses = () => readDoc(PATH)!['responses'] as Record<string, Record<string, unknown>>;
const collaborators = (...ids: string[]) => ids.map((userId, i) => ({ userId, role: i ? 'editor' : 'owner', isVoting: true }));
/** Ben is in the decision, votes, and has answered this. */
const withBen = (criteriaMatrix: ComparisonMap) => ({
  members: { ana: 'owner', ben: 'editor' }, collaborators: collaborators('ana', 'ben'),
  responses: { ...responses(), ben: { ...createResponseDoc('ben'), criteriaMatrix, alternativeMatrices: { 'id-Cost': T, 'id-Risk': T, 'id-Speed': T } } },
});

describe('fault (a), R1: an update sent before one’s own save was answered', () => {
  it('a comparison: the page keeps it, the next click in that layer is stored with it, and then the update is there', async () => {
    await openPlan('account', PLAN);
    await go('Compare');
    await layer('Cost');
    fake.holdGets = PATH; // the save reads before it writes: until then the SDK has no change of this tab
    await rate(0);
    await wait(PAUSE);
    await ben({ goal: 'Ben’s' });
    expect(shownByName()).toEqual({ 'A>B': 5, 'A>C': 3, 'B>C': 3 });
    await rate(1);
    await release();
    await wait(PAUSE);
    await flush();
    expect(storedByName('account', 'm1')).toMatchObject({ 'Cost: A>B': 5, 'Cost: A>C': 5, 'Cost: B>C': 3 });
    expect(shownByName()).toEqual({ 'A>B': 5, 'A>C': 5, 'B>C': 3 });
    await go('Decision');
    expect(goal().value).toBe('Ben’s');
  });

  it('comparisons in two layers, one save within the other’s round trip: both stay', async () => {
    await openPlan('account', PLAN);
    await go('Compare');
    await layer('Cost');
    fake.holdGets = PATH;
    await rate(0);
    await layer('Risk'); // left early: saved at once
    await rate(1);
    await layer('Cost');
    await ben({ goal: 'Ben’s' });
    expect(shownByName()).toMatchObject({ 'A>B': 5 });
    await layer('Risk');
    expect(shownByName()).toMatchObject({ 'A>C': 5 });
    await release();
    expect(storedByName('account', 'm1')).toMatchObject({ 'Cost: A>B': 5, 'Risk: A>C': 5 });
  });

  it('the title, a new name, the tier and a list change: the page keeps each, and what ben did follows', async () => {
    await openPlan('account', { ...PLAN, comparisons: {} });
    fake.writes = 'late';
    await typeInto(titleField(), 'Plan 2');
    await typeInto(factorField(1), 'Price');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Quick/ })); });
    await addItem('alternative', 'D');
    await ben({ goal: 'Ben’s' });
    const mine = () => {
      expect(h1()).toBe('Plan 2');
      expect(factorField(1).value).toBe('Price');
      expect(screen.getByLabelText('Alternative 4 label')).toBeTruthy();
      expect(screen.getByRole('button', { name: /Quick/ }).className).toContain('bg-blue-50');
    };
    mine();
    expect(goal().value).toBe('');
    await answer();
    mine();
    expect(goal().value).toBe('Ben’s');
    expect(storedMeta('account', 'm1')).toMatchObject({ title: 'Plan 2', completionTier: 1 });
    expect(storedLabels('account', 'm1')).toBe('Price,Risk / A,B,C,D');
  });

  it('its tile pressed again while a change is on its way: the page keeps the change', async () => {
    await openPlan('account', PLAN);
    fake.holdGets = PATH;
    await go('Compare');
    await layer('Cost');
    await rate(0);
    await layer('Risk');
    await go('Decisions');
    const own = fake.holdGets;
    fake.holdGets = null; // the opening's reads are answered first
    await openTile('Plan');
    await go('Compare');
    await layer('Cost');
    expect(own).toBe(PATH);
    expect(shownByName()).toMatchObject({ 'A>B': 5 });
    await release();
    expect(shownByName()).toMatchObject({ 'A>B': 5 });
    expect(storedByName('account', 'm1')).toMatchObject({ 'Cost: A>B': 5 });
  });
});

it('its tile pressed again, and ben’s change comes between two of the reads: the page has it at the end', async () => {
  await openPlan('account', PLAN);
  await go('Decisions');
  fake.holdGets = PATH;
  await openTile('Plan');
  await act(async () => { releaseGets(); fake.holdGets = PATH; }); // its fields are read; the answers are still to come
  await ben({ goal: 'Ben’s' });
  await release();
  await openTile('Plan').catch(() => {}); // already there
  expect([h1(), goal().value]).toEqual(['Plan', 'Ben’s']);
});

describe('fault (c), R2: an update that came while a save was unanswered', () => {
  it('is on the page once that save is answered, the connection having been away or not', async () => {
    await openPlan('account', PLAN);
    fake.writes = 'late';
    await typeInto(titleField(), 'Plan 2');
    await ben({ goal: 'Ben’s' });
    expect(goal().value).toBe('');
    await answer();
    expect([h1(), goal().value]).toEqual(['Plan 2', 'Ben’s']);
  });

  it('two saves: only once the second is answered', async () => {
    await openPlan('account', PLAN);
    fake.writes = 'late';
    await typeInto(titleField(), 'Plan 2');
    await typeInto(titleField(), 'Plan 3');
    await ben({ goal: 'Ben’s' });
    await answer(1);
    expect([h1(), goal().value]).toEqual(['Plan 3', '']);
    await answer(1);
    expect([h1(), goal().value]).toEqual(['Plan 3', 'Ben’s']);
  });

  it('three people: the last state counts, not the first that was skipped', async () => {
    await openPlan('account', PLAN);
    fake.writes = 'late';
    await typeInto(titleField(), 'Plan 2');
    await ben({ goal: 'Ben’s' });
    await ben({ goal: 'Cal’s', criteria: [{ id: 'id-Cost', label: 'Price', description: '' }, { id: 'id-Risk', label: 'Risk', description: '' }] });
    await answer();
    expect([h1(), goal().value, factorField(1).value]).toEqual(['Plan 2', 'Cal’s', 'Price']);
  });

  it('that save failed before it was sent: the page shows what is stored, with the update in it, and Results says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPlan('account', PLAN);
    await go('Compare');
    await layer('Cost');
    fake.holdGets = PATH;
    await rate(0);
    await wait(PAUSE);
    await ben({ goal: 'Ben’s' });
    await release(true);
    expect(shownByName()).toMatchObject({ 'A>B': 3 });
    await go('Results');
    expect(pageText()).toContain('Save failed.');
    await go('Decision');
    expect(goal().value).toBe('Ben’s');
  });

  it('the decision was closed, and another opened: what comes is not shown in the other, and is there when it is opened again', async () => {
    await openPlan('account', PLAN, { ...PLAN, id: 'm2', title: 'Other' });
    fake.writes = 'late';
    await typeInto(titleField(), 'Plan 2');
    await go('Decisions');
    await openTile('Other');
    await ben({ goal: 'Ben’s' });
    await answer();
    expect([h1(), goal().value]).toEqual(['Other', '']);
    await go('Decisions');
    await openTile('Plan 2');
    expect([h1(), goal().value]).toEqual(['Plan 2', 'Ben’s']);
  });
});

describe('fault (b), R3: a sign-out in the middle holds what the person said', () => {
  it('two changes in one step, the first of them answered: both are held', async () => {
    await openPlan('account', PLAN);
    fake.writes = 'late';
    for (const [field, value] of [[titleField(), 'Plan 2'], [goal(), 'Why']] as const) await typeInto(field, value, false);
    await act(async () => { fireEvent.blur(titleField()); fireEvent.blur(goal()); }); // not drawn in between
    await answer(1);
    await signOutViaDialog('Keep them in this browser and sign out');
    expect(held()['m1']!.meta).toMatchObject({ title: 'Plan 2', goal: 'Why' });
  });

  it('a comparison saved because its decision was closed: it is held with everything else in the decision', async () => {
    await openPlan('account', PLAN);
    await go('Compare');
    await layer('Cost');
    fake.writes = 'late';
    await rate(0);
    await act(async () => { fireEvent.click(document.querySelector('.sf-brand')!); });
    await signOutViaDialog('Keep them in this browser and sign out');
    expect(held()['m1']!.responses['ana']!.alternativeMatrices['id-Cost']).toEqual({ ...T, '0,1': 5 });
    expect(held()['m1']!.responses['ana']!.criteriaMatrix).toEqual({ '0,1': 3 });
  });
});

it('a comparison that was refused, then a new name and a title that were stored: what is kept has what ben made of the list since', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await openPlan('account', { ...PLAN, as: 'editor' });
  const role = (ana: string) => ben({ members: { ben: 'owner', ana }, collaborators: [{ userId: 'ben', role: 'owner', isVoting: true }, { userId: 'ana', role: ana, isVoting: true }] });
  await go('Compare');
  await layer('Cost');
  await rate(0);
  await role('viewer');
  await wait(PAUSE); // refused
  await flush();
  await role('editor');
  await go('Decision');
  await typeInto(factorField(1), 'Price');
  await flush();
  expect(storedLabels('account', 'm1')).toBe('Price,Risk / A,B,C');
  await ben({ criteria: [['Cost', 'Total cost'], ['Risk', 'Risk'], ['Speed', 'Speed']].map(([id, label]) => ({ id: `id-${id}`, label, description: '' })) });
  await typeInto(titleField(), 'Plan 2');
  await flush();
  await signOutViaDialog('Keep them in this browser and sign out');
  const kept = held()['m1']!;
  expect(kept.meta.title).toBe('Plan 2');
  expect(kept.structure.criteria.map((x) => x.label)).toEqual(['Total cost', 'Risk', 'Speed']);
  expect(kept.responses['ana']!.alternativeMatrices['id-Cost']).toEqual({ ...T, '0,1': 5 });
});

describe('a comparison that was refused stays held until that pair is answered again', () => {
  /** Of "Cost" only A with B is compared. Ana’s answer for A with C is refused, since ben has made her a viewer meanwhile. */
  const refusedPair = async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPlan('account', { ...PLAN, as: 'editor', comparisons: { criteria: { '0,1': 3 }, factors: { Cost: { '0,1': 3 }, Risk: T } } });
    const role = (ana: string) => ben({ members: { ben: 'owner', ana }, collaborators: [{ userId: 'ben', role: 'owner', isVoting: true }, { userId: 'ana', role: ana, isVoting: true }] });
    await go('Compare');
    await layer('Cost');
    await rate(1);
    await role('viewer');
    await wait(PAUSE);
    await flush();
    await role('editor');
    expect(shownByName()).toEqual({ 'A>B': 3 });
  };
  const save = async (nth: number) => { await rate(nth); await wait(PAUSE); await flush(); };

  it('another pair of the same factor answered since: both are held', async () => {
    await refusedPair();
    await save(2);
    expect(storedByName('account', 'm1')).toMatchObject({ 'Cost: A>B': 3, 'Cost: B>C': 5 });
    await signOutViaDialog('Keep them in this browser and sign out');
    const kept = held()['m1']!;
    expect(byName(kept.responses['ana']!, kept.structure as never)).toMatchObject({ 'Cost: A>B': 3, 'Cost: A>C': 5, 'Cost: B>C': 5 });
  });

  it('the same pair answered: nothing is left to hold', async () => {
    await refusedPair();
    await save(1);
    expect(await signOutAsks()).toBeNull();
    expect(held()).toEqual({});
  });

  it('the same pair answered, the two standing the other way round by then: nothing is left to hold', async () => {
    await refusedPair();
    await go('Decision');
    await dragNamed('C', -2);
    await flush();
    expect(storedLabels('account', 'm1')).toBe('Cost,Risk / C,A,B');
    await go('Compare');
    await layer('Cost');
    await save(0);
    expect(storedByName('account', 'm1')).toMatchObject({ 'Cost: C>A': 5, 'Cost: A>B': 3 });
    expect(await signOutAsks()).toBeNull();
    expect(held()).toEqual({});
  });
});

describe('a CHANGE of a stored comparison that was refused stays held until that pair is answered again', () => {
  const click = async (nth: number, position: number) => {
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: `Set comparison to position ${position}` })[nth]!); });
  };
  const save = async (nth: number, position = -4) => { await click(nth, position); await wait(PAUSE); await flush(); };
  /** The first save of comparisons is unanswered until told, and is then refused. Every pair is stored as 3. */
  const start = async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPlan('account', PLAN);
    const unguarded = Object.getPrototypeOf(FirestoreAdapter.prototype) as FirestoreAdapter; // the save itself: it is registered all the same
    let refuse!: () => void;
    const refused = new Promise<void>((_, no) => { refuse = () => no(new Error('refused')); });
    vi.spyOn(unguarded, 'saveComparisons').mockImplementationOnce(() => refused);
    await go('Compare');
    await layer('Cost');
    return async () => { await act(async () => refuse()); await flush(); };
  };
  const kept = async () => {
    await signOutViaDialog('Keep them in this browser and sign out');
    const { responses: r, structure } = held()['m1']!;
    return Object.fromEntries(Object.entries(byName(r['ana']!, structure as never)).filter(([k]) => k.startsWith('Cost: ')));
  };

  it('another pair stored since, the old answer with it: both are held', async () => {
    const refuse = await start();
    await save(1);
    await refuse();
    expect(shownByName()).toEqual({ 'A>B': 3, 'A>C': 3, 'B>C': 3 });
    await save(2);
    expect(storedByName('account', 'm1')).toMatchObject({ 'Cost: A>B': 3, 'Cost: A>C': 3, 'Cost: B>C': 5 });
    expect(await kept()).toEqual({ 'Cost: A>B': 3, 'Cost: A>C': 5, 'Cost: B>C': 5 });
  });

  it.each([['5 again', -4, 5], ['3, as the page shows it', -2, 3]])('that pair answered then: %s: nothing is left to hold', async (_what, position, value) => {
    const refuse = await start();
    await save(1);
    await refuse();
    await save(2);
    await save(1, position);
    expect(storedByName('account', 'm1')).toMatchObject({ 'Cost: A>C': value, 'Cost: B>C': 5 });
    expect(await signOutAsks()).toBeNull();
    expect(held()).toEqual({});
  });

  it('another pair clicked before the page has gone back: that save stores the refused one too, and it is still held', async () => {
    const refuse = await start();
    await save(1);
    await click(2, -4);
    await refuse();
    await wait(PAUSE);
    await flush();
    expect(storedByName('account', 'm1')).toMatchObject({ 'Cost: A>B': 3, 'Cost: A>C': 5, 'Cost: B>C': 5 });
    expect(await kept()).toEqual({ 'Cost: A>B': 3, 'Cost: A>C': 5, 'Cost: B>C': 5 });
  });

  it('two pairs changed in one save: the one answered again goes, the other stays', async () => {
    const refuse = await start();
    await click(0, -4);
    await save(1);
    await refuse();
    await save(0, -6);
    expect(await kept()).toEqual({ 'Cost: A>B': 7, 'Cost: A>C': 5, 'Cost: B>C': 3 });
  });

  it('a pair changed twice in one save: the last is held', async () => {
    const refuse = await start();
    await click(1, -6);
    await save(1);
    await refuse();
    await save(2);
    expect(await kept()).toEqual({ 'Cost: A>B': 3, 'Cost: A>C': 5, 'Cost: B>C': 5 });
  });

  it('ben’s list, and one’s own answer on a second device, come in between: the copy has both, and names the right items', async () => {
    const refuse = await start();
    await save(1);
    await refuse();
    const ids = (labels: string[]) => labels.map((x) => `id-${x}`);
    const itemOrder = { criteria: ids(['Cost', 'Risk']), alternatives: ids(['C', 'A', 'B', 'D']) };
    // Stored by the new list: C before A and B, and A over B is 7 now.
    const own = { ...responses()['ana'], itemOrder, alternativeMatrices: { 'id-Cost': { '0,1': 1 / 3, '0,2': 1 / 3, '1,2': 7 }, 'id-Risk': {} } };
    await ben({ alternatives: ['C', 'A', 'B', 'D'].map((x) => ({ id: `id-${x}`, label: x, description: '' })), responses: { ...responses(), ana: own } });
    expect(shownByName()).toEqual({ 'A>C': 3, 'B>C': 3, 'A>B': 7 });
    await save(1); // C over B
    expect(storedByName('account', 'm1')).toMatchObject({ 'Cost: A>B': 7, 'Cost: A>C': 3, 'Cost: C>B': 5 });
    expect(await kept()).toEqual({ 'Cost: A>B': 7, 'Cost: A>C': 5, 'Cost: C>B': 5 });
  });

  it('saves still on their way at the sign-out, with ben’s changes in between: the copy has all of one’s own', async () => {
    await openPlan('account', PLAN);
    await go('Compare');
    await layer('Cost');
    fake.writes = 'late';
    await save(1);
    await ben({ goal: 'Ben’s' });
    await save(2);
    await ben({ alternatives: ['A', 'B', 'C', 'D'].map((x) => ({ id: `id-${x}`, label: x, description: '' })) });
    await click(0, -6); // in its pause
    await go('Decision');
    await typeInto(titleField(), 'Plan 2');
    expect(await kept()).toEqual({ 'Cost: A>B': 7, 'Cost: A>C': 5, 'Cost: B>C': 5 });
    expect(held()['m1']!.meta.title).toBe('Plan 2');
  });
});

describe('R4: what an update does to an error', () => {
  const run = async () => { await go('Results'); await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Run Synthesis$|^Re-run/ })); }); await flush(); };
  const REFUSED = "Synthesis can't run yet";
  /** "Risk" and "Speed" are compared by no one. */
  const UNFINISHED: Comparable = { ...PLAN, factors: ['Cost', 'Risk', 'Speed'], comparisons: { criteria: { '0,1': 3, '0,2': 3 }, factors: { Cost: T, Risk: T, Speed: T } } };

  it('a refused run: it stays through an update that has nothing to do with it, and a title; ben’s last answer ends it', async () => {
    await openPlan('account', UNFINISHED);
    await ben(withBen({ '0,1': 3 }));
    await run();
    expect(pageText()).toContain(REFUSED);
    await ben({ goal: 'Ben’s' });
    expect(pageText()).toContain(REFUSED);
    await go('Decision');
    await typeInto(titleField(), 'Plan 2');
    await flush();
    await go('Results');
    expect(pageText()).toContain(REFUSED);
    await ben(withBen(T));
    expect(pageText()).not.toContain(REFUSED);
    await run();
    expect(pageText()).toContain('Global Priority Scores');
  });

  it.each<[string, () => Record<string, unknown>]>([
    ['his Voting is turned off', () => ({ collaborators: [collaborators('ana')[0], { ...collaborators('ana', 'ben')[1], isVoting: false }] })],
    ['his answer for a factor', () => ({ responses: { ...responses(), ben: { ...responses()['ben'], alternativeMatrices: { 'id-Cost': T, 'id-Risk': T, 'id-Speed': { ...T, '0,1': 9 } } } } })],
    ['someone new, who votes', () => ({ collaborators: collaborators('ana', 'ben', 'cal') })],
    ['the tier', () => ({ completionTier: 1 })],
    ['a new name', () => ({ criteria: ['Price', 'Risk', 'Speed'].map((label, i) => ({ id: `id-${['Cost', 'Risk', 'Speed'][i]}`, label, description: '' })) })],
    ['another alternative', () => ({ alternatives: ['A', 'B', 'C', 'D'].map((x) => ({ id: `id-${x}`, label: x, description: '' })) })],
  ])('a refused run: gone when something it depended on changes elsewhere: %s', async (_name, patch) => {
    await openPlan('account', UNFINISHED);
    await ben(withBen({ '0,1': 3 }));
    await run();
    expect(pageText()).toContain(REFUSED);
    await ben(patch());
    expect(pageText()).not.toContain(REFUSED);
  });

  it('a refused run: it stays when an answer is stored again as it was, whatever order it is stored in, and when ben leaves the list as it is', async () => {
    await openPlan('account', UNFINISHED);
    await ben(withBen({ '0,1': 3, '0,2': 5 }));
    await run();
    expect(pageText()).toContain(REFUSED);
    await ben(withBen({ '0,2': 5, '0,1': 3 }));
    await ben({ responses: { ...responses(), ben: { ...responses()['ben'], lastModifiedAt: 99 } }, structureVersion: 7 });
    expect(pageText()).toContain(REFUSED);
  });

  /** The status a refused run saves is not answered until told. */
  const refusalUnanswered = () => {
    const update = FirestoreAdapter.prototype.updateModel;
    vi.spyOn(FirestoreAdapter.prototype, 'updateModel').mockImplementation(function (this: FirestoreAdapter, id, meta) {
      if (meta.synthesisStatus === 'out_of_date') fake.writes = 'late';
      return update.call(this, id, meta);
    });
  };

  it('a refused run: ben’s last answer comes while its status is being saved: nothing is said that is no longer so', async () => {
    await openPlan('account', UNFINISHED);
    await ben(withBen({ '0,1': 3 }));
    refusalUnanswered();
    await run();
    expect(pageText()).not.toContain(REFUSED); // its status is not saved yet
    await ben(withBen(T));
    await answer();
    expect(pageText()).not.toContain(REFUSED);
  });

  it('a refused run: one’s own change while its status is being saved ends it too', async () => {
    await openPlan('account', UNFINISHED);
    await ben(withBen({ '0,1': 3 }));
    refusalUnanswered();
    await run();
    await go('Decision');
    await typeInto(factorField(1), 'Price');
    await answer();
    await go('Results');
    expect(pageText()).not.toContain(REFUSED);
  });

  /** What the run reads last, ben's answers, is kept from it until told; what is stored meanwhile is not in them. */
  const lastReadHeld = () => {
    let go!: () => void;
    const held = new Promise<void>((r) => { go = r; });
    const read = FirestoreAdapter.prototype.getResponse;
    vi.spyOn(FirestoreAdapter.prototype, 'getResponse').mockImplementation(async function (this: FirestoreAdapter, id, uid) {
      const r = await read.call(this, id, uid);
      if (uid === 'ben') await held;
      return r;
    });
    return async () => { await act(async () => go()); await flush(); };
  };

  it.each<[string, () => Record<string, unknown>]>([
    ['the answer it lacked', () => withBen(T)],
    ['ben’s Voting turned off', () => ({ collaborators: [collaborators('ana')[0], { ...collaborators('ana', 'ben')[1], isVoting: false }] })],
    ['the factor no one had compared removed', () => ({ criteria: ['Cost', 'Risk'].map((l) => ({ id: `id-${l}`, label: l, description: '' })) })],
    ['the tier', () => ({ completionTier: 1 })],
  ])('a run that is refused once something it used has changed: nothing is said: %s', async (_name, patch) => {
    await openPlan('account', UNFINISHED);
    await ben(withBen({ '0,1': 3 }));
    const read = lastReadHeld();
    await run();
    await ben(patch());
    await read();
    expect(pageText()).not.toContain(REFUSED);
    expect(storedMeta('account', 'm1').synthesisStatus).toBe('out_of_date'); // it was refused
  });

  it.each<[string, () => Record<string, unknown>]>([
    ['ben’s Voting turned off', () => ({ collaborators: [collaborators('ana')[0], { ...collaborators('ana', 'ben')[1], isVoting: false }] })],
    ['another answer of ben’s', () => withBen({ '0,1': 3, '0,2': 7 })],
  ])('a change that comes after Run is pressed and that the run still reads is part of what it used: it says why: %s', async (_name, patch) => {
    await openPlan('account', { ...UNFINISHED, comparisons: { ...UNFINISHED.comparisons, criteria: { '0,1': 3 } } });
    await ben(withBen({ '0,1': 3 }));
    fake.writes = 'late'; // the run's first step is a save
    await run();
    await ben(patch());
    fake.holdGets = PATH; // and then it reads, which takes a moment
    await answer();
    await release();
    expect(pageText()).toContain(REFUSED);
    await ben({ goal: 'Ben’s' });
    expect(pageText()).toContain(REFUSED);
  });

  it.each<[string, Comparable, string, () => Promise<void>]>([
    ['the list', UNFINISHED, 'Decision', () => typeInto(factorField(1), 'Price')],
    ['the tier', { ...UNFINISHED, comparisons: { factors: UNFINISHED.comparisons!.factors } }, 'Decision', async () => { await act(async () => { fireEvent.click(screen.getByText('Quick', { exact: false }).closest('button')!); }); }],
  ])('a run whose first save is unanswered when one changes %s: it used what it started with, so nothing is said', async (_name, plan, page, change) => {
    await openPlan('account', plan);
    await ben(withBen({}));
    fake.writes = 'late';
    await run();
    fake.writes = 'ok';
    await go(page);
    await change();
    await answer();
    await go('Results');
    expect(storedMeta('account', 'm1').synthesisStatus).toBe('out_of_date'); // it was refused
    expect(pageText()).not.toContain(REFUSED);
  });

  /** Of "Cost" only A with B is compared. */
  const LACKING: Comparable = { ...PLAN, comparisons: { criteria: { '0,1': 3 }, factors: { Cost: { '0,1': 3 }, Risk: T } } };

  it('a run that overtakes the save of the answer it lacks: it does not say what the page shows is not so', async () => {
    await openPlan('account', { ...LACKING, comparisons: { ...LACKING.comparisons, factors: { Cost: { '0,1': 3, '1,2': 3 }, Risk: T } } });
    let send!: () => void;
    const until = new Promise<void>((r) => { send = r; });
    const unguarded = Object.getPrototypeOf(FirestoreAdapter.prototype) as FirestoreAdapter; // the save itself: it is registered all the same
    const save = unguarded.saveComparisons;
    vi.spyOn(unguarded, 'saveComparisons').mockImplementation(async function (this: FirestoreAdapter, ...args) { await until; return save.apply(this, args); });
    await go('Compare');
    await layer('Cost');
    await rate(1);
    await wait(PAUSE);
    await run();
    expect(storedMeta('account', 'm1').synthesisStatus).toBe('out_of_date'); // it was refused
    expect(pageText()).not.toContain(REFUSED);
    await act(async () => send());
    await flush();
    await run();
    expect(pageText()).toContain('Global Priority Scores');
  });

  describe('in a decision kept in the browser', () => {
    it('open in two tabs: a refused run says why each time, until the missing comparison is made here', async () => {
      await openPlan('browser', LACKING);
      const at = Object.keys(localStorage).find((k) => k.includes('/m1/responses/'))!;
      const stored = JSON.parse(localStorage.getItem(at)!) as { alternativeMatrices: Record<string, ComparisonMap> };
      stored.alternativeMatrices['id-Risk']!['0,1'] = 9; // in the other tab, which tells this one nothing
      localStorage.setItem(at, JSON.stringify(stored));
      for (let i = 0; i < 2; i++) {
        await run();
        expect(pageText()).toContain(REFUSED);
      }
      await go('Compare');
      await layer('Cost');
      await rate(1);
      await wait(PAUSE);
      await go('Results');
      expect(pageText()).not.toContain(REFUSED);
    });

    it('one’s own change while its status is being saved ends it', async () => {
      await openPlan('browser', LACKING);
      let letOn!: () => void;
      const until = new Promise<void>((r) => { letOn = r; });
      const update = LocalStorageAdapter.prototype.updateModel;
      vi.spyOn(LocalStorageAdapter.prototype, 'updateModel').mockImplementation(async function (this: LocalStorageAdapter, id, meta) {
        if (meta.synthesisStatus === 'out_of_date') await until;
        return update.call(this, id, meta);
      });
      await run();
      await go('Decision');
      await typeInto(factorField(1), 'Price');
      await act(async () => letOn());
      await flush();
      await go('Results');
      expect(storedMeta('browser', 'm1').synthesisStatus).toBe('out_of_date');
      expect(pageText()).not.toContain(REFUSED);
    });
  });

  it('a run that is refused after a change of something it does not use: it says why, and goes on saying it', async () => {
    await openPlan('account', UNFINISHED);
    await ben(withBen({ '0,1': 3, '0,2': 5 }));
    await ben(withBen({ '0,2': 5, '0,1': 3 })); // stored in another order than the page has them in
    const read = lastReadHeld();
    await run();
    await ben({ goal: 'Ben’s' });
    await read();
    expect(pageText()).toContain(REFUSED);
    await ben({ goal: 'Ben’s again' });
    expect(pageText()).toContain(REFUSED);
  });

  it('a run whose reading fails, with part of the answers read, says so', async () => {
    await openPlan('account', PLAN);
    await ben(withBen({ '0,1': 3 }));
    const read = FirestoreAdapter.prototype.getResponse;
    vi.spyOn(FirestoreAdapter.prototype, 'getResponse').mockImplementation(async function (this: FirestoreAdapter, id, uid) {
      if (uid === 'ben') throw new Error('No connection');
      return read.call(this, id, uid);
    });
    await run();
    expect(pageText()).toContain('No connection');
  });

  it('a run while ben changes something: its results and his change are both there', async () => {
    await openPlan('account', PLAN);
    fake.writes = 'late';
    await run();
    await ben({ goal: 'Ben’s' });
    for (let i = 0; i < 4; i++) await answer(1);
    await answer();
    expect(pageText()).toContain('Global Priority Scores');
    await go('Decision');
    expect(goal().value).toBe('Ben’s');
  });

  it('“Save failed”: it stays through an update, and ends with a later save, a title’s too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPlan('account', PLAN);
    await go('Compare');
    await layer('Cost');
    fake.writes = 'fail';
    await rate(0);
    await layer('Risk');
    await flush();
    fake.writes = 'ok';
    await go('Results');
    expect(pageText()).toContain('Save failed.');
    await ben({ goal: 'Ben’s' });
    expect(pageText()).toContain('Save failed.');
    await go('Decision');
    await typeInto(titleField(), 'Plan 2');
    await flush();
    await go('Results');
    expect(pageText()).not.toContain('Save failed.');
  });

  it.each([['a title', 'updateModel', titleField], ['a list', 'updateStructure', () => factorField(1)]] as const)('“Save failed”: %s that was not sent, since the session changed, does not end it', async (_what, method, field) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPlan('account', PLAN);
    await go('Compare');
    await layer('Cost');
    fake.writes = 'fail';
    await rate(0);
    await layer('Risk');
    await flush();
    fake.writes = 'ok';
    await go('Decision');
    vi.spyOn(FirestoreAdapter.prototype, method).mockRejectedValueOnce(Object.assign(new Error('Signed-in user changed'), { code: 'spert/wrong-user' }));
    await typeInto(field(), 'Plan 2');
    await flush();
    await go('Results');
    expect(pageText()).toContain('Save failed.');
  });

  it('“Save failed”: an earlier save that is answered after it does not end it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPlan('account', PLAN);
    fake.writes = 'late';
    await typeInto(titleField(), 'Plan 2');
    fake.writes = 'fail';
    await go('Compare');
    await layer('Cost');
    await rate(0);
    await layer('Risk');
    await flush();
    await answer();
    await go('Results');
    expect(pageText()).toContain('Save failed.');
  });

  it('either is gone when the decision is opened again', async () => {
    await openPlan('account', UNFINISHED, { ...PLAN, id: 'm2', title: 'Other' });
    await ben(withBen({ '0,1': 3 }));
    await run();
    expect(pageText()).toContain(REFUSED);
    await go('Decisions');
    await openTile('Other');
    await go('Results');
    expect(pageText()).not.toContain(REFUSED);
  });

  it('the notice of what could not be read: dismissed, it stays so through updates, until the decision is opened again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const NOTICE = 'could not be read and was left out';
    await openPlan('account', PLAN);
    const shown = () => document.body.textContent!.includes(NOTICE);
    await ben({ ...withBen({ '0,1': 3 }), completionTier: 9 });
    expect(shown()).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Dismiss' })); });
    await ben({ goal: 'Ben’s' });
    await typeInto(titleField(), 'Plan 2');
    await flush();
    expect(shown()).toBe(false);
    await go('Manage'); // a change in Sharing reads the decision again, and is not an opening
    const gets = fake.events.length;
    await act(async () => { fireEvent.click(screen.getByLabelText('Voting rights for ben')); });
    await flush();
    expect(fake.events.length).toBeGreaterThan(gets);
    expect(shown()).toBe(false);
    await go('Decisions');
    await openTile('Plan 2');
    expect(shown()).toBe(true);
  });
});

/** The guide: "Comparisons from other collaborators appear as they are saved, and text you are typing is never overwritten." */
describe('the guide’s sentence, around one’s own save', () => {
  it('ben’s comparison is on the page once one’s own save is answered: the tier is locked, and a refused run’s words go', async () => {
    await openPlan('account', { ...PLAN, comparisons: { factors: { Cost: T, Risk: T } } });
    const quick = () => screen.getByRole('button', { name: /Quick/ }) as HTMLButtonElement;
    expect(quick().disabled).toBe(false);
    fake.writes = 'late';
    await typeInto(titleField(), 'Plan 2');
    await ben(withBen({ '0,1': 3 }));
    expect(quick().disabled).toBe(false);
    await answer();
    expect(quick().disabled).toBe(true);
  });

  it.each<[string, () => HTMLInputElement | HTMLTextAreaElement, () => string]>([
    ['the title', titleField, () => storedMeta('account', 'm1').title],
    ['the goal', goal, () => storedMeta('account', 'm1').goal],
    ['a factor’s name', () => factorField(1), () => storedLabels('account', 'm1').split(',')[0]!],
    ['an alternative’s name', () => screen.getByLabelText('Alternative 1 label') as HTMLInputElement, () => storedLabels('account', 'm1').split(' / ')[1]!.split(',')[0]!],
  ])('%s being typed when one’s own save is answered, and ben changed that very text: it stays as typed, and is stored', async (_name, field, stored) => {
    await openPlan('account', PLAN);
    fake.writes = 'late';
    await addItem('decision factor', 'Speed');
    await typeInto(field(), 'What I am ty', false);
    const named = (x: string[], first: string) => x.map((l, i) => ({ id: `id-${l}`, label: i ? l : first, description: '' }));
    await ben({ title: 'Ben’s', goal: 'Ben’s', criteria: [...named(['Cost', 'Risk'], 'Ben’s'), { id: 'id-Speed', label: 'Speed', description: '' }], alternatives: named(['A', 'B', 'C'], 'Ben’s') });
    await answer();
    expect(field().value).toBe('What I am ty');
    await act(async () => { fireEvent.change(field(), { target: { value: 'What I am typing' } }); });
    await ben({ _changeLog: [] });
    expect(field().value).toBe('What I am typing');
    await act(async () => { fireEvent.blur(field()); });
    await flush();
    expect(field().value).toBe('What I am typing');
    expect(stored()).toBe('What I am typing');
  });

  it('the name of a new item, not added yet: it stays', async () => {
    await openPlan('account', PLAN);
    fake.writes = 'late';
    await typeInto(titleField(), 'Plan 2');
    const field = screen.getByLabelText('Add alternative') as HTMLInputElement;
    await act(async () => { fireEvent.change(field, { target: { value: 'Not ad' } }); });
    await ben({ goal: 'Ben’s' });
    await answer();
    expect(field.value).toBe('Not ad');
    expect(goal().value).toBe('Ben’s');
  });
});
