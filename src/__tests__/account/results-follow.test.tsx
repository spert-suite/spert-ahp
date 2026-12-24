// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.4, R4: scores are shown only beside the items they were worked out for. Until then they were shown by place, so
 * after an item was removed or dragged they stood beside another one's name.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { STORES, addItem, dragNamed, fake, factorField, go, layer, mountAt, openPlan, pageText, rate, removeNamed, seedComparable, storedMeta, typeInto, wait, type Comparable, type Store } from './comparable';
import { flush as pageFlush, freshPage, openTile } from './harness';
import { readDoc, seedDoc, writeElsewhere } from '../fakes/fakeFirestore';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { serializeSynthesisForFirestore } from '../../storage/firestoreSynthesisCodec';
import { computeSynthesis } from '../../hooks/synthesisPipeline';
import type { ResponseDoc, StorageAdapter, SynthesisBundle } from '../../types/ahp';

vi.setConfig({ testTimeout: 30_000 });
/** The id of older results is made off the page, so a flush waits for every one under way. */
const { digest } = crypto.subtle;
const hashes: Promise<unknown>[] = [];
const flush = async () => { await pageFlush(); await act(async () => { await Promise.all(hashes.splice(0)); }); await pageFlush(); };
beforeEach(() => {
  vi.spyOn(crypto.subtle, 'digest').mockImplementation((...a) => { const made = digest.apply(crypto.subtle, a); hashes.push(made); return made; });
});
beforeEach(() => { freshPage(); vi.spyOn(window, 'confirm').mockReturnValue(true); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const PATH = 'spertahp_projects/m1';
/** Red over Blue 9, Red over Green 5, Green over Blue 9: Red 71.1, Green 24.3, Blue 4.6. */
const M = { '0,1': 9, '0,2': 5, '1,2': 1 / 9 };
const PLAN: Comparable = {
  id: 'm1', title: 'Plan', factors: ['Cost', 'Risk'], alternatives: ['Red', 'Blue', 'Green'],
  comparisons: { criteria: { '0,1': 3 }, factors: { Cost: M, Risk: M } },
};
const RESULTS = { Red: '71.1%', Green: '24.3%', Blue: '4.6%' };
const MAY_NOT = "These results may no longer match this decision, so they aren't shown.";
const RUN_IT = `${MAY_NOT} Run the synthesis to see up-to-date results.`;
const OWNER_CAN = `${MAY_NOT} The owner of this decision can run the synthesis again.`;
const NONE = 'No synthesis results yet.';

const body = () => document.querySelector('main .sf-below')!.textContent!;
const click = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await flush(); };
/** The scores under a heading on the page, by name; null when it is not there. */
function scores(heading: string, nth = 0): Record<string, string> | null {
  const h = [...document.querySelectorAll('main h3, main h4')].filter((x) => x.textContent === heading)[nth];
  if (!h) return null;
  return Object.fromEntries([...h.parentElement!.querySelectorAll('li')].map((li) => [...li.querySelectorAll('span')].slice(1).map((s) => s.textContent!)));
}
const shown = () => scores('Global Priority Scores');

/** Results worked out from what is stored now, published; `named` false: as v0.23.3 stores them, naming no items. */
async function publish(store: Store, named: boolean): Promise<{ id: string; bundle: SynthesisBundle }> {
  const adapter = store === 'browser' ? new LocalStorageAdapter() : new FirestoreAdapter('ana');
  const { meta, structure } = (await adapter.getModel('m1'))!;
  const { synthesisId: id, bundle } = await computeSynthesis({ modelId: 'm1', structure, model: meta, storage: adapter });
  expect(bundle.summary.itemOrder).toEqual({ criteria: ['id-Cost', 'id-Risk'], alternatives: ['id-Red', 'id-Blue', 'id-Green'] });
  if (!named) delete bundle.summary.itemOrder;
  if (store === 'browser') {
    await adapter.saveSynthesis('m1', id, bundle);
    await adapter.updateModel('m1', { publishedSynthesisId: id, synthesisStatus: 'current' });
  } else {
    seedDoc(PATH, { ...readDoc(PATH)!, synthesis: serializeSynthesisForFirestore(id, bundle), publishedSynthesisId: id, synthesisStatus: 'current' });
  }
  return { id, bundle };
}
/** Opens Plan with results published before it was opened. */
async function openWithResults(store: Store, named: boolean, plan: Comparable = PLAN): Promise<void> {
  await seedComparable(store, plan);
  await mountAt(store);
  await publish(store, named);
  await openTile('Plan');
}
const OWN = { browser: 'user-local-1', account: 'ana' };
/** The same, and then the answers go from the decision, before it is opened: a run is refused. They are returned. */
async function openUnanswered(store: Store): Promise<ResponseDoc> {
  await seedComparable(store, PLAN);
  await mountAt(store);
  await publish(store, true);
  const adapter = store === 'browser' ? new LocalStorageAdapter() : new FirestoreAdapter('ana');
  const answers = (await adapter.getResponse('m1', OWN[store]))!;
  await adapter.updateResponse('m1', OWN[store], { criteriaMatrix: {}, alternativeMatrices: {} });
  await openTile('Plan');
  return answers;
}

describe.each(STORES)('results of a run in this version (%s)', (store) => {
  it('name their items, and follow them when one is dragged: the overall scores, each person’s, and the weights', async () => {
    await openPlan(store, PLAN);
    await go('Results');
    await click('Run Synthesis');
    expect(shown()).toEqual(RESULTS);
    await go('Decision');
    await dragNamed('Green', -2);
    await dragNamed('Risk', -1);
    await flush();
    expect(storedMeta(store, 'm1').synthesisStatus).toBe('current');
    await go('Results');
    expect(shown()).toEqual(RESULTS);
    expect(scores('Factor Weights')).toEqual({ Cost: '75.0%', Risk: '25.0%' });
    expect(pageText()).not.toContain('may be out of date');
    await act(async () => { fireEvent.click(document.querySelector<HTMLElement>('main .rounded-lg.overflow-hidden > button')!); });
    expect(scores('Alternative Scores')).toEqual(RESULTS);
    expect(scores('Factor Weights', 1)).toEqual({ Cost: '75.0%', Risk: '25.0%' });
  });

  it('an item added: no scores, at once; taken away again: the scores, and that they may be out of date', async () => {
    await openWithResults(store, true);
    await addItem('alternative', 'Grey');
    await go('Results');
    expect(shown()).toBeNull();
    expect(body()).toBe(`${RUN_IT}Run Synthesis`);
    await flush();
    expect(storedMeta(store, 'm1').synthesisStatus).toBe('out_of_date');
    await go('Decision');
    await removeNamed('Grey');
    await flush();
    await go('Results');
    expect(shown()).toEqual(RESULTS);
    expect(body()).toContain('(may be out of date — re-run synthesis)');
  });

  it('a factor removed: no scores, and a new run brings them', async () => {
    await openWithResults(store, true, { ...PLAN, factors: ['Cost', 'Risk'] });
    await addItem('decision factor', 'Time');
    await removeNamed('Risk');
    await flush();
    await go('Results');
    expect(body()).toBe(`${RUN_IT}Run Synthesis`);
    await go('Compare');
    await rate();
    await layer('Time');
    for (const nth of [0, 1, 2]) await rate(nth);
    await wait(1700);
    await go('Results');
    await click('Run Synthesis');
    expect(shown()).toHaveProperty('Red');
    expect(scores('Factor Weights')).toEqual({ Cost: '83.3%', Time: '16.7%' });
  });

  it('a refused run says why beside the older results, and the next good one takes it away', async () => {
    const answers = await openUnanswered(store);
    await go('Results');
    await click('Re-run Synthesis');
    const why = `Synthesis can't run yet: no one has compared "Cost" with "Risk".`;
    expect(body()).toContain(why);
    expect(shown()).toEqual(RESULTS);
    vi.spyOn(store === 'browser' ? LocalStorageAdapter.prototype : FirestoreAdapter.prototype, 'getResponse').mockResolvedValue(answers);
    await click('Re-run Synthesis');
    expect(body()).not.toContain("Synthesis can't run yet");
    expect(shown()).toEqual(RESULTS);
  });
});

describe.each(STORES)('what is said beside the scores goes when it need not be true any more (%s)', (store) => {
  const CANT = "Synthesis can't run yet";
  const SAVE_FAILED = 'Save failed. Your last change may not have been saved.';
  const adapter = () => (store === 'browser' ? LocalStorageAdapter.prototype : FirestoreAdapter.prototype);
  const setNow = async (nth: number) => { await rate(nth); await wait(1700); await flush(); };

  it('a refused run, when the list changes', async () => {
    await openWithResults(store, true);
    await go('Decision');
    await addItem('alternative', 'Grey');
    await flush();
    await go('Results');
    await click('Run Synthesis');
    expect(body()).toContain(`${CANT}: no one has compared "Red" with "Grey" for "Cost".`);
    await go('Decision');
    await removeNamed('Grey');
    await flush();
    await go('Results');
    expect(shown()).toEqual(RESULTS);
    expect(body()).not.toContain(CANT);
  });

  it('a refused run, when a comparison has been saved', async () => {
    await openUnanswered(store);
    await go('Results');
    await click('Re-run Synthesis');
    expect(body()).toContain(CANT);
    await go('Compare');
    await setNow(0);
    await go('Results');
    expect(shown()).toEqual(RESULTS);
    expect(body()).not.toContain(CANT);
  });

  it('“Save failed.”, when the next comparison has been saved, and not before', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openWithResults(store, true);
    await go('Compare');
    vi.spyOn(adapter(), 'saveComparisons').mockRejectedValueOnce(new Error('full'));
    await setNow(0);
    await go('Results');
    expect(body()).toContain(SAVE_FAILED);
    await go('Compare');
    await setNow(0);
    await go('Results');
    expect(shown()).toEqual(RESULTS);
    expect(body()).not.toContain(SAVE_FAILED);
  });

  it.each(['a save that fails', 'a run that is refused'])('%s while an earlier save is on its way: that save does not take it back', async (what) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openUnanswered(store);
    let stored = () => {};
    const save = adapter().saveComparisons;
    const saves = vi.spyOn(adapter(), 'saveComparisons').mockImplementationOnce(async function (this: StorageAdapter, ...what: Parameters<StorageAdapter['saveComparisons']>) {
      await save.apply(this as never, what); // there for the run to read, and not answered yet
      await new Promise<void>((r) => { stored = r; });
    });
    await go('Compare');
    await setNow(0);
    if (what === 'a save that fails') {
      saves.mockRejectedValueOnce(new Error('full'));
      await layer('Cost');
      await setNow(0);
      await go('Results');
    } else {
      await go('Results');
      await click('Re-run Synthesis');
    }
    const said = what === 'a save that fails' ? SAVE_FAILED : CANT;
    expect(body()).toContain(said);
    await act(async () => stored());
    await flush();
    expect(body()).toContain(said);
  });
});

describe.each(STORES)('results from an earlier version, which name no items (%s)', (store) => {
  it('nothing has changed since: shown, and nothing else was said while that was found out', async () => {
    await seedComparable(store, PLAN);
    await mountAt(store);
    await publish(store, false);
    await openTile('Plan');
    const said: string[] = [];
    const watch = new MutationObserver(() => said.push(pageText()));
    watch.observe(document.querySelector('main')!, { childList: true, subtree: true, characterData: true });
    await go('Results');
    await flush();
    watch.disconnect();
    expect(shown()).toEqual(RESULTS);
    expect(said.filter((t) => t.includes(MAY_NOT) || t.includes(NONE))).toEqual([]);
  });

  it.each([1, 2, 3] as const)('nothing has changed since, at completion tier %i: shown', async (completionTier) => {
    await openWithResults(store, false, { ...PLAN, meta: { completionTier } });
    await go('Results');
    await flush();
    expect(shown()).toEqual(RESULTS);
  });

  it('the id is still being made: neither the scores nor the sentence', async () => {
    await seedComparable(store, PLAN);
    await mountAt(store);
    await publish(store, false);
    let go2 = () => {};
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (...a) => { await new Promise<void>((r) => { go2 = r; }); return digest.apply(crypto.subtle, a); });
    await openTile('Plan');
    await go('Results');
    expect(body()).toBe('');
    await act(async () => go2());
    await flush();
    expect(shown()).toEqual(RESULTS);
  });

  it('an answer changed since: withheld', async () => {
    await openWithResults(store, false);
    await go('Compare');
    await rate();
    await wait(1700);
    await go('Results');
    await flush();
    expect(body()).toBe(`${RUN_IT}Run Synthesis`);
  });

  it('a new name given here: shown, beside the new name, and still current', async () => {
    await openWithResults(store, false);
    await typeInto(factorField(1), 'Price');
    await flush();
    expect(storedMeta(store, 'm1').synthesisStatus).toBe('current');
    await go('Results');
    await flush();
    expect(shown()).toEqual(RESULTS);
    expect(scores('Factor Weights')).toEqual({ Price: '75.0%', Risk: '25.0%' });
  });

  it('a drag: withheld, out of date, and never beside another name', async () => {
    await openWithResults(store, false);
    await dragNamed('Green', -2);
    await flush();
    expect(storedMeta(store, 'm1').synthesisStatus).toBe('out_of_date');
    await go('Results');
    await flush();
    expect(body()).toBe(`${RUN_IT}Run Synthesis`);
  });

  it('a drag back to the first places is not told from another change: withheld', async () => {
    await openWithResults(store, false);
    await dragNamed('Green', -1);
    await dragNamed('Green', 1);
    await flush();
    await go('Results');
    await flush();
    expect(body()).toBe(`${RUN_IT}Run Synthesis`);
  });

  it('a list that was only ever added to: shown, though an answer has changed since', async () => {
    await seedComparable(store, PLAN);
    await mountAt(store);
    const adapter = store === 'browser' ? new LocalStorageAdapter() : new FirestoreAdapter('ana');
    await adapter.updateStructure('m1', { ...(await adapter.getStructure('m1'))!, structureVersion: 5 });
    await publish(store, false);
    const uid = store === 'browser' ? 'user-local-1' : 'ana';
    await adapter.saveComparisons('m1', uid, 'criteria', { '0,1': 9 });
    await adapter.updateModel('m1', { synthesisStatus: 'out_of_date' });
    await openTile('Plan');
    await go('Results');
    await flush();
    expect(shown()).toEqual(RESULTS);
    expect(body()).toContain('(may be out of date — re-run synthesis)');
  });
});

describe('the account: everyone who watches (its listener)', () => {
  const lands = async (patch: Record<string, unknown>) => { await act(async () => writeElsewhere(PATH, patch)); await flush(); };
  const visible = { resultsVisibility: { showAggregatedToVoters: true, showOwnRankingsToVoters: true } };
  const responses = () => readDoc(PATH)!['responses'] as Record<string, ResponseDoc>;
  /** Ana, an editor, watches the results of a decision that ben owns; both have answered. */
  async function watching(named: boolean): Promise<void> {
    fake.listen = true;
    await seedComparable('account', { ...PLAN, as: 'editor', meta: visible });
    const { ana, ben } = responses();
    seedDoc(PATH, { ...readDoc(PATH)!, responses: { ana, ben: { ...ben, criteriaMatrix: ana!.criteriaMatrix, alternativeMatrices: ana!.alternativeMatrices, lastModifiedAt: 6 } } });
    await mountAt('account');
    await publish('account', named);
    await openTile('Plan');
    await go('Results');
    await flush();
    expect(shown()).toEqual(RESULTS);
  }
  const benAnswers = () => lands({ responses: { ...responses(), ben: { ...responses()['ben']!, lastModifiedAt: 99 } } });
  const list = () => readDoc(PATH)!['alternatives'] as { id: string; label: string }[];

  it.each([['with', true], ['without', false]])('results %s their items: a run is under way and a voter saves: what was shown stays', async (_what, named) => {
    await watching(named);
    await lands({ synthesisStatus: 'computing' });
    await benAnswers();
    expect(shown()).toEqual(RESULTS);
    await lands({ synthesisStatus: 'out_of_date' });
    if (named) expect(shown()).toEqual(RESULTS);
    else expect(body()).toBe(OWNER_CAN); // the run was refused, and nothing says any more that they are right
  });

  it.each([['with', true], ['without', false]])('results %s their items: an item is added while a run is under way: no scores, at once, and who can run it', async (_what, named) => {
    await watching(named);
    await lands({ synthesisStatus: 'computing' });
    await lands({ alternatives: [...list(), { id: 'id-Grey', label: 'Grey', description: '' }], structureVersion: 2 });
    expect(shown()).toBeNull();
    expect(body()).toBe(OWNER_CAN);
  });

  it('without their items: a drag while a run is under way: no scores beside another name', async () => {
    await watching(false);
    await lands({ synthesisStatus: 'computing' });
    await lands({ alternatives: [...list()].reverse(), structureVersion: 2 });
    expect(body()).toBe(OWNER_CAN);
  });

  it('without their items: two lists of one version, and an order that tells them apart: withheld', async () => {
    await watching(false);
    const before = { criteria: ['id-Cost', 'id-Risk'], alternatives: ['id-Red', 'id-Blue', 'id-Green'] };
    await lands({ alternatives: [...list()].reverse(), responses: { ...responses(), ben: { ...responses()['ben']!, orderBefore: before } } });
    expect(body()).toBe(OWNER_CAN);
  });

  it('an update of the results is out of date: it says who can run it', async () => {
    await watching(true);
    await lands({ synthesisStatus: 'out_of_date' });
    expect(body()).toContain('(may be out of date — the owner can re-run the synthesis)');
    expect(screen.queryByRole('button', { name: 'Re-run Synthesis' })).toBeNull();
  });

  it.each(['left before the page was opened', 'leaves while it is open', 'no longer votes'])('without their items: someone they name %s: still shown', async (how) => {
    if (how !== 'left before the page was opened') await watching(false);
    else {
      await seedComparable('account', { ...PLAN, as: 'editor', meta: visible });
      const { ana, ben } = responses();
      const collaborators = readDoc(PATH)!['collaborators'] as object[];
      seedDoc(PATH, { ...readDoc(PATH)!, collaborators: [...collaborators, { userId: 'eve', role: 'editor', isVoting: true }], responses: { ana, ben: { ...ana!, userId: 'ben', lastModifiedAt: ben!.lastModifiedAt }, eve: { ...ana!, userId: 'eve', lastModifiedAt: 5 } } });
      await mountAt('account');
      await publish('account', false);
    }
    const people = readDoc(PATH)!['collaborators'] as { userId: string; isVoting: boolean }[];
    const now = how === 'no longer votes' ? people.map((c) => (c.userId === 'ana' ? { ...c, isVoting: false } : c))
      : how === 'leaves while it is open' ? people.filter((c) => c.userId !== 'ben') : people.filter((c) => c.userId !== 'eve');
    if (how === 'left before the page was opened') {
      seedDoc(PATH, { ...readDoc(PATH)!, collaborators: now });
      await openTile('Plan'); // no listener: what the page reads itself must be enough
      await go('Results');
    } else await lands({ collaborators: now });
    await flush();
    expect(shown()).toEqual(RESULTS);
  });
});
