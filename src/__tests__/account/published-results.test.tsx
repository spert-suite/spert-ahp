// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.3, R3 (ruling H2): the page shows the results the stored decision publishes, or none. Going to the Decisions
 * list does not close the open decision, so a file imported over it used to leave its old scores on the page, against
 * the imported factors and alternatives. The same in the two places a decision reaches the page: an opening, and the
 * account's listener. While a run is being stored, the results before it stay.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { STORES, addItem, completed, factorField, fake, go, layer, openPlan, rate, seedComparable, stored, storedLabels, storedMeta, titleField, wait, type Comparable, type Store } from './comparable';
import { flush, freshPage, h1, openTile } from './harness';
import { readDoc, writeElsewhere } from '../fakes/fakeFirestore';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { exportModel } from '../../storage/exportModel';
import { exportAllModels } from '../../storage/exportAllModels';
import { serializeSynthesisForFirestore } from '../../storage/firestoreSynthesisCodec';
import { computeSynthesis } from '../../hooks/synthesisPipeline';
import { createCollaboratorDoc, createModelDoc, createResponseDoc } from '../../core/models/AHPModel';
import type { AHPExportEnvelope, ComparisonMap, StorageAdapter } from '../../types/ahp';

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => { freshPage(); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const PATH = 'spertahp_projects/m1';
const compared = (v: number) => ({ criteria: { '0,1': v }, factors: { Cost: { '0,1': v }, Risk: { '0,1': v } } });
const PLAN: Comparable = { id: 'm1', title: 'Plan', comparisons: compared(9) };
const body = () => document.querySelector('main .sf-below')!.textContent!;
const NONE = 'No synthesis results yet.';
const click = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); await flush(); };
const item = (label: string) => ({ id: label, label, description: '' });

/** The app's own import, over the decisions of the same ids: the file, Replace, Import, Confirm Replace. */
async function importOver(envelope: object): Promise<void> {
  await go('Decisions');
  await flush();
  const input = document.querySelector('input[name=importJsonFile]') as HTMLInputElement;
  await act(async () => { fireEvent.change(input, { target: { files: [new File([JSON.stringify(envelope)], 'plan.json', { type: 'application/json' })] } }); });
  await flush();
  for (const replace of document.querySelectorAll('input[type=radio][value=replace]')) await act(async () => { fireEvent.click(replace); });
  await click('Import');
  await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm Replace' })); });
  await flush();
}

describe.each(STORES)('a file imported over the open decision (%s)', (store: Store) => {
  it.each(['without results', 'with its own'])('a file %s: the old results are gone', async (kind) => {
    await openPlan(store, PLAN);
    await go('Results');
    await click('Run Synthesis');
    expect(body()).toContain('1.A90.0%');
    const adapter = store === 'browser' ? new LocalStorageAdapter() : new FirestoreAdapter('ana');
    const envelope = await exportModel(adapter, 'm1', 'ws');
    expect(envelope.synthesis).not.toBeNull();
    envelope.structure = { ...envelope.structure, criteria: [item('Speed'), item('Fun')], alternatives: [item('Boat'), item('Bike')] };
    if (kind === 'without results') {
      envelope.synthesis = null;
      envelope.meta = { ...envelope.meta, publishedSynthesisId: null, synthesisStatus: null };
    }
    await importOver(envelope);
    expect(storedLabels(store, 'm1')).toBe('Speed,Fun / Boat,Bike');
    expect(storedMeta(store, 'm1').publishedSynthesisId, 'an import never brings results').toBeNull();
    await go('Results');
    expect(h1()).toBe('Plan');
    expect(body()).toContain(NONE);
    expect(body()).not.toContain('90.0%');
    expect(screen.getByRole('button', { name: 'Run Synthesis' })).toBeTruthy();
  });

  it('stored results that cannot be read: the decision opens, with none', async () => {
    await openPlan(store, PLAN, { id: 'm2', title: 'Other' });
    await go('Results');
    await click('Run Synthesis');
    await go('Decisions');
    await flush();
    await openTile('Other');
    if (store === 'browser') {
      const key = Object.keys(localStorage).find((k) => k.startsWith('ahp/models/m1/syntheses/') && k.endsWith('/summary'))!;
      localStorage.setItem(key, '{broken');
    } else {
      const s = readDoc(PATH)!['synthesis'] as { summary: object };
      writeElsewhere(PATH, { synthesis: { ...s, summary: { ...s.summary, localPriorities: '[[broken' } } });
    }
    await go('Decisions');
    await flush();
    await openTile('Plan');
    await go('Results');
    expect(h1()).toBe('Plan');
    expect(body()).toContain(NONE);
  });
});

describe.each(STORES)('a file of several decisions imported over the open one (%s)', (store: Store) => {
  it('the page shows what the file stored, and the next edit is made to that', async () => {
    await openPlan(store, PLAN, { id: 'm2', title: 'Other' });
    if (store === 'account') fake.listen = true; // its listener brings the import; the browser has none
    if (store === 'account') { await go('Decisions'); await flush(); await openTile('Other'); await go('Decisions'); await flush(); await openTile('Plan'); }
    await go('Results');
    await click('Run Synthesis');
    expect(body()).toContain('1.A90.0%');
    const adapter = store === 'browser' ? new LocalStorageAdapter() : new FirestoreAdapter('ana');
    const bundle = await exportAllModels(adapter, ['m1', 'm2'], 'ws');
    const file = bundle.models.find((m) => m.meta.title === 'Plan')! as AHPExportEnvelope;
    file.structure = { ...file.structure, criteria: [item('Price'), item('Risk')] };
    file.responses = Object.fromEntries(Object.entries(file.responses).map(([k, r]) => [k, { ...r, criteriaMatrix: {}, alternativeMatrices: {} }]));
    await importOver(bundle);
    expect(storedLabels(store, 'm1')).toBe('Price,Risk / A,B');
    await go('Results');
    expect(h1(), 'the decision that was open still is').toBe('Plan');
    expect(body()).toContain(NONE);
    expect(body()).not.toContain('90.0%');
    await go('Compare');
    expect(completed()).toBe('0/1');
    await go('Decision');
    expect(factorField(1).value).toBe('Price');
    await addItem('alternative', 'C');
    await flush();
    expect(storedLabels(store, 'm1')).toBe('Price,Risk / A,B,C');
  });
});

describe('the browser: what else says that the list of decisions changed leaves the open one as it is', () => {
  const said = async (detail?: object) => { await act(async () => { window.dispatchEvent(new CustomEvent('spert:models-changed', { detail })); }); await flush(); };

  it('a comparison in its pause, two at once, and a field being typed in', async () => {
    await openPlan('browser', { id: 'm1', title: 'Plan', comparisons: { factors: { Cost: { '0,1': 3 } } } });
    await go('Compare');
    await rate();
    await layer('Risk');
    await rate();
    await said({ claimed: [] });
    expect(stored('browser', 'm1'), 'still in their pause').toEqual({ criteria: {}, factors: { Cost: { '0,1': 3 } } });
    expect(completed()).toBe('1/1');
    await wait(1600);
    expect(stored('browser', 'm1')).toEqual({ criteria: { '0,1': 5 }, factors: { Cost: { '0,1': 3 }, Risk: { '0,1': 5 } } });
    await go('Decision');
    const field = titleField();
    await act(async () => { field.focus(); fireEvent.change(field, { target: { value: 'Plan, half ty' } }); });
    await said();
    expect(titleField()).toBe(field);
    expect(field.value).toBe('Plan, half ty');
    await act(async () => { fireEvent.blur(field); });
    await flush();
    expect(storedMeta('browser', 'm1').title).toBe('Plan, half ty');
  });

  it('a comparison that was not saved: the page still says so', async () => {
    await openPlan('browser', PLAN);
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    await go('Compare');
    await rate();
    await go('Results');
    await flush();
    full.mockRestore();
    expect(body()).toContain('Save failed.');
    await said();
    expect(body()).toContain('Save failed.');
  });
});

/** An item of `seedComparable`'s. */
const own = (label: string) => ({ ...item(label), id: `id-${label}` });
/** A run's results as the owner's page stores them, from one value for every pair. */
async function resultsOf(value: number, at: number, alternatives = [own('A'), own('B')]) {
  const uid = 'ben';
  const pairs: ComparisonMap = { '0,1': value };
  const { synthesisId, bundle } = await computeSynthesis({
    modelId: 'm1', model: createModelDoc('Plan', '', uid),
    structure: { criteria: [own('Cost'), own('Risk')], alternatives, structureVersion: 1 },
    storage: {
      getCollaborators: async () => [createCollaboratorDoc(uid, 'owner', true)],
      getResponse: async () => ({
        ...createResponseDoc(uid), lastModifiedAt: at, criteriaMatrix: pairs, alternativeMatrices: { 'id-Cost': pairs, 'id-Risk': pairs },
      }),
    } as unknown as StorageAdapter,
  });
  return { id: synthesisId, stored: serializeSynthesisForFirestore(synthesisId, bundle) };
}

describe('another member watching Results while the owner works (the account’s listener)', () => {
  const lands = async (patch: Record<string, unknown>) => { await act(async () => writeElsewhere(PATH, patch)); await flush(); };
  const visible = { showAggregatedToVoters: true, showOwnRankingsToVoters: true };

  async function watching(): Promise<void> {
    fake.listen = true;
    await openPlan('account', { id: 'm1', title: 'Plan', as: 'editor', meta: { resultsVisibility: visible } });
    await go('Results');
    expect(body()).toContain(NONE);
  }

  it('a first run, then a second: the ones before stay until the new ones are published', async () => {
    const [first, second] = [await resultsOf(9, 1), await resultsOf(3, 2)];
    await watching();
    const seen: string[] = [];
    const watch = new MutationObserver(() => seen.push(body()));
    watch.observe(document.querySelector('main')!, { childList: true, subtree: true, characterData: true });
    await lands({ synthesisStatus: 'computing' });
    await lands({ synthesis: first.stored });
    expect(body()).toContain(NONE);
    await lands({ synthesisStatus: 'current', publishedSynthesisId: first.id });
    expect(body()).toContain('1.A90.0%');
    seen.length = 0;
    await lands({ synthesisStatus: 'computing' });
    await lands({ synthesis: second.stored });
    expect(body()).toContain('1.A90.0%');
    await lands({ synthesisStatus: 'current', publishedSynthesisId: second.id });
    expect(body()).toContain('1.A75.0%');
    watch.disconnect();
    expect(seen.filter((t) => t.includes(NONE))).toEqual([]);
  });

  it.each(['cannot be read', 'are missing', 'are none (an import over the decision)'])('the published results %s: none are shown', async (how) => {
    const [first, second] = [await resultsOf(9, 1), await resultsOf(3, 2)];
    await watching();
    await lands({ synthesis: first.stored, publishedSynthesisId: first.id });
    expect(body()).toContain('1.A90.0%');
    const broken = { ...second.stored, summary: { ...(second.stored['summary'] as object), localPriorities: '[[broken' } };
    if (how === 'cannot be read') await lands({ synthesis: broken, publishedSynthesisId: second.id });
    else if (how === 'are missing') await lands({ synthesis: null, publishedSynthesisId: second.id });
    else await lands({ synthesis: null, publishedSynthesisId: null, criteria: [item('Speed'), item('Fun')], alternatives: [item('Boat'), item('Bike')] });
    expect(body()).toContain(NONE);
    expect(body()).not.toContain('90.0%');
  });

  it('a replacement with results of its own shows those', async () => {
    const [first, second] = [await resultsOf(9, 1), await resultsOf(3, 2, [item('Boat'), item('Bike')])];
    await watching();
    await lands({ synthesis: first.stored, publishedSynthesisId: first.id });
    await lands({ synthesis: second.stored, publishedSynthesisId: second.id, alternatives: [item('Boat'), item('Bike')] });
    expect(body()).toContain('1.Boat75.0%');
  });

  it('a person whose comparisons are no longer stored leaves the page too', async () => {
    const LOCKED = 'Tier is locked once decision factors have been compared.';
    fake.listen = true;
    await openPlan('account', { id: 'm1', title: 'Plan', as: 'editor' });
    const { ana, ben } = readDoc(PATH)!['responses'] as Record<string, object>;
    await lands({ responses: { ana, ben: { ...ben, criteriaMatrix: { '0,1': 3 } } } });
    expect(body()).toContain(LOCKED);
    await lands({ responses: { ana } });
    expect(body()).not.toContain(LOCKED);
  });
});

describe('an import drops the comparisons of people who are no longer in the decision', () => {
  it('in the browser', async () => {
    await seedComparable('browser', PLAN);
    const local = new LocalStorageAdapter();
    const bare = await exportModel(local, 'm1', 'ws');
    bare.responses = {};
    bare.synthesis = null;
    await local.addCollaborator('m1', createCollaboratorDoc('someone-else', 'editor', true));
    await local.updateResponse('m1', 'someone-else', { criteriaMatrix: { '0,1': 3 } });
    await openPlan('browser');
    expect(body()).toContain('Tier is locked');
    await importOver(bare);
    expect(h1()).toBe('Plan');
    expect(body()).not.toContain('Tier is locked');
  });
});
