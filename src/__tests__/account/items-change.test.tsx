// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.4: what the page says before an item is removed (R5), what it asks for afterwards (R6), and the notice beside a
 * decision whose comparisons can't be told apart (R8). The words are William's.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { STORES, addItem, completed, dragNamed, fake, factorField, go, layer, openPlan, pageText, rate, removeNamed, shownByName, storedLabels, typeInto, wait, type Comparable } from './comparable';
import { flush, freshPage, openTile } from './harness';
import { readDoc, seedDoc, writeElsewhere } from '../fakes/fakeFirestore';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { dismissGuardedLoad } from '../../lib/cloudLoadNotices';
import { exportModel } from '../../storage/exportModel';
import { buildBundleFromEnvelope } from '../../storage/importModel';
import { createResponseDoc } from '../../core/models/AHPModel';
import type { CompletionTier, ResponseDoc } from '../../types/ahp';

vi.setConfig({ testTimeout: 30_000 });
let asked: MockInstance<typeof window.confirm>;
beforeEach(() => { freshPage(); dismissGuardedLoad('m1'); asked = vi.spyOn(window, 'confirm').mockReturnValue(true); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const PATH = 'spertahp_projects/m1';
const M = { '0,1': 3, '0,2': 5, '1,2': 3 };
const PLAN: Comparable = {
  id: 'm1', title: 'Plan', factors: ['Cost', 'Risk', 'Time'], alternatives: ['Red', 'Blue', 'Green'],
  comparisons: { criteria: { '0,1': 3 }, factors: { Cost: { '0,1': 3 } } },
};
const questions = () => asked.mock.calls.map(([q]) => q);
const responses = () => readDoc(PATH)!['responses'] as Record<string, ResponseDoc>;
const NOTICE = 'Some comparisons in this decision may be beside the wrong items, or missing.';
const notice = () => [...document.querySelectorAll('[role=status]')].filter((n) => n.textContent!.startsWith(NOTICE)).length;

describe.each(STORES)('removing an item (%s)', (store) => {
  const everyone = store === 'account' ? ', for everyone in this decision' : '';
  const words = (item: string, tier: CompletionTier = 4, factor = true) =>
    `Remove ${item}? This removes every comparison with ${item}${factor ? `, and every comparison of alternatives for ${item}` : ''}${everyone}. All other comparisons stay.${tier === 4 ? '' : ' AHP may then ask for some new comparisons.'} This can't be undone.`;

  it.each([1, 2, 3, 4] as CompletionTier[])('that comparisons use says what goes, at tier %i', async (tier) => {
    await openPlan(store, { ...PLAN, meta: { completionTier: tier } });
    await removeNamed('Risk');
    await removeNamed('Blue');
    await flush();
    expect(questions()).toEqual([words('“Risk”', tier), words('“Blue”', tier, false)]);
    expect(storedLabels(store, 'm1')).toBe('Cost,Time / Red,Green');
  });

  it('a factor that only its own layer uses is used', async () => {
    await openPlan(store, { ...PLAN, comparisons: { factors: { Time: { '0,1': 3 } } } });
    await removeNamed('Time');
    expect(questions()).toEqual([words('“Time”')]);
  });

  it('without a name', async () => {
    await openPlan(store, PLAN);
    await typeInto(factorField(1), ' ');
    await typeInto(screen.getByLabelText('Alternative 1 label'), '');
    await removeNamed('');
    await removeNamed(' ');
    expect(questions()).toEqual([words('this alternative', 4, false), words('this factor')]);
  });

  it('answered No: nothing changes', async () => {
    asked.mockReturnValue(false);
    await openPlan(store, PLAN);
    await removeNamed('Risk');
    await flush();
    expect(storedLabels(store, 'm1')).toBe('Cost,Risk,Time / Red,Blue,Green');
    expect(factorField(2).value).toBe('Risk');
  });

  it('that no comparison uses asks nothing, and neither does a new item or a drag', async () => {
    await openPlan(store, PLAN);
    await removeNamed('Time');
    await removeNamed('Green');
    await addItem('decision factor', 'Speed');
    await addItem('alternative', 'Grey');
    await dragNamed('Risk', -1);
    await dragNamed('Blue', -1);
    await flush();
    expect(questions()).toEqual([]);
    expect(storedLabels(store, 'm1')).toBe('Risk,Cost,Speed / Blue,Red,Grey');
  });
});

it('someone else’s comparisons count, also of a person who has left', async () => {
  fake.listen = true; // the listener brings everyone's answers, not only the members'
  const eve = { ...createResponseDoc('eve'), alternativeMatrices: { 'id-Risk': { '1,2': 3 } } };
  await openPlan('account', { ...PLAN, as: 'editor', comparisons: {} });
  await go('Decisions');
  seedDoc(PATH, { ...readDoc(PATH)!, responses: { ...responses(), eve } });
  await flush();
  await openTile('Plan');
  await removeNamed('Red');
  expect(questions()).toEqual([]);
  await removeNamed('Green');
  expect(questions()).toHaveLength(1);
});

describe.each(STORES)('below "Complete", what the page asks for after a change of the list (%s)', (store) => {
  /** Five alternatives, tier 1: a star from the first one, all of it answered. */
  const STAR: Comparable = {
    id: 'm1', title: 'Plan', factors: ['Cost', 'Risk'], alternatives: ['A', 'B', 'C', 'D', 'E'], meta: { completionTier: 1 },
    comparisons: { criteria: { '0,1': 3 }, factors: { Cost: { '0,1': 2, '0,2': 3, '0,3': 4, '0,4': 5 } } },
  };
  const compare = async () => { await flush(); await go('Compare'); await layer('Cost'); };

  it('nothing was changed: its usual pairs', async () => {
    await openPlan(store, STAR);
    await compare();
    expect(completed()).toBe('4/4');
  });

  it('a drag: nothing is asked again, and every answer is on the page', async () => {
    await openPlan(store, STAR);
    await dragNamed('E', -4);
    await compare();
    expect(completed()).toBe('4/4');
    expect(shownByName()).toEqual({ 'A>B': 2, 'A>C': 3, 'A>D': 4, 'A>E': 5 });
  });

  it('an item added: one more pair', async () => {
    await openPlan(store, STAR);
    await addItem('alternative', 'F');
    await compare();
    expect(completed()).toBe('4/5');
    expect(shownByName()).toEqual({ 'A>B': 2, 'A>C': 3, 'A>D': 4, 'A>E': 5 });
  });

  it('the first item removed: the ones it held together are asked for, and then the synthesis runs', async () => {
    await openPlan(store, { ...STAR, comparisons: { ...STAR.comparisons, factors: { ...STAR.comparisons!.factors, Risk: STAR.comparisons!.factors!['Cost']! } } });
    await removeNamed('A');
    await compare();
    expect(completed()).toBe('0/3');
    await go('Results');
    const run = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Run Synthesis' })); }); await flush(); };
    await run();
    expect(pageText()).toContain(`Synthesis can't run yet: no one has compared "B" with "C" for "Cost". Compare them on the Compare tab, then click Run Synthesis again.`);
    await go('Compare');
    for (const factor of ['Cost', 'Risk']) { await layer(factor); for (const nth of [0, 1, 2]) await rate(nth); }
    await wait(1700);
    await go('Results');
    await run();
    expect(pageText()).toContain('Global Priority Scores');
  });
});

it('a voter who has not finished, though everything was compared by someone: William’s sentence', async () => {
  await openPlan('account', { ...PLAN, factors: ['Cost', 'Risk'], meta: { completionTier: 1 }, comparisons: { criteria: { '0,1': 3 }, factors: { Cost: M, Risk: M } } });
  await go('Decisions');
  const cal = { ...createResponseDoc('cal'), criteriaMatrix: { '0,1': 3 }, alternativeMatrices: { 'id-Cost': { '0,1': 3 } } };
  seedDoc(PATH, { ...readDoc(PATH)!, collaborators: [{ userId: 'ana', role: 'owner', isVoting: true }, { userId: 'cal', role: 'editor', isVoting: true }], responses: { ...responses(), cal } });
  await flush();
  await openTile('Plan');
  await go('Results');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Run Synthesis' })); });
  await flush();
  expect(pageText()).toContain("Synthesis can't run yet: someone who votes hasn't finished comparing. Ask everyone to open the Compare tab and fill in any pair marked “Not set”, under Decision Factors and under each factor. Then run the synthesis again. If someone won't be comparing, turn off their Voting on the Manage tab, under Sharing.");
});

// Until v0.23.4 any error took Sharing away, and the refusal sends the owner there.
describe('the account: Manage, after something was refused', () => {
  const COULDNT = 'Couldn’t load sharing details';
  const voting = (who: string) => screen.queryByLabelText(`Voting rights for ${who}`) as HTMLInputElement | null;
  const run = async () => {
    await go('Results');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^(Re-r|R)un Synthesis$/ })); });
    await flush();
  };
  const openWithCal = async () => {
    fake.listen = true; // v0.23.6: in an account what Sharing changed comes by the listener, as it always does
    await openPlan('account', { ...PLAN, factors: ['Cost', 'Risk'], meta: { completionTier: 1 }, comparisons: { criteria: { '0,1': 3 }, factors: { Cost: M, Risk: M } } });
    await go('Decisions');
    const people = ['ana', 'cal'].map((userId, i) => ({ userId, role: i ? 'editor' : 'owner', isVoting: true }));
    seedDoc(PATH, { ...readDoc(PATH)!, members: { ana: 'owner', cal: 'editor' }, collaborators: people, responses: { ...responses(), cal: createResponseDoc('cal') } });
    await flush();
    await openTile('Plan');
  };
  /** Sharing shows Cal, with a switch; Cal's Voting is turned off, and a run gives scores. */
  const turnsOffAndRuns = async () => {
    await go('Manage');
    await flush();
    expect(pageText()).not.toContain(COULDNT);
    expect(voting('cal')!.checked).toBe(true);
    await act(async () => { fireEvent.click(voting('cal')!); });
    await flush();
    expect(voting('cal')!.checked).toBe(false);
    await run();
    expect(pageText()).toContain('Global Priority Scores');
    expect(pageText()).not.toContain("Synthesis can't run yet");
  };

  it('a run, because a voter has not finished: their Voting switch is there, and once it is off a run gives scores', async () => {
    await openWithCal();
    await run();
    expect(pageText()).toContain('turn off their Voting on the Manage tab, under Sharing.');
    await turnsOffAndRuns();
  });

  it('a save: the same', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openWithCal();
    await go('Compare');
    vi.spyOn(FirestoreAdapter.prototype, 'saveComparisons').mockRejectedValueOnce(new Error('refused'));
    await rate(0);
    await wait(1700);
    await flush();
    await go('Results');
    expect(pageText()).toContain('Save failed. Your last change may not have been saved.');
    await turnsOffAndRuns();
  });
});

describe.each(STORES)('a comparison that names no item (%s)', (store) => {
  /** As v0.23.3 left it: three alternatives compared, then one of them removed. */
  const AFFECTED: Comparable = { ...PLAN, alternatives: ['Red', 'Blue'], comparisons: { factors: { Cost: M } }, meta: { status: 'open' } };

  it('is said, without a way to put it away, until the person next saves', async () => {
    await openPlan(store, AFFECTED);
    expect(notice()).toBe(1);
    const said = [...document.querySelectorAll('[role=status]')].find((n) => n.textContent!.startsWith(NOTICE))!;
    expect(said.textContent).toBe(`${NOTICE} This can happen if factors or alternatives were changed in a version of AHP before 0.23.4, or while someone was still using one. On the Compare tab, check your comparisons under Decision Factors and under each factor. Correct any that are wrong, and fill in any marked “Not set”. In a shared decision, each person checks their own. Then the synthesis needs to be run again.`);
    expect(said.querySelector('button')).toBeNull();
    expect([...document.querySelectorAll('.sf-notice--caution')].filter((n) => n.textContent!.startsWith('Part of'))).toEqual([]);
    await go('Compare');
    expect(notice()).toBe(1);
    await rate();
    await wait(1700);
    expect(notice()).toBe(0);
  });

  it('a list change in this version doesn’t hide it', async () => {
    await openPlan(store, AFFECTED);
    await addItem('alternative', 'Grey');
    await addItem('alternative', 'Pink');
    await flush();
    expect(notice()).toBe(1);
  });

  it('under a factor that is gone', async () => {
    await openPlan(store, { ...PLAN, comparisons: { factors: { Gone: { '0,1': 3 } } } });
    expect(notice()).toBe(1);
  });

  it('is never said of what was changed and compared in this version', async () => {
    await openPlan(store, { ...PLAN, comparisons: { criteria: M, factors: { Cost: M, Risk: M, Time: M } } });
    await removeNamed('Green');
    expect(notice()).toBe(0);
    await removeNamed('Risk');
    await dragNamed('Blue', -1);
    await flush();
    expect(notice()).toBe(0);
    await go('Compare');
    await rate();
    await wait(1700);
    await go('Decision');
    await removeNamed('Red');
    await addItem('alternative', 'Grey');
    await flush();
    expect(notice()).toBe(0);
  });

  it('an exported copy says it too', async () => {
    await openPlan(store, AFFECTED);
    const adapter = store === 'browser' ? new LocalStorageAdapter() : new FirestoreAdapter('ana');
    const uid = store === 'browser' ? 'user-local-1' : 'ana';
    const file = await exportModel(adapter, 'm1', 'ref');
    const bundle = buildBundleFromEnvelope(file, uid);
    await act(async () => { await adapter.createModelFromBundle('m2', { ...bundle, meta: { ...bundle.meta, title: 'Copy' } }); });
    await go('Compare');
    await rate();
    await wait(1700);
    expect(notice()).toBe(0); // so what is said below is said of the copy
    await go('Decisions');
    await flush();
    await openTile('Copy');
    expect(notice()).toBe(1);
  });
});

describe('the account: who is told', () => {
  const NAMELESS = { alternativeMatrices: { 'id-Cost': M } };
  const people = (whose: string, me: 'owner' | 'editor', present = true) => {
    const ids = me === 'owner' ? ['ana', 'cal'] : ['ben', 'ana', 'cal'];
    const all = Object.fromEntries(ids.map((uid) => [uid, { ...createResponseDoc(uid), ...(uid === whose ? NAMELESS : {}) }]));
    const collaborators = ids.map((userId, i) => ({ userId, role: i ? 'editor' : 'owner', isVoting: true }));
    seedDoc(PATH, { ...readDoc(PATH)!, collaborators: collaborators.filter((c) => present || c.userId !== whose), responses: all });
  };
  const opened = async (whose: string, me: 'owner' | 'editor', present = true) => {
    await openPlan('account', { ...PLAN, alternatives: ['Red', 'Blue'], comparisons: {}, as: me });
    await go('Decisions');
    people(whose, me, present);
    await flush();
    await openTile('Plan');
    return notice();
  };

  it.each<[string, string, 'owner' | 'editor', boolean, number]>([
    ['the person whose they are', 'ana', 'editor', true, 1], ['the owner, of a member’s', 'cal', 'owner', true, 1],
    ['no other member', 'cal', 'editor', true, 0], ['nobody, of someone who has left', 'cal', 'owner', false, 0],
  ])('%s', async (_who, whose, me, present, said) => {
    expect(await opened(whose, me, present)).toBe(said);
  });

  it('it goes when that member leaves while the decision is open, though the page still has their answers', async () => {
    fake.listen = true;
    expect(await opened('cal', 'owner')).toBe(1);
    const collaborators = (readDoc(PATH)!['collaborators'] as { userId: string }[]).filter((c) => c.userId !== 'cal');
    await act(async () => writeElsewhere(PATH, { collaborators }));
    await flush();
    expect(responses()['cal']!.alternativeMatrices).toEqual(NAMELESS.alternativeMatrices);
    expect(notice()).toBe(0);
  });

  it('it goes when that member saves', async () => {
    fake.listen = true;
    expect(await opened('cal', 'owner')).toBe(1);
    const itemOrder = { criteria: ['id-Cost', 'id-Risk', 'id-Time'], alternatives: ['id-Red', 'id-Blue'] };
    await act(async () => writeElsewhere(PATH, { responses: { ...responses(), cal: { ...responses()['cal']!, itemOrder, alternativeMatrices: { 'id-Cost': { '0,1': 5 } } } } }));
    await flush();
    expect(notice()).toBe(0);
  });
});
