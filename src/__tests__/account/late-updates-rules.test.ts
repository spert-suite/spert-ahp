// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.6, the rules under late-updates.test.tsx, one by one: which writes keep an update from the account waiting (R1),
 * what a listener takes in once they are answered (R2), what is held when an earlier edit failed and a later one did not
 * (R3), and an update that brings nothing new. The real FirestoreAdapter and pendingWrites.ts, on the fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);

import { answerWrites, fake, releaseGets, resetFake, writeElsewhere } from '../fakes/fakeFirestore';
import { authState, makeUser, resetAuth } from '../fakes/fakeAuth';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { hasEditOnItsWay, holdPlan, registerOpenDecision, resetPendingWrites, settlePendingWrites, trackWrite, type WriteKind } from '../../account/pendingWrites';
import { createModelDoc, createResponseDoc, createStructureDoc } from '../../core/models/AHPModel';
import { keepSame } from '../../lib/keepSame';
import { dismissGuardedLoad, isGuardedLoad, reportGuardedLoad } from '../../lib/cloudLoadNotices';
import type { AHPExportBundle, ModelDoc, StructureDoc } from '../../types/ahp';
import { seedAccountDecision } from './harness';
import '../../contexts/AuthContext'; // installs the write guard's uid source

const PATH = 'spertahp_projects/m1';
const soon = () => new Promise((r) => setTimeout(r, 5));
const bundle = (title: string): AHPExportBundle => ({
  meta: createModelDoc(title, '', 'ana'), structure: createStructureDoc(), collaborators: [{ userId: 'ana', role: 'owner', isVoting: true }],
  responses: { ana: createResponseDoc('ana') }, synthesis: null,
});

let cloud: FirestoreAdapter;
let goals: unknown[];
let stop: () => void;
beforeEach(async () => {
  localStorage.clear();
  resetFake();
  resetAuth();
  authState.currentUser = makeUser('ana');
  fake.authUid = 'ana';
  resetPendingWrites();
  seedAccountDecision('m1', 'Plan', 'ana', { ben: 'editor' });
  fake.listen = true;
  cloud = new FirestoreAdapter('ana');
  goals = [];
  stop = cloud.subscribeModel('m1', (d) => goals.push((d as { goal: string }).goal));
  await soon();
  goals = [];
});
afterEach(() => { stop(); vi.restoreAllMocks(); });
/** A write of this kind that is answered only when told: with `false`, it fails. */
function onItsWay(kind: WriteKind, modelId = 'm1') {
  let answer!: (well: boolean) => void;
  const sets = { nothing: (b: AHPExportBundle) => b };
  const p = trackWrite({ kind, modelId, sets }, () => new Promise<void>((yes, no) => { answer = (well) => (well ? yes() : no(new Error('refused'))); }));
  p.catch(() => {});
  return answer;
}

describe('R1: what an update from the account waits for', () => {
  it.each([[true], [false]])('an edit on its way that has not reached the SDK: the update waits, and is taken in when the edit is answered (well: %s)', async (well) => {
    const answer = onItsWay('edit');
    writeElsewhere(PATH, { goal: 'Ben’s' }); // not marked as holding an own write: the SDK knows of none
    await soon();
    expect(goals).toEqual([]);
    answer(well);
    await soon();
    expect(goals).toEqual(['Ben’s']); // nothing else brings it: this write never reached the SDK
  });

  it('two edits: the update waits for the last of them', async () => {
    const [first, second] = [onItsWay('edit'), onItsWay('edit')];
    writeElsewhere(PATH, { goal: 'Ben’s' });
    second(true);
    await soon();
    expect(goals).toEqual([]);
    first(true);
    await soon();
    expect(goals).toEqual(['Ben’s']);
  });

  it.each<[WriteKind]>([['replace'], ['member'], ['leave'], ['delete'], ['create'], ['reorder'], ['attribution'], ['synthesis']])(
    'a write the page does not show before its answer (%s), never answered: updates go on', async (kind) => {
      onItsWay(kind);
      writeElsewhere(PATH, { goal: 'Ben’s' });
      await soon();
      expect(goals).toEqual(['Ben’s']);
      expect(hasEditOnItsWay('m1')).toBe(false);
    },
  );

  it('the answer to an edit asks that decision’s listener only', async () => {
    const answer = onItsWay('edit', 'm2');
    writeElsewhere(PATH, { goal: 'Ben’s' });
    await soon();
    answer(true);
    await soon();
    expect(goals).toEqual(['Ben’s']); // once
  });

  it('an edit of another decision: updates go on', async () => {
    onItsWay('edit', 'm2');
    writeElsewhere(PATH, { goal: 'Ben’s' });
    await soon();
    expect(goals).toEqual(['Ben’s']);
  });
});

describe('R2: nothing skipped is lost', () => {
  it('skipped while the SDK had this tab’s own write: taken in when that is confirmed, though no field changed then', async () => {
    fake.writes = 'late';
    void cloud.updateModel('m1', { title: 'Plan 2' });
    writeElsewhere(PATH, { goal: 'Ben’s' });
    await soon();
    expect(goals).toEqual([]);
    answerWrites();
    await soon();
    expect(new Set(goals)).toEqual(new Set(['Ben’s'])); // by the SDK's event, and by the answer
  });

  it('a write of another kind that the SDK has queued: what it says is not shown before it is confirmed', async () => {
    fake.writes = 'late';
    void cloud.saveSynthesis('m1', 's1', { summary: null } as never).catch(() => {});
    await soon();
    writeElsewhere(PATH, { goal: 'Ben’s' });
    await soon();
    expect(goals).toEqual([]);
    answerWrites();
    await soon();
    expect(goals).toEqual(['Ben’s']);
  });

  it('a save whose read fails is no write at all: what came meanwhile is taken in', async () => {
    fake.holdGets = PATH;
    const saved = cloud.saveComparisons('m1', 'ana', 'criteria', {}).catch((e: unknown) => (e as { code: string }).code);
    writeElsewhere(PATH, { goal: 'Ben’s' });
    await soon();
    expect(goals).toEqual([]);
    releaseGets(true);
    expect(await saved).toBe('unavailable');
    await soon();
    expect(goals).toEqual(['Ben’s']);
  });

  it('the SDK answers a write before it tells its listeners: what it had told them before is not shown meanwhile', async () => {
    const answer = onItsWay('edit');
    writeElsewhere(PATH, { goal: 'Before' });
    await soon();
    writeElsewhere(PATH, { goal: 'With the change' }); // told by a timer, as the SDK does
    answer(true);
    await Promise.resolve().then(() => {}).then(() => {});
    expect(goals).toEqual([]);
    await soon();
    expect(new Set(goals)).toEqual(new Set(['With the change']));
  });

  it('a listener that is stopped between the answer and that moment takes nothing in', async () => {
    const answer = onItsWay('edit');
    writeElsewhere(PATH, { goal: 'Ben’s' });
    await soon();
    answer(true);
    await Promise.resolve().then(() => {}).then(() => {});
    stop();
    await soon();
    expect(goals).toEqual([]);
  });

  it('a listener that was stopped, or has ended, takes nothing in when a write is answered', async () => {
    const answer = onItsWay('edit');
    writeElsewhere(PATH, { goal: 'Ben’s' });
    await soon();
    stop();
    answer(true);
    await soon();
    expect(goals).toEqual([]);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stop = cloud.subscribeModel('m1', () => goals.push('heard'));
    await soon();
    goals = [];
    const last = onItsWay('edit');
    writeElsewhere(PATH, { members: { ben: 'owner' }, owner: 'ben' }); // no longer ana's to read: the SDK ends the listener
    await soon();
    last(false);
    await soon();
    expect(goals).toEqual([]);
  });
});

describe('R3: what is held of an edit that failed, and of a later one that was answered', () => {
  const T = { '0,1': 3, '0,2': 3, '1,2': 3 };
  const item = (id: string, label = id) => ({ id, label, description: '' });
  const lists = (labels: string[]): StructureDoc => ({ criteria: labels.map((l, i) => item(`f${i}`, l)), alternatives: ['a', 'b', 'c'].map((x) => item(x)), structureVersion: 1 });
  let page: AHPExportBundle;
  beforeEach(() => {
    const own = { ...createResponseDoc('ana'), alternativeMatrices: { f0: T, f1: T } };
    page = { ...bundle('Plan'), structure: lists(['Cost', 'Risk']), responses: { ana: own } };
    writeElsewhere(PATH, { ...page.structure, responses: page.responses });
    registerOpenDecision(() => ({ modelId: 'm1', bundle: page }));
  });
  /** The page as it is after someone else's change, or one's own. */
  const now = (meta: Partial<ModelDoc>, more: Partial<AHPExportBundle> = {}) => { page = { ...page, ...more, meta: { ...page.meta, ...meta } }; };
  const held = () => holdPlan().holds.map((h) => h.bundle)[0];
  const refused = async (write: () => Promise<void>) => {
    fake.writes = 'fail';
    await write().catch(() => {});
    fake.writes = 'ok';
  };
  const answers = (value: number, layer: string) => () => cloud.saveComparisons('m1', 'ana', layer, { '0,1': value }, { criteria: ['f0', 'f1'], alternatives: ['a', 'b', 'c'] });
  const cell = (layer: string) => held()?.responses['ana']!.alternativeMatrices[layer]!['0,1'];

  it('a title that failed, and a later one that was answered: nothing is left to hold', async () => {
    await refused(() => cloud.updateModel('m1', { title: 'First' }));
    expect(await settlePendingWrites(50)).toBe('failed');
    await cloud.updateModel('m1', { title: 'Second' });
    expect(holdPlan()).toEqual({ holds: [], lost: false });
    expect(await settlePendingWrites(50)).toBe('ok');
  });

  it('what the later one did not say stays: of a title and a goal, the goal', async () => {
    await refused(() => cloud.updateModel('m1', { title: 'First', goal: 'Mine' }));
    expect(held()?.meta).toMatchObject({ title: 'First', goal: 'Mine' });
    now({ title: 'Second' });
    await cloud.updateModel('m1', { title: 'Second' });
    now({ title: 'Ben’s', goal: 'Ben’s' });
    await cloud.updateModel('m1', { completionTier: 1 });
    expect(held()?.meta).toMatchObject({ title: 'Ben’s', goal: 'Mine' });
    expect(await settlePendingWrites(50)).toBe('failed');
  });

  it('a title that failed, and a later list that was answered: the title is held, and the list as others have made it since', async () => {
    await refused(() => cloud.updateModel('m1', { title: 'First' }));
    await cloud.updateStructure('m1', lists(['Price', 'Risk']));
    now({}, { structure: lists(['Total cost', 'Risk', 'Speed']) });
    await cloud.updateModel('m1', { goal: 'Mine' });
    expect(held()?.meta.title).toBe('First');
    expect(held()?.structure.criteria.map((x) => x.label)).toEqual(['Total cost', 'Risk', 'Speed']);
  });

  it('a list that failed, and a later title that was answered: the list is held, and the title as others have made it since', async () => {
    await refused(() => cloud.updateStructure('m1', lists(['Price', 'Risk'])));
    await cloud.updateModel('m1', { title: 'Second' });
    now({ title: 'Ben’s' });
    await cloud.updateModel('m1', { goal: 'Mine' });
    expect(held()?.structure.criteria.map((x) => x.label)).toEqual(['Price', 'Risk']);
    expect(held()?.meta.title).toBe('Ben’s');
    await cloud.updateStructure('m1', lists(['Price 2', 'Risk'])); // both lists are saved whole: one part
    expect(holdPlan()).toEqual({ holds: [], lost: false });
  });

  it.each([['the same', 'f0', undefined, undefined], ['another', 'f1', 9, 3]])('a comparison that failed, and a later one that was answered, in %s layer', async (_which, layer, first, other) => {
    await refused(answers(9, 'f0'));
    await answers(5, layer)();
    await cloud.updateModel('m1', { goal: 'Mine' }); // the page, by now, has the second one as others have made it since
    expect(cell('f0')).toBe(first);
    expect(cell('f1')).toBe(other);
  });

  it.each([['criteria', {}], ['f0', T]])('of two pairs that failed in one save, the one saved since goes, whichever way round it stands: layer %s', async (layer, before) => {
    const [three, abc] = [['f0', 'f1', 'f2'], ['a', 'b', 'c']];
    page = { ...page, structure: lists(['Cost', 'Risk', 'Speed']) };
    writeElsewhere(PATH, { ...page.structure });
    /** The layer's own items stand the other way round, or not; the other kind's never do. */
    const save = (m: Record<string, number>, items: (x: string[]) => string[] = (x) => x) =>
      cloud.saveComparisons('m1', 'ana', layer, m, layer === 'criteria' ? { criteria: items(three), alternatives: abc } : { criteria: three, alternatives: items(abc) });
    await refused(() => save({ '0,1': 9, '0,2': 9 }));
    await save({ '1,2': 5 }, (x) => [...x].reverse()); // the second over the first
    await cloud.updateModel('m1', { goal: 'Mine' });
    const mine = held()!.responses['ana']!;
    expect(layer === 'criteria' ? mine.criteriaMatrix : mine.alternativeMatrices[layer]).toEqual({ ...before, '0,2': 9 });
  });

  it('a file made by hand can hold one id twice: each pair is held', async () => {
    const save = (m: Record<string, number>) => cloud.saveComparisons('m1', 'ana', 'f0', m, { criteria: ['f0', 'f1'], alternatives: ['a', 'b', 'b'] });
    page = { ...page, structure: { ...page.structure, alternatives: ['a', 'b', 'b'].map((x) => item(x)) } };
    writeElsewhere(PATH, { ...page.structure });
    await refused(() => save({ '0,1': 9, '0,2': 7 }));
    expect(held()?.responses['ana']!.alternativeMatrices['f0']).toMatchObject({ '0,1': 9, '0,2': 7 });
  });

  it('a whole response (nothing in the app saves one in an account) is a part of its own: a comparison takes nothing from it', async () => {
    await refused(() => cloud.updateResponse('m1', 'ana', { status: 'submitted' }));
    await answers(5, 'f0')();
    expect(held()?.responses['ana']!.status).toBe('submitted');
    await cloud.updateResponse('m1', 'ana', { status: 'in_progress' });
    expect(holdPlan().holds).toEqual([]);
  });

  /** A title and a goal, answered only when told. */
  const title = (value: string) => { const answer = later({ title: value }); now({ title: value }); return answer; };
  const later = (meta: Partial<ModelDoc>) => {
    let answer!: (well: boolean) => void;
    const sets = Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, (b: AHPExportBundle) => ({ ...b, meta: { ...b.meta, [k]: v } })]));
    trackWrite({ kind: 'edit', modelId: 'm1', sets }, () => new Promise<void>((yes, no) => { answer = (well) => (well ? yes() : no(new Error('refused'))); })).catch(() => {});
    return async (well: boolean) => { answer(well); await soon(); };
  };

  it.each([[true], [false]])('answered while the earlier one is pending: it stays over that one, until that one is settled (well: %s)', async (well) => {
    const first = title('First');
    await title('Second')(true);
    expect(held()?.meta.title).toBe('Second');
    await first(well);
    expect(holdPlan()).toEqual({ holds: [], lost: false });
    expect(await settlePendingWrites(50)).toBe('ok');
  });

  it('with nothing left to hold, the copy it was held with goes too: a later change of a decision that is not open has none', async () => {
    const first = title('First');
    await title('Second')(true);
    await first(false);
    registerOpenDecision(() => null);
    later({ goal: 'Mine' });
    expect(holdPlan()).toEqual({ holds: [], lost: true });
  });

  it('a comparison of someone else’s in the same layer takes nothing', async () => {
    await refused(answers(9, 'f0'));
    await trackWrite({ kind: 'edit', modelId: 'm1', sets: { 'answers ben f0': (b) => ({ ...b }) } }, () => Promise.resolve());
    expect(cell('f0')).toBe(9);
  });

  it('the earlier one, of another field, fails after it: only that one is held', async () => {
    const goal = later({ goal: 'Mine' });
    await title('Second')(true);
    await goal(false);
    now({ title: 'Ben’s' });
    await later({ status: 'open' as never })(true);
    expect(held()?.meta).toMatchObject({ title: 'Ben’s', goal: 'Mine' });
  });

  it('one that failed, one still pending and one answered: the last stays until the second is settled, and then takes the title from both', async () => {
    await title('First')(false);
    const second = title('Second');
    await title('Third')(true);
    expect(held()?.meta.title).toBe('Third');
    await second(false);
    expect(holdPlan()).toEqual({ holds: [], lost: false });
  });

  it('an answered one takes nothing from a later one that failed', async () => {
    const [first, second] = [title('First'), title('Second')];
    await second(false);
    await first(true);
    expect(held()?.meta.title).toBe('Second');
  });

  it('nor from another decision’s', async () => {
    trackWrite({ kind: 'edit', modelId: 'm2', sets: { title: (b) => ({ ...b }) } }, () => Promise.reject(new Error('refused'))).catch(() => {});
    await title('Second')(true);
    expect(await settlePendingWrites(50)).toBe('failed');
  });

  it.each<[WriteKind, string]>([['edit', 'm2'], ['member', 'm1'], ['reorder', 'm1']])('an earlier %s of %s that is not answered is no reason to hold an answered edit', async (kind, modelId) => {
    onItsWay(kind, modelId);
    await title('First')(true);
    expect(holdPlan().holds).toEqual([]);
  });

  it('an answered edit that changes nothing any more is not a lost one', async () => {
    title('First');
    await trackWrite({ kind: 'edit', modelId: 'm1', sets: { nothing: (b) => b } }, () => Promise.resolve());
    expect(holdPlan().lost).toBe(false);
  });
});

it('R4: only a notice that was shown is dismissed: one found later is said', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  dismissGuardedLoad('m9'); // a Leave does this, notice or none
  reportGuardedLoad('m9', ['a rule'], true);
  expect(isGuardedLoad('m9')).toBe(true);
  dismissGuardedLoad('m9');
  reportGuardedLoad('m9', ['a rule'], true);
  expect(isGuardedLoad('m9')).toBe(false);
});

describe('an update that says what the page has already', () => {
  it('is the page’s own copy, whatever order its keys are in, and with it each part that is the same', () => {
    const page = { a: { x: 1, y: [1, { z: 2 }] }, b: { c: 1 }, d: null as unknown, none: undefined };
    expect(keepSame(page, { d: null, b: { c: 1 }, a: { y: [1, { z: 2 }], x: 1 } })).toBe(page);
    const next = keepSame(page, { a: { x: 1, y: [1, { z: 2 }] }, b: { c: 2 }, d: null, none: undefined });
    expect(next).toEqual({ ...page, b: { c: 2 } });
    expect(next.a).toBe(page.a);
  });
  it.each([
    [{ a: 1, b: 2 }, { a: 1 }], [{ a: 1 }, { a: 1, b: null }], [[1, 2], [1]], [[1], [1, 2]], [{}, []], [null, {}], [{ a: 0 }, { a: null }],
  ])('%j is not %j', (prev, next) => { expect(keepSame(prev, next)).toEqual(next); });
});
