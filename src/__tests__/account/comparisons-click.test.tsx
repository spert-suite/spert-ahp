// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.4: another person changes the list while this one is on Compare. A click that meets the change is kept, for the
 * two items it was made for; and an item added at the end leaves the matrix and the focus where they are.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { completed, fake, go, layer, openPlan, pageText, rate, shownByName, storedByName, storedResponse, wait } from './comparable';
import { flush, freshPage } from './harness';
import { readDoc, writeElsewhere } from '../fakes/fakeFirestore';
import type { ComparisonMap, ResponseDoc, StructuredItem } from '../../types/ahp';

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => { freshPage(); fake.listen = true; });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const PATH = 'spertahp_projects/m1';
const LISTS = { criteria: ['Cost', 'Risk', 'Time'], alternatives: ['Red', 'Blue', 'Green'] };
type Which = keyof typeof LISTS;
/** Where each list is compared, and the name its pairs are stored under. */
const WHERE: Record<Which, { page: string; name: string }> = {
  criteria: { page: 'Decision Factors', name: 'Factors' },
  alternatives: { page: 'Cost', name: 'Cost' },
};

const open = async (which: Which, answers: ComparisonMap) => {
  const comparisons = which === 'criteria' ? { criteria: answers } : { factors: { Cost: answers } };
  await openPlan('account', { id: 'm1', title: 'Plan', factors: LISTS.criteria, alternatives: LISTS.alternatives, comparisons, as: 'editor' });
  await go('Compare');
  await layer(WHERE[which].page);
};

const NEW: StructuredItem = { id: 'id-New', label: 'New', description: '' };
const CHANGES: Record<string, (l: StructuredItem[]) => StructuredItem[]> = {
  added: (l) => [...l, NEW],
  removed: (l) => l.slice(1),
  'taken away again': (l) => l.filter((x) => x.id !== NEW.id),
  dragged: (l) => [...l.slice(1), l[0]!],
  'added and another removed, in one step': (l) => [...l.slice(1), NEW],
};
/** What another person's page, on this version, writes for a change of the list. */
const elsewhere = (which: Which, change: string) => {
  const doc = readDoc(PATH)! as unknown as Record<Which, StructuredItem[]> & { structureVersion: number; responses: Record<string, ResponseDoc> };
  const ids = (l: StructuredItem[]) => l.map((x) => x.id);
  const ana = doc.responses['ana']!;
  const orderBefore = { criteria: ids(doc.criteria), alternatives: ids(doc.alternatives) };
  const responses = { ...doc.responses, ana: ana.itemOrder || ana.orderBefore ? ana : { ...ana, orderBefore } };
  writeElsewhere(PATH, { [which]: CHANGES[change]!(doc[which]), structureVersion: doc.structureVersion + 1, responses });
};
const arrives = async (which: Which, change: string) => { await act(async () => elsewhere(which, change)); await flush(); };

const bar = (nth: number) => screen.getAllByRole('button', { name: 'Set comparison to position -4' })[nth]!;
const slider = (nth: number) => [...document.querySelectorAll<HTMLInputElement>('main input[type=range]')][nth]!;
/** `answers` by name: a pair of the first list is the same two items whatever becomes of the list. */
const named = (which: Which, pairs: Record<string, number>) => {
  const item = (n: string) => LISTS[which][Number(n)]!;
  return Object.fromEntries(Object.entries(pairs).map(([k, v]) => [`${WHERE[which].name}: ${k.split(',').map(item).join('>')}`, v]));
};
const BOTH: Which[] = ['criteria', 'alternatives'];

describe.each(BOTH)('a click and another person’s change of the list, drawn together (%s)', (which) => {
  it.each(Object.keys(CHANGES).filter((c) => c !== 'taken away again').flatMap((change) => [[change, 3] as const, [change, undefined] as const]))('an item %s; the pair had %s', async (change, had) => {
    await open(which, { '0,1': 2, ...(had ? { '1,2': had } : {}) });
    await act(async () => {
      elsewhere(which, change);
      fireEvent.click(bar(2)); // the second item over the third
    });
    await flush();
    await wait(1700);
    expect(storedByName('account', 'm1')).toEqual(named(which, { '0,1': 2, '1,2': 5 }));
    const [, second, third] = LISTS[which];
    expect(shownByName()).toMatchObject({ [`${second}>${third}`]: 5 });
  });
});

describe.each(BOTH)('another person adds an item at the end (%s)', (which) => {
  it('the buttons and the slider with the focus stay, and the new item is there to compare', async () => {
    await open(which, { '0,1': 2 });
    const [button, focused] = [bar(2), slider(1)];
    act(() => focused.focus());
    expect(completed()).toBe('1/3');
    await arrives(which, 'added');
    expect(completed()).toBe('1/6');
    expect(button.isConnected).toBe(true);
    expect(document.activeElement).toBe(focused);
    await act(async () => { fireEvent.click(button); });
    await wait(1700);
    expect(storedByName('account', 'm1')).toEqual(named(which, { '0,1': 2, '1,2': 5 }));
  });

  it('what waits goes on waiting, and is saved with the new list as its order', async () => {
    await open(which, { '0,1': 2 });
    await rate(2);
    await arrives(which, 'added');
    expect(storedByName('account', 'm1')).toEqual(named(which, { '0,1': 2 }));
    await wait(1700);
    expect(storedByName('account', 'm1')).toEqual(named(which, { '0,1': 2, '1,2': 5 }));
    expect(storedResponse('account', 'm1').itemOrder![which].at(-1)).toBe('id-New');
  });

  it('then moves the first to the end, while a comparison waits: it is saved then, for its own two', async () => {
    await open(which, { '0,1': 2 });
    await rate(2);
    await arrives(which, 'added');
    const button = bar(2);
    await arrives(which, 'dragged');
    expect(button.isConnected).toBe(false);
    const want = named(which, { '0,1': 2, '1,2': 5 });
    expect(storedByName('account', 'm1')).toEqual(want);
    await wait(1700);
    expect(storedByName('account', 'm1')).toEqual(want);
    const [first, second, third] = LISTS[which];
    expect(shownByName()).toEqual({ [`${first}>${second}`]: 2, [`${second}>${third}`]: 5 });
  });

  it('and takes it away while a comparison with it waits: that one is saved for its own two, and is on no other pair', async () => {
    await open(which, { '0,1': 2 });
    await arrives(which, 'added');
    await rate(2); // the first over the new one
    await arrives(which, 'taken away again');
    const [first, second] = LISTS[which];
    expect(storedByName('account', 'm1')).toEqual({ ...named(which, { '0,1': 2 }), [`${WHERE[which].name}: ${first}>New`]: 5 });
    expect(shownByName()).toEqual({ [`${first}>${second}`]: 2 });
    expect(completed()).toBe('1/3');
  });

  it('and removes another in the same step: a new matrix, and what waited is saved', async () => {
    await open(which, { '0,1': 2 });
    await rate(2);
    const button = bar(2);
    await arrives(which, 'added and another removed, in one step');
    expect(button.isConnected).toBe(false);
    expect(storedByName('account', 'm1')).toEqual(named(which, { '0,1': 2, '1,2': 5 }));
  });

  it.each([['with nothing waiting', false], ['with a comparison waiting', true]])('the weights are for the items there are now, %s', async (_what, waiting) => {
    await open(which, { '0,1': 2, '0,2': 3, '1,2': 1 });
    if (waiting) await rate(2);
    expect(pageText()).toContain('Current Weights');
    await arrives(which, 'added');
    expect(pageText()).not.toContain('Current Weights'); // nothing connects the new item yet
  });
});
