// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.3, R2: the page's own copy moves first, so each change is built on the one before it, answered or not. Until
 * then a second quick change to factors or alternatives undid the first, and a title changed back offline stayed
 * changed. And a save that is refused leaves the page showing what is stored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { addItem, completed, factorField, fake, go, held, layer, openPlan, rate, removeItem, signOutAsks, stored, storedLabels, storedMeta, titleField, typeInto, wait, type Comparable, type HeldDecision } from './comparable';
import { emitAuth, flush, freshPage, h1, makeUser } from './harness';
import { answerWrites } from '../fakes/fakeFirestore';

/** The app's own callers do not await a refused title or factor (unchanged): the refusal surfaces as a rejection. */
const refusals: unknown[] = [];
const onRefusal = (e: unknown) => { refusals.push(e); };
vi.setConfig({ testTimeout: 30_000 }); // real pauses and sign-out waits, on a busy machine too
beforeEach(() => { freshPage(); refusals.length = 0; process.on('unhandledRejection', onRefusal); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); process.off('unhandledRejection', onRefusal); });

const PLAN: Comparable = { id: 'm1', title: 'Plan', factors: ['F1', 'F2', 'F3'] };
const answer = async () => { await act(async () => answerWrites()); await flush(); };

describe('two or three changes before the first is answered (an account)', () => {
  beforeEach(async () => {
    fake.listen = true;
    await openPlan('account', PLAN);
    fake.writes = 'late';
  });

  it('a rename, then × on another factor: both', async () => {
    await typeInto(factorField(1), 'Cost');
    await removeItem(2);
    expect(factorField(1).value).toBe('Cost');
    await answer();
    expect(storedLabels('account', 'm1')).toBe('Cost,F2 / A,B');
    expect(factorField(1).value).toBe('Cost');
  });

  it('a rename, a removal and an added alternative, with the title between them: all', async () => {
    await typeInto(factorField(1), 'Cost');
    await typeInto(titleField(), 'Plan 2');
    await removeItem(2);
    await typeInto(screen.getByLabelText('Goal'), 'Why');
    await addItem('alternative', 'C');
    await answer();
    expect(storedLabels('account', 'm1')).toBe('Cost,F2 / A,B,C');
    expect(storedMeta('account', 'm1')).toMatchObject({ title: 'Plan 2', goal: 'Why' });
    expect(h1()).toBe('Plan 2');
  });

  it('the title, the goal and a factor changed, then changed back: changed back', async () => {
    const goal = screen.getByLabelText('Goal');
    for (const [title, g, f] of [['Oops', 'Oops', 'Oops'], ['Plan', '', 'F1']] as const) {
      await typeInto(titleField(), title);
      await typeInto(goal, g);
      await typeInto(factorField(1), f);
    }
    expect(titleField().value).toBe('Plan');
    await answer();
    expect(storedMeta('account', 'm1')).toMatchObject({ title: 'Plan', goal: '' });
    expect(storedLabels('account', 'm1')).toBe('F1,F2,F3 / A,B');
    expect(titleField().value).toBe('Plan');
  });

  it('two results-visibility boxes: both', async () => {
    await go('Manage');
    const boxes = () => screen.getAllByRole('checkbox') as HTMLInputElement[];
    const before = boxes().map((b) => b.checked);
    const nth = ['showAggregatedToVoters', 'showOwnRankingsToVoters'].map((n) => boxes().findIndex((b) => b.name === n));
    for (const i of nth) await act(async () => { fireEvent.click(boxes()[i]!); });
    await answer();
    expect(storedMeta('account', 'm1').resultsVisibility).toEqual({ showAggregatedToVoters: !before[nth[0]!], showOwnRankingsToVoters: !before[nth[1]!] });
  });
});

describe('the browser’s storage: the same changes (never affected; a control)', () => {
  it('a rename, a removal, the title there and back', async () => {
    await openPlan('browser', PLAN);
    await typeInto(factorField(1), 'Cost');
    await removeItem(2);
    await typeInto(titleField(), 'Oops');
    await typeInto(titleField(), 'Plan');
    await flush();
    expect(storedLabels('browser', 'm1')).toBe('Cost,F2 / A,B');
    expect(storedMeta('browser', 'm1').title).toBe('Plan');
  });
});

describe('a refused save: the page shows what is stored', () => {
  it('an account: a viewer’s title, factor and comparison', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.listen = true;
    await openPlan('account', { ...PLAN, factors: ['F1', 'F2'], as: 'viewer' });
    await typeInto(titleField(), 'Viewer title');
    await typeInto(factorField(1), 'Viewer factor');
    await flush();
    expect(h1()).toBe('Plan');
    expect(titleField().value).toBe('Plan');
    expect(factorField(1).value).toBe('F1');
    await go('Compare');
    await rate();
    expect(completed()).toBe('1/1');
    await wait(1600);
    await flush();
    expect(completed()).toBe('0/1');
    expect(stored('account', 'm1').criteria).toEqual({});
  });

  it('the browser: storage full', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPlan('browser', { ...PLAN, factors: ['F1', 'F2'], comparisons: { factors: { F1: { '0,1': 3 } } } });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    await typeInto(titleField(), 'Not stored');
    await typeInto(factorField(1), 'Not stored');
    await addItem('alternative', 'Not stored');
    await flush();
    expect(h1()).toBe('Plan');
    expect(titleField().value).toBe('Plan');
    expect(factorField(1).value).toBe('F1');
    expect(screen.queryByLabelText('Alternative 3 label')).toBeNull();
    expect(refusals).toHaveLength(3);
    await go('Compare');
    await rate();
    await wait(1600);
    expect(completed()).toBe('0/1');
    expect(document.querySelector('main')!.textContent).not.toContain('Current Weights');
    await layer('F1'); // a changed one goes back to the stored value, left early
    await rate();
    await layer('Decision Factors');
    await layer('F1');
    expect((screen.getByRole('slider') as HTMLInputElement).value).toBe('-2'); // 3, as stored; 5 is -4
    expect(stored('browser', 'm1')).toEqual({ criteria: {}, factors: { F1: { '0,1': 3 } } });
    setItem.mockRestore();
    await go('Results');
    expect(document.querySelector('main')!.textContent).toContain('Save failed. Your last change may not have been saved.');
  });

  it('the browser: a title or a factor refused after a comparison was leaves what was said about the comparison', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const SAID = 'Save failed. Your last change may not have been saved.';
    await openPlan('browser', { ...PLAN, factors: ['F1', 'F2'] });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    await go('Compare');
    await rate();
    await go('Results');
    await flush();
    expect(document.querySelector('main')!.textContent).toContain(SAID);
    for (const field of [titleField, () => factorField(1)]) {
      await go('Decision');
      const before = field().value;
      await typeInto(field(), 'Not stored');
      await flush();
      expect(field().value).toBe(before);
      await go('Results');
      expect(document.querySelector('main')!.textContent).toContain(SAID);
    }
    expect(refusals).toHaveLength(2);
  });

  it('the browser: a save that stored a part before it was refused: the page shows what is stored, not what it had', async () => {
    await openPlan('browser', PLAN);
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === 'ahp/modelIndex') throw new DOMException('full', 'QuotaExceededError');
      real.call(this, k, v);
    });
    await typeInto(titleField(), 'Half stored');
    await flush();
    expect(refusals).toHaveLength(1);
    expect(storedMeta('browser', 'm1').title).toBe('Half stored');
    expect(h1()).toBe('Half stored');
  });

  it('the browser: a tier locked by a pair set in another tab', async () => {
    await openPlan('browser', PLAN);
    const key = 'ahp/models/m1/responses/user-local-1';
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), criteriaMatrix: { '0,1': 3 } }));
    const tier = (name: RegExp) => screen.getByRole('button', { name }).className.includes('border-blue-500');
    expect(tier(/^Complete/)).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Quick/ })); });
    await flush();
    expect([tier(/^Quick/), tier(/^Complete/)]).toEqual([false, true]);
    expect(storedMeta('browser', 'm1').completionTier).toBe(4);
  });
});

describe('sign-outs with changes the account has not answered: what is held, and what is said', () => {
  const rename = () => typeInto(factorField(1), 'Cost');
  const pair = async () => { await go('Compare'); await rate(); };
  const facts = (d: HeldDecision) => ({ title: d.meta.title, factors: d.structure.criteria.map((c) => c.label).join(), pair: d.responses['ana']!.criteriaMatrix });
  const EDITS: Record<string, [() => Promise<void>, ReturnType<typeof facts>]> = {
    'a waiting comparison': [pair, { title: 'Plan', factors: 'F1,F2,F3', pair: { '0,1': 5 } }],
    'one factor edit': [rename, { title: 'Plan', factors: 'Cost,F2,F3', pair: {} }],
    'two factor edits': [async () => { await rename(); await removeItem(2); }, { title: 'Plan', factors: 'Cost,F2', pair: {} }],
    'one factor edit and a waiting comparison': [async () => { await rename(); await pair(); }, { title: 'Plan', factors: 'Cost,F2,F3', pair: { '0,1': 5 } }],
    'two factor edits and a waiting comparison': [async () => { await rename(); await removeItem(2); await pair(); }, { title: 'Plan', factors: 'Cost,F2', pair: { '0,1': 5 } }],
    'the title changed, then changed back': [async () => { await typeInto(titleField(), 'Oops'); await typeInto(titleField(), 'Plan'); }, { title: 'Plan', factors: 'F1,F2,F3', pair: {} }],
  };
  const KINDS: Record<string, [() => Promise<void>, RegExp | null]> = {
    'by choice, then Keep': [async () => {
      const q = await signOutAsks();
      expect(q?.textContent).toContain("Some changes haven't reached your account yet.");
      expect(q?.textContent).not.toContain("weren't saved");
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Keep them in this browser and sign out' })); });
    }, null],
    'a session ended elsewhere': [async () => { await act(async () => emitAuth(null)); }, /Changes made in this tab that hadn't reached your account are kept in this browser for you\.Got it$/],
    'a change of person': [async () => { await act(async () => emitAuth(makeUser('ben'))); }, null],
  };
  for (const [kind, [end, says]] of Object.entries(KINDS)) {
    it.each(Object.keys(EDITS))(`${kind}: %s`, async (name) => {
      const [edit, expected] = EDITS[name]!;
      await openPlan('account', PLAN);
      fake.writes = 'hang';
      await edit();
      await end();
      await flush();
      expect(Object.keys(held())).toEqual(['m1']);
      expect(facts(held()['m1']!)).toEqual(expected);
      const notice = document.querySelector('[data-account-notice]:not([data-account-notice="candidates"])');
      if (says) expect(notice?.textContent).toMatch(says);
      else expect(notice).toBeNull();
      expect(document.body.textContent).not.toContain("Some changes in this tab weren't saved.");
    });
  }
});

