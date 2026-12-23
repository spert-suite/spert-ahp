// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.4, R1, R2 and R3: a comparison stays with its own two items when the list of factors or alternatives changes,
 * for everyone, in either storage. Until then it was stored and read by place, so removing or moving an item gave each
 * answer to whichever two items stood there next. Comparisons are named here by their items (`byName`, comparable.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { STORES, addItem, byName, dragNamed, factorField, fake, go, held, layer, openPlan, pageText, rate, removeNamed, shownByName, signOutAsks, storedByName, storedLabels, storedMeta, storedResponse, typeInto, wait, type Comparable } from './comparable';
import { emitAuth, flush, freshPage, makeUser } from './harness';
import { answerWrites, readDoc, seedDoc, writeElsewhere } from '../fakes/fakeFirestore';
import { authState, resetAuth } from '../fakes/fakeAuth';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { bundleForUpload, readBrowserBundle } from '../../account/upload';
import { exportModel } from '../../storage/exportModel';
import { buildBundleFromEnvelope } from '../../storage/importModel';
import { createResponseDoc } from '../../core/models/AHPModel';
import type { AHPExportEnvelope, ResponseDoc, StructureDoc } from '../../types/ahp';

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => { freshPage(); vi.spyOn(window, 'confirm').mockReturnValue(true); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Red over Blue 9, Red over Green 5, Green over Blue 9, for Cost; the same shape for the three factors. */
const M = { '0,1': 9, '0,2': 5, '1,2': 1 / 9 };
const PLAN: Comparable = {
  id: 'm1', title: 'Plan', factors: ['Cost', 'Risk', 'Time'], alternatives: ['Red', 'Blue', 'Green'],
  comparisons: { criteria: M, factors: { Cost: M, Risk: { '0,1': 3 } } },
};
const COST = { 'Cost: Red>Blue': 9, 'Cost: Red>Green': 5, 'Cost: Green>Blue': 9 };
const FACTORS = { 'Factors: Cost>Risk': 9, 'Factors: Cost>Time': 5, 'Factors: Time>Risk': 9 };
const ALL = { ...COST, ...FACTORS, 'Risk: Red>Blue': 3 };
const PATH = 'spertahp_projects/m1';
const version = () => (JSON.parse(localStorage.getItem('ahp/models/m1/structure')!) as StructureDoc).structureVersion;
const run = async (name = 'Run Synthesis') => {
  await go('Results');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
  await flush();
};

describe.each(STORES)('a change of the list (%s)', (store) => {
  const changes: Record<string, { make: () => Promise<void>; list: string; shown: Record<string, number> }> = {
    'an alternative is removed': { make: () => removeNamed('Red'), list: 'Cost,Risk,Time / Blue,Green', shown: { 'Green>Blue': 9 } },
    'an alternative is dragged': { make: () => dragNamed('Green', -2), list: 'Cost,Risk,Time / Green,Red,Blue', shown: { 'Red>Blue': 9, 'Red>Green': 5, 'Green>Blue': 9 } },
    'an alternative is added': { make: () => addItem('alternative', 'Grey'), list: 'Cost,Risk,Time / Red,Blue,Green,Grey', shown: { 'Red>Blue': 9, 'Red>Green': 5, 'Green>Blue': 9 } },
  };
  it.each(Object.keys(changes))('%s: every answer is still between its own two', async (what) => {
    const { make, list, shown } = changes[what]!;
    await openPlan(store, PLAN);
    await make();
    await flush();
    expect(storedLabels(store, 'm1')).toBe(list);
    expect(storedByName(store, 'm1')).toEqual(ALL);
    await go('Compare');
    await layer('Cost');
    expect(shownByName()).toEqual(shown);
  });

  it('a factor is dragged, then another removed', async () => {
    await openPlan(store, PLAN);
    await dragNamed('Time', -2);
    await removeNamed('Cost');
    await flush();
    expect(storedLabels(store, 'm1')).toBe('Time,Risk / Red,Blue,Green');
    expect(storedByName(store, 'm1')).toEqual(ALL);
    await go('Compare');
    expect(shownByName()).toEqual({ 'Time>Risk': 9 });
    await layer('Risk');
    expect(shownByName()).toEqual({ 'Red>Blue': 3 });
  });

  it('a run counts each answer for its own two, and says what it said when only the places changed', async () => {
    await openPlan(store, { ...PLAN, comparisons: { criteria: M, factors: { Cost: M, Risk: M, Time: M } } });
    await run();
    expect(pageText()).toMatch(/1\.Red71\.1%2\.Green24\.3%3\.Blue4\.6%/);
    await go('Decision');
    await dragNamed('Green', -1);
    await run('Re-run Synthesis');
    expect(storedLabels(store, 'm1')).toBe('Cost,Risk,Time / Red,Green,Blue');
    expect(pageText()).toMatch(/1\.Red71\.1%2\.Green24\.3%3\.Blue4\.6%/);
    await go('Decision');
    await removeNamed('Red');
    await run('Run Synthesis');
    expect(pageText()).toMatch(/1\.Green90\.0%2\.Blue10\.0%/);
    expect(storedMeta(store, 'm1').synthesisStatus).toBe('current');
  });

  it('an item that comes back under its own id has its answers again', async () => {
    await openPlan(store, PLAN);
    const adapter = store === 'browser' ? new LocalStorageAdapter() : new FirestoreAdapter('ana');
    const list = (await adapter.getStructure('m1'))!;
    await adapter.updateStructure('m1', { ...list, alternatives: list.alternatives.slice(1), structureVersion: 2 });
    await adapter.saveComparisons('m1', store === 'browser' ? 'user-local-1' : 'ana', 'id-Cost', { '0,1': 4 });
    await adapter.updateStructure('m1', { ...list, structureVersion: 3 });
    expect(storedByName(store, 'm1')).toEqual({ ...FACTORS, 'Cost: Red>Blue': 9, 'Cost: Red>Green': 5, 'Cost: Blue>Green': 4, 'Risk: Red>Blue': 3 });
  });

  it('gives an order to who has answers and none, and touches no answer and no save time', async () => {
    await openPlan(store, PLAN);
    const before = storedResponse(store, 'm1');
    await addItem('alternative', 'Grey');
    await flush();
    const order = { criteria: ['id-Cost', 'id-Risk', 'id-Time'], alternatives: ['id-Red', 'id-Blue', 'id-Green'] };
    expect(storedResponse(store, 'm1')).toEqual({ ...before, orderBefore: order });
    await addItem('alternative', 'Pink');
    await flush();
    expect(storedResponse(store, 'm1')).toEqual({ ...before, orderBefore: order });
  });

  it('gives none to who has no answers', async () => {
    await openPlan(store, { ...PLAN, comparisons: {} });
    await removeNamed('Red');
    await flush();
    expect(storedResponse(store, 'm1')).not.toHaveProperty('orderBefore');
  });

  it('a new name raises no version and moves no answer; an add, a removal and a drag raise it by one', async () => {
    await openPlan(store, PLAN);
    const now = () => (store === 'browser' ? version() : (readDoc(PATH)!['structureVersion'] as number));
    await typeInto(factorField(1), 'Price');
    await flush();
    expect([storedLabels(store, 'm1'), now()]).toEqual(['Price,Risk,Time / Red,Blue,Green', 1]);
    expect(storedByName(store, 'm1')).toEqual(ALL);
    await addItem('alternative', 'Grey');
    await flush();
    expect(now()).toBe(2);
    await removeNamed('Blue');
    await flush();
    expect(now()).toBe(3);
    await dragNamed('Green', -1);
    await flush();
    expect(now()).toBe(4);
  });

  it('the tier stays locked when every factor that was compared has gone', async () => {
    await openPlan(store, { ...PLAN, factors: ['Cost', 'Risk'], comparisons: { criteria: { '0,1': 9 } } });
    const locked = () => pageText().includes('locked');
    const before = locked();
    await removeNamed('Cost');
    await removeNamed('Risk');
    await flush();
    expect([before, locked()]).toEqual([true, true]);
  });

  it('an answer set, then a change of the list before its pause is over: it stays with the two it was set for', async () => {
    await openPlan(store, { ...PLAN, comparisons: {} });
    await go('Compare');
    await layer('Cost');
    await rate(2); // Blue over Green, 5
    await go('Decision');
    await removeNamed('Red');
    await go('Compare');
    await wait(1700);
    expect(storedByName(store, 'm1')).toEqual({ 'Cost: Blue>Green': 5 });
    await layer('Cost');
    expect(shownByName()).toEqual({ 'Blue>Green': 5 });
  });

  it('a second answer after the change joins the first by name', async () => {
    await openPlan(store, PLAN);
    await dragNamed('Green', -2); // Green, Red, Blue
    await go('Compare');
    await layer('Risk');
    await rate(0);
    await wait(1700);
    expect(storedByName(store, 'm1')).toEqual({ ...ALL, 'Risk: Green>Red': 5 });
    expect(storedResponse(store, 'm1')).not.toHaveProperty('orderBefore');
    expect(storedResponse(store, 'm1').itemOrder!.alternatives).toEqual(['id-Green', 'id-Red', 'id-Blue']);
  });

  it('a file has the answers in its own list’s order, and the copy made from it keeps them through a change', async () => {
    await openPlan(store, PLAN);
    await removeNamed('Red');
    await flush();
    const adapter = store === 'browser' ? new LocalStorageAdapter() : new FirestoreAdapter('ana');
    const envelope = JSON.parse(JSON.stringify(await exportModel(adapter, 'm1', 'ws'))) as AHPExportEnvelope;
    const [response] = Object.values(envelope.responses);
    expect(response).not.toHaveProperty('orderBefore');
    expect(response).not.toHaveProperty('itemOrder');
    expect(response!.alternativeMatrices).toEqual({ 'id-Cost': { '0,1': 1 / 9 }, 'id-Risk': {} });

    const copy = buildBundleFromEnvelope(envelope, 'user-local-1');
    const local = new LocalStorageAdapter();
    await local.createModelFromBundle('copy', copy);
    const list = (await local.getStructure('copy'))!;
    await local.updateStructure('copy', { ...list, alternatives: [...list.alternatives].reverse(), structureVersion: 9 });
    expect(storedByName('browser', 'copy')).toEqual({ ...FACTORS, 'Cost: Green>Blue': 9 });
  });
});

describe('a change of the list that is refused: the page has the list and the answers from before it', () => {
  // The Decision page says nothing of a refused list change (nor did v0.23.3): the refusal reaches the browser's log.
  const refusals: unknown[] = [];
  const onRefusal = (e: unknown) => { refusals.push(e); };
  beforeEach(() => { refusals.length = 0; process.on('unhandledRejection', onRefusal); });
  afterEach(() => { process.off('unhandledRejection', onRefusal); });
  const asBefore = async (store: 'browser' | 'account') => {
    expect(refusals).toHaveLength(1);
    expect(storedLabels(store, 'm1')).toBe('Cost,Risk,Time / Red,Blue,Green');
    expect(storedByName(store, 'm1')).toEqual(ALL);
    expect([...document.querySelectorAll<HTMLInputElement>('input[name=itemLabel]')].map((f) => f.value).join()).toBe('Cost,Risk,Time,Red,Blue,Green');
    await go('Compare');
    await layer('Cost');
    expect(shownByName()).toEqual({ 'Red>Blue': 9, 'Red>Green': 5, 'Green>Blue': 9 });
  };

  it('the account', async () => {
    fake.listen = true;
    await openPlan('account', { ...PLAN, as: 'editor' });
    seedDoc(PATH, { ...readDoc(PATH)!, members: { ben: 'owner', ana: 'viewer' } }); // the page has not heard of it yet
    await removeNamed('Red');
    await flush();
    await asBefore('account');
  });

  it.each(['/responses/', '/structure'])('this browser, full at its write of %s', async (at) => {
    await openPlan('browser', PLAN);
    const real = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.includes(at)) throw new DOMException('full', 'QuotaExceededError');
      real.call(this, k, v);
    });
    await removeNamed('Red');
    await flush();
    full.mockRestore();
    await asBefore('browser');
  });
});

it('a list change this browser refuses: the page has the answers as they are stored, another tab’s too', async () => {
  const quiet = () => {};
  process.on('unhandledRejection', quiet);
  await openPlan('browser', PLAN);
  const at = Object.keys(localStorage).find((k) => k.includes('/m1/responses/'))!;
  const stored = JSON.parse(localStorage.getItem(at)!) as ResponseDoc;
  stored.alternativeMatrices['id-Cost']!['0,2'] = 7; // Red over Green, in another tab
  localStorage.setItem(at, JSON.stringify(stored));
  const real = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
    if (k.includes('/structure')) throw new DOMException('full', 'QuotaExceededError');
    real.call(this, k, v);
  });
  await removeNamed('Blue');
  await flush();
  full.mockRestore();
  process.off('unhandledRejection', quiet);
  await go('Compare');
  await layer('Cost');
  expect(shownByName()).toEqual({ 'Red>Blue': 9, 'Red>Green': 7, 'Green>Blue': 9 });
});

describe('the account: other people', () => {
  /** Ben owns Plan; ana may edit. Both have answered. */
  const shared = async () => {
    await openPlan('account', { ...PLAN, as: 'editor' });
    const doc = readDoc(PATH)!;
    const responses = doc['responses'] as Record<string, object>;
    const gone = { ...createResponseDoc('eve'), alternativeMatrices: { 'id-Cost': M }, lastModifiedAt: 5 };
    seedDoc(PATH, { ...doc, responses: { ...responses, ben: { ...responses['ben'], alternativeMatrices: { 'id-Cost': M }, lastModifiedAt: 6 }, eve: gone } });
  };

  it('one person’s change keeps everyone’s, also of who has left, and rewrites no one’s answers', async () => {
    await shared();
    const before = structuredClone(readDoc(PATH)!['responses']) as Record<string, object>;
    await removeNamed('Red');
    await flush();
    for (const uid of ['ana', 'ben', 'eve']) {
      expect(storedByName('account', 'm1', uid), uid).toMatchObject(COST);
      const { orderBefore, ...rest } = storedResponse('account', 'm1', uid);
      expect(orderBefore!.alternatives, uid).toEqual(['id-Red', 'id-Blue', 'id-Green']);
      expect(rest, uid).toEqual(before[uid]);
    }
  });

  it('a change made elsewhere: the page shows each answer between its own two at once', async () => {
    fake.listen = true;
    await openPlan('account', { ...PLAN, as: 'editor' });
    await go('Compare');
    await layer('Cost');
    const doc = readDoc(PATH)!;
    const responses = doc['responses'] as Record<string, object>;
    const alternatives = doc['alternatives'] as { id: string }[];
    const orderBefore = { criteria: ['id-Cost', 'id-Risk', 'id-Time'], alternatives: alternatives.map((a) => a.id) };
    await act(async () => writeElsewhere(PATH, { alternatives: [...alternatives].reverse(), structureVersion: 2, responses: { ...responses, ana: { ...responses['ana'], orderBefore } } }));
    await flush();
    expect(shownByName()).toEqual({ 'Red>Blue': 9, 'Red>Green': 5, 'Green>Blue': 9 });
    await rate(0); // now Green against Blue
    await wait(1700);
    expect(storedByName('account', 'm1')).toEqual({ ...ALL, 'Cost: Green>Blue': 5 });
  });
});

describe('the account: another person changes the list while a comparison waits out its pause', () => {
  /** As a list change made on this version does it: the list turned round, and the list before it on ana's answers. */
  const turnedRound = async (which: 'criteria' | 'alternatives') => {
    const doc = readDoc(PATH)!;
    const responses = doc['responses'] as Record<string, object>;
    const ids = (k: string) => (doc[k] as { id: string }[]).map((x) => x.id);
    const orderBefore = { criteria: ids('criteria'), alternatives: ids('alternatives') };
    await act(async () => writeElsewhere(PATH, { [which]: [...(doc[which] as object[])].reverse(), structureVersion: 2, responses: { ...responses, ana: { ...responses['ana'], orderBefore } } }));
    await flush();
  };

  it('only a new name: the matrix stays as it is, with what waits in it', async () => {
    fake.listen = true;
    await openPlan('account', { ...PLAN, as: 'editor' });
    await go('Compare');
    await layer('Risk');
    await rate(2); // Blue over Green
    const scale = screen.getAllByRole('button', { name: 'Set comparison to position -4' })[2]!;
    const named = (readDoc(PATH)!['alternatives'] as { id: string }[]).map((x) => (x.id === 'id-Red' ? { ...x, label: 'Rouge' } : x));
    await act(async () => writeElsewhere(PATH, { alternatives: named, structureVersion: 2 }));
    await flush();
    expect(pageText()).toContain('Rouge');
    expect(scale.isConnected).toBe(true); // a new matrix would take the place, and the focus, from under the person
    expect(storedByName('account', 'm1')).toEqual(ALL);
    await wait(1700);
    expect(storedByName('account', 'm1')).toEqual({ ...ALL, 'Risk: Blue>Green': 5 });
  });

  it('its own list: it is saved at once, for the two it was set for, and the page shows it between them', async () => {
    fake.listen = true;
    await openPlan('account', { ...PLAN, as: 'editor' });
    await go('Compare');
    await layer('Risk');
    await rate(2); // Blue over Green
    await turnedRound('alternatives');
    expect(storedByName('account', 'm1')).toEqual({ ...ALL, 'Risk: Blue>Green': 5 });
    expect(shownByName()).toEqual({ 'Red>Blue': 3, 'Blue>Green': 5 });
    await wait(1700);
    expect(storedByName('account', 'm1')).toEqual({ ...ALL, 'Risk: Blue>Green': 5 });
  });

  it('Decision Factors, waiting under a chosen factor, the same', async () => {
    fake.listen = true;
    await openPlan('account', { ...PLAN, as: 'editor', comparisons: { factors: { Cost: M } } });
    await go('Compare');
    await rate(1); // Cost over Time
    await layer('Cost');
    await turnedRound('criteria');
    expect(storedByName('account', 'm1')).toEqual({ ...COST, 'Factors: Cost>Time': 5 });
    await layer('Decision Factors');
    expect(shownByName()).toEqual({ 'Cost>Time': 5 });
  });

  it('the other list: the matrix goes on, and its comparison is saved when the pause is over', async () => {
    fake.listen = true;
    await openPlan('account', { ...PLAN, as: 'editor' });
    await go('Compare');
    await layer('Risk');
    await rate(2);
    await turnedRound('criteria');
    expect(storedByName('account', 'm1')).toEqual(ALL);
    await wait(1700);
    expect(storedByName('account', 'm1')).toEqual({ ...ALL, 'Risk: Blue>Green': 5 });
  });
});

describe('the account: list changes and comparisons that start together', () => {
  const list = (alternatives: string[], structureVersion: number): StructureDoc => {
    const item = (label: string) => ({ id: `id-${label}`, label, description: '' });
    return { criteria: ['Cost', 'Risk', 'Time'].map(item), alternatives: alternatives.map(item), structureVersion };
  };
  const seen = (alternatives: string[]) => ({ criteria: ['id-Cost', 'id-Risk', 'id-Time'], alternatives: alternatives.map((a) => `id-${a}`) });
  const cloud = async (d: Comparable = { ...PLAN, comparisons: { factors: { Cost: { '0,1': 9 } } } }) => {
    resetAuth();
    authState.currentUser = makeUser('ana');
    fake.authUid = 'ana';
    const { seedComparable } = await import('./comparable');
    await seedComparable('account', d);
    fake.log = [];
    return new FirestoreAdapter('ana');
  };
  const RBG = ['Red', 'Blue', 'Green'];
  const RED_BLUE = { 'Cost: Red>Blue': 9 };

  it('a comparison, then a list change, then a comparison in the new list: one write, each between its own two', async () => {
    const a = await cloud();
    await Promise.all([
      a.saveComparisons('m1', 'ana', 'id-Cost', { '1,2': 4 }, seen(RBG)),
      a.updateStructure('m1', list(['Green', 'Red', 'Blue'], 2)),
      a.saveComparisons('m1', 'ana', 'id-Cost', { '0,1': 3 }, seen(['Green', 'Red', 'Blue'])),
    ]);
    expect(storedByName('account', 'm1')).toEqual({ ...RED_BLUE, 'Cost: Blue>Green': 4, 'Cost: Green>Red': 3 });
    expect(storedLabels('account', 'm1')).toBe('Cost,Risk,Time / Green,Red,Blue');
    expect(fake.log).toEqual([`update ${PATH}`]);
  });

  it('a list change, then a comparison set in the list before it', async () => {
    const a = await cloud();
    await Promise.all([a.updateStructure('m1', list(['Blue', 'Green'], 2)), a.saveComparisons('m1', 'ana', 'id-Cost', { '0,2': 7 }, seen(RBG))]);
    expect(storedByName('account', 'm1')).toEqual({ ...RED_BLUE, 'Cost: Red>Green': 7 });
    expect(fake.log).toEqual([`update ${PATH}`]);
  });

  it('two list changes one after the other: the last list, and the first list as the order', async () => {
    const a = await cloud();
    await Promise.all([a.updateStructure('m1', list(['Blue', 'Green'], 2)), a.updateStructure('m1', list(['Green', 'Blue'], 3))]);
    expect(storedLabels('account', 'm1')).toBe('Cost,Risk,Time / Green,Blue');
    expect(storedByName('account', 'm1')).toEqual(RED_BLUE);
    expect(readDoc(PATH)!['structureVersion']).toBe(3);
  });

  it('one still unanswered when the next starts: the next reads it', async () => {
    const a = await cloud();
    fake.writes = 'late';
    void a.updateStructure('m1', list(['Green', 'Red', 'Blue'], 2));
    await wait(20);
    void a.saveComparisons('m1', 'ana', 'id-Cost', { '0,1': 3 }, seen(['Green', 'Red', 'Blue']));
    await wait(20);
    void a.updateStructure('m1', list(['Blue', 'Green'], 3));
    await wait(20);
    expect(storedByName('account', 'm1')).toEqual({ ...RED_BLUE, 'Cost: Green>Red': 3 });
    answerWrites();
  });

  it('a list change, then a comparison of someone who had no order: both are kept', async () => {
    const a = await cloud();
    await Promise.all([a.updateStructure('m1', list(['Blue', 'Green'], 2)), a.saveComparisons('m1', 'ana', 'id-Cost', { '0,1': 7 }, seen(['Blue', 'Green']))]);
    expect(storedByName('account', 'm1')).toEqual({ ...RED_BLUE, 'Cost: Blue>Green': 7 });
    expect(storedLabels('account', 'm1')).toBe('Cost,Risk,Time / Blue,Green');
  });

  it('a list change writes no one’s answers: what someone saved meanwhile stays, and has its order', async () => {
    const a = await cloud();
    fake.cached = readDoc(PATH)!; // this tab's copy, from before the save below
    const doc = readDoc(PATH)!;
    const { ana } = doc['responses'] as Record<string, object>;
    seedDoc(PATH, { ...doc, responses: { ana: { ...ana, alternativeMatrices: { 'id-Cost': { '0,1': 9, '0,2': 5 } } } } });
    await a.updateStructure('m1', list(['Blue', 'Green', 'Red'], 2));
    expect(storedByName('account', 'm1')).toEqual({ ...RED_BLUE, 'Cost: Red>Green': 5 });
  });

  it('a list change in a tab that has no copy of the decision asks the server for it', async () => {
    const a = await cloud();
    fake.cached = null;
    await a.updateStructure('m1', list(['Blue', 'Green', 'Red'], 2));
    expect(storedByName('account', 'm1')).toEqual(RED_BLUE);
  });

  it('a list change, then a comparison that doesn’t say its list: it is read in the changed one', async () => {
    const a = await cloud();
    await Promise.all([a.updateStructure('m1', list(['Green', 'Red', 'Blue'], 2)), a.saveComparisons('m1', 'ana', 'id-Cost', { '0,1': 7 })]);
    expect(storedByName('account', 'm1')).toEqual({ ...RED_BLUE, 'Cost: Green>Red': 7 });
  });

  it('a new name gives the order too: a tab at an earlier version can then move the list, and no answer moves', async () => {
    const a = await cloud();
    const named = list(RBG, 1);
    await a.updateStructure('m1', { ...named, alternatives: named.alternatives.map((x) => (x.id === 'id-Red' ? { ...x, label: 'Rouge' } : x)) });
    const { criteria, alternatives, structureVersion } = list(['Green', 'Blue', 'Red'], 2); // as v0.23.3 writes it: the list alone
    seedDoc(PATH, { ...readDoc(PATH)!, criteria, alternatives, structureVersion });
    expect(storedByName('account', 'm1')).toEqual(RED_BLUE);
  });

  it('a save of who has no response is refused alone; a list change beside it is made', async () => {
    const a = await cloud();
    const change = a.updateStructure('m1', list(['Blue', 'Green'], 2));
    const refused = a.saveComparisons('m1', 'nobody', 'id-Cost', { '0,1': 3 }, seen(['Blue', 'Green']));
    await expect(refused).rejects.toThrow('not found');
    await change;
    expect(storedLabels('account', 'm1')).toBe('Cost,Risk,Time / Blue,Green');
  });

  it('a list change takes no part in the wait for the server: offline it is on its way at once', async () => {
    const a = await cloud();
    fake.offline = true;
    fake.writes = 'late';
    void a.updateStructure('m1', list(['Blue', 'Green'], 2));
    await wait(20);
    expect(storedLabels('account', 'm1')).toBe('Cost,Risk,Time / Blue,Green');
    expect(storedByName('account', 'm1')).toEqual(RED_BLUE);
    answerWrites();
  });
});

describe('the account: changes held when a session ends', () => {
  const endedElsewhere = async () => { authState.currentUser = null; await act(async () => emitAuth(null)); await flush(); };

  it('a list change, then a comparison, neither answered: the held copy has each between its own two', async () => {
    await openPlan('account', PLAN);
    fake.writes = 'hang';
    await dragNamed('Green', -2);
    await go('Compare');
    await layer('Risk');
    await rate(0); // Green over Red
    await endedElsewhere();
    const copy = held()['m1']!;
    expect((copy.structure as unknown as StructureDoc).alternatives.map((i) => i.label)).toEqual(['Green', 'Red', 'Blue']);
    expect(byName(copy.responses['ana']!, copy.structure as unknown as StructureDoc)).toEqual({ ...ALL, 'Risk: Green>Red': 5 });
  });

  it('a comparison, then a list change', async () => {
    await openPlan('account', PLAN);
    fake.writes = 'hang';
    await go('Compare');
    await layer('Risk');
    await rate(2); // Blue over Green
    await go('Decision');
    await removeNamed('Red');
    await endedElsewhere();
    const copy = held()['m1']!;
    expect(byName(copy.responses['ana']!, copy.structure as unknown as StructureDoc)).toEqual({ ...ALL, 'Risk: Blue>Green': 5 });
  });

  it('a sign-out by choice right after both: they are in the account, and nothing is asked', async () => {
    await openPlan('account', PLAN);
    await removeNamed('Red');
    await go('Compare');
    await layer('Risk');
    await rate(0); // Blue over Green
    expect((await signOutAsks())?.getAttribute('aria-label') ?? null).toBeNull();
    expect(storedByName('account', 'm1')).toEqual({ ...ALL, 'Risk: Blue>Green': 5 });
  });
});

describe('adding a browser decision to the account', () => {
  it('takes the orders with the answers', async () => {
    await openPlan('browser', PLAN);
    await removeNamed('Red');
    await flush();
    const bundle = bundleForUpload((await readBrowserBundle('m1'))!, ['user-local-1'], 'ana');
    expect(byName(bundle.responses['ana']!, bundle.structure)).toEqual(ALL);
    expect(bundle.responses['ana']!.orderBefore!.alternatives).toEqual(['id-Red', 'id-Blue', 'id-Green']);
  });
});
