// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 v0.23.2, K8 (contract §8.1), the hold rules the patch's Step 1c §3 states (design review -08, -09). Every write
 * goes through the real FirestoreAdapter against the rules-faithful fake; the open decision is registered as useAHP
 * registers it. `holdPlan()` is what a sign-out holds; `settlePendingWrites()` is whether it asks.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);

import { fake, resetFake } from '../fakes/fakeFirestore';
import { authState, makeUser, resetAuth } from '../fakes/fakeAuth';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { holdPlan, registerOpenDecision, resetPendingWrites, settlePendingWrites } from '../../account/pendingWrites';
import { createModelDoc, createResponseDoc, createStructureDoc } from '../../core/models/AHPModel';
import type { AHPExportBundle, StructuredItem } from '../../types/ahp';
import { seedAccountDecision } from './harness';
import '../../contexts/AuthContext'; // installs the write guard's uid source

const UID = 'ana';
/** A decision as the page has it open, built from the seeded account document. */
function openBundle(title: string): AHPExportBundle {
  return {
    meta: { ...createModelDoc(title, '', UID), title },
    structure: createStructureDoc(),
    collaborators: [{ userId: UID, role: 'owner', isVoting: true }],
    responses: { [UID]: createResponseDoc(UID) },
    synthesis: null,
  };
}
let open: { modelId: string; bundle: AHPExportBundle } | null = null;

beforeEach(() => {
  localStorage.clear();
  resetFake();
  resetAuth();
  authState.currentUser = makeUser(UID);
  fake.authUid = UID;
  resetPendingWrites();
  open = null;
  registerOpenDecision(() => open);
});

const settleNow = () => new Promise((r) => setTimeout(r, 0));

describe('K8: what a sign-out holds, and when it asks (v0.23.2)', () => {
  it('-08a: the base is refreshed at each edit: a confirmed title change is in the hold of a later unconfirmed edit', async () => {
    seedAccountDecision('m1', 'Old', UID);
    const cloud = new FirestoreAdapter(UID);
    open = { modelId: 'm1', bundle: openBundle('Old') };
    await cloud.updateModel('m1', { title: 'New' }); // confirms
    open = { modelId: 'm1', bundle: openBundle('New') }; // the page now has it
    fake.writes = 'hang';
    void cloud.updateModel('m1', { goal: 'Unsent goal' });
    const plan = holdPlan();
    expect(plan.holds.map((h) => [h.bundle.meta.title, h.bundle.meta.goal])).toEqual([['New', 'Unsent goal']]);
    expect(plan.lost).toBe(false);
  });

  it('-08a: a change the page received between two unsent edits (a collaborator’s) is in the hold', async () => {
    seedAccountDecision('m1', 'Old', UID);
    const cloud = new FirestoreAdapter(UID);
    fake.writes = 'hang';
    open = { modelId: 'm1', bundle: openBundle('Old') };
    void cloud.updateModel('m1', { goal: 'First unsent' });
    open = { modelId: 'm1', bundle: openBundle('Renamed by Ben') }; // the subscription brought a remote change
    void cloud.updateModel('m1', { status: 'active' } as never);
    expect(holdPlan().holds.map((h) => [h.bundle.meta.title, h.bundle.meta.goal])).toEqual([['Renamed by Ben', 'First unsent']]);
  });

  it('v0.23.4: an unsent list change is held with the list before it beside each answer, from the page’s copy of that moment', async () => {
    seedAccountDecision('m1', 'Old', UID);
    const cloud = new FirestoreAdapter(UID);
    const bundle = openBundle('Old');
    const [cost, risk] = ['cost', 'risk'].map((id) => ({ id, label: id, description: '' })) as [StructuredItem, StructuredItem];
    bundle.structure = { criteria: [cost, risk], alternatives: [], structureVersion: 1 };
    bundle.responses[UID]!.criteriaMatrix = { '0,1': 5 };
    open = { modelId: 'm1', bundle };
    fake.writes = 'hang';
    void cloud.updateStructure('m1', { criteria: [risk, cost], alternatives: [], structureVersion: 2 });
    const held = holdPlan().holds[0]!.bundle;
    expect(held.structure.criteria).toEqual([risk, cost]);
    expect(held.responses[UID]).toMatchObject({ criteriaMatrix: { '0,1': 5 }, orderBefore: { criteria: ['cost', 'risk'], alternatives: [] } });
  });

  it('v0.23.4: an unsent comparison is held in the order it was set in, not in the list the page has by then', async () => {
    seedAccountDecision('m1', 'Old', UID);
    const cloud = new FirestoreAdapter(UID);
    const bundle = openBundle('Old');
    const [cost, risk] = ['cost', 'risk'].map((id) => ({ id, label: id, description: '' })) as [StructuredItem, StructuredItem];
    bundle.structure = { criteria: [risk, cost], alternatives: [], structureVersion: 2 };
    open = { modelId: 'm1', bundle };
    fake.writes = 'hang';
    const seen = { criteria: ['cost', 'risk'], alternatives: [] };
    void cloud.saveComparisons('m1', UID, 'criteria', { '0,1': 5 }, seen);
    expect(holdPlan().holds[0]!.bundle.responses[UID]).toMatchObject({ criteriaMatrix: { '0,1': 5 }, itemOrder: seen });
  });

  it('K8: an unsent edit to a decision that is no longer open is held whole', async () => {
    seedAccountDecision('m1', 'First', UID);
    const cloud = new FirestoreAdapter(UID);
    open = { modelId: 'm1', bundle: openBundle('First') };
    fake.writes = 'hang';
    void cloud.updateModel('m1', { goal: 'Typed, then closed' });
    open = { modelId: 'm2', bundle: openBundle('Second') }; // the person opened another
    const plan = holdPlan();
    expect(plan.holds.map((h) => [h.modelId, h.bundle.meta.goal])).toEqual([['m1', 'Typed, then closed']]);
  });

  it('-08b: a decision created offline is held whole, from the create’s own content', async () => {
    const cloud = new FirestoreAdapter(UID);
    fake.writes = 'hang';
    void cloud.createModel('m-new', createModelDoc('Made offline', 'Its goal', UID), createStructureDoc());
    const plan = holdPlan();
    expect(plan.holds.map((h) => [h.modelId, h.bundle.meta.title, h.bundle.collaborators[0]?.userId])).toEqual([
      ['m-new', 'Made offline', UID],
    ]);
    expect(plan.lost).toBe(false);
  });

  it('-08c: an import over a decision, in flight, is held under its own bundle', async () => {
    seedAccountDecision('m1', 'Before import', UID);
    const cloud = new FirestoreAdapter(UID);
    fake.writes = 'hang';
    void cloud.replaceModelFromBundle('m1', openBundle('Imported'));
    expect(holdPlan().holds.map((h) => [h.modelId, h.bundle.meta.title])).toEqual([['m1', 'Imported']]);
  });

  it('-08d: an unconfirmed createResponse (the self-heal) holds nothing and asks nothing', async () => {
    seedAccountDecision('m1', 'Shared', 'ben', { [UID]: 'editor' });
    const cloud = new FirestoreAdapter(UID);
    fake.writes = 'hang';
    void cloud.createResponse('m1', createResponseDoc(UID));
    expect(holdPlan()).toEqual({ holds: [], lost: false });
    expect(await settlePendingWrites(50)).toBe('ok');
  });

  it('-08e: an edit whose intent cannot carry its change (no response on the base) is named lost, not held as if whole', async () => {
    seedAccountDecision('m1', 'Plan', UID);
    const cloud = new FirestoreAdapter(UID);
    const bundle = openBundle('Plan');
    open = { modelId: 'm1', bundle: { ...bundle, responses: {} } };
    fake.writes = 'hang';
    void cloud.saveComparisons('m1', UID, 'criteria', { 'a|b': 3 } as never);
    expect(holdPlan()).toEqual({ holds: [], lost: true });
  });

  it('-09: a failed reorder followed by one that lands asks nothing', async () => {
    seedAccountDecision('m1', 'Plan', UID);
    const cloud = new FirestoreAdapter(UID);
    fake.writes = 'fail';
    await cloud.reorderModels(['m1']).catch(() => {});
    await settleNow();
    expect(await settlePendingWrites(50)).toBe('failed');
    fake.writes = 'ok';
    await cloud.reorderModels(['m1']);
    await settleNow();
    expect(await settlePendingWrites(50)).toBe('ok');
  });

  it('-09: a failed delete asks, with the lost line and nothing to keep', async () => {
    seedAccountDecision('m1', 'Plan', UID);
    const cloud = new FirestoreAdapter(UID);
    fake.writes = 'fail';
    await cloud.deleteModel('m1').catch(() => {});
    await settleNow();
    expect(await settlePendingWrites(50)).toBe('failed');
    expect(holdPlan()).toEqual({ holds: [], lost: true });
  });

  it('-09, -03: a failed move create asks nothing (the move is never registered)', async () => {
    const cloud = new FirestoreAdapter(UID);
    fake.writes = 'fail';
    await cloud.createUploaded('m-up', openBundle('Moving')).catch(() => {});
    await settleNow();
    expect(await settlePendingWrites(50)).toBe('ok');
    expect(holdPlan()).toEqual({ holds: [], lost: false });
  });
});
