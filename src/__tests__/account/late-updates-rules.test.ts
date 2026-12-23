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
import type { AHPExportBundle } from '../../types/ahp';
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
  const apply = (b: AHPExportBundle) => b;
  const p = trackWrite({ kind, modelId, apply }, () => new Promise<void>((yes, no) => { answer = (well) => (well ? yes() : no(new Error('refused'))); }));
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
    expect(goals).toEqual(['Ben’s']);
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

describe('R3: a later edit that was answered, behind an earlier one that was not', () => {
  const title = () => holdPlan().holds.map((h) => h.bundle.meta.title);
  let page = bundle('Plan');
  beforeEach(() => {
    page = bundle('Plan');
    registerOpenDecision(() => ({ modelId: 'm1', bundle: page }));
  });
  const set = (value: string, run: () => Promise<void>) => {
    const p = trackWrite({ kind: 'edit', modelId: 'm1', apply: (b) => ({ ...b, meta: { ...b.meta, title: value } }) }, run);
    page = { ...page, meta: { ...page.meta, title: value } };
    return p.catch(() => {});
  };

  it('the earlier one failed: the hold has the later one, and the earlier does not come back over it', async () => {
    await set('First', () => Promise.reject(new Error('refused')));
    await set('Second', () => Promise.resolve());
    expect(title()).toEqual(['Second']);
    expect(holdPlan().lost).toBe(false);
    expect(await settlePendingWrites(50)).toBe('failed'); // the first is still unsent, as before
  });

  it('the earlier one is answered last: then nothing is left to hold', async () => {
    let answer!: () => void;
    const first = set('First', () => new Promise((r) => { answer = r; }));
    await set('Second', () => Promise.resolve());
    expect(title()).toEqual(['Second']);
    answer();
    await first;
    await soon();
    expect(holdPlan().holds).toEqual([]);
    expect(await settlePendingWrites(50)).toBe('ok');
  });

  it.each<[WriteKind, string]>([['edit', 'm2'], ['member', 'm1'], ['reorder', 'm1']])('an earlier %s of %s that is not answered is no reason to hold an answered edit', async (kind, modelId) => {
    onItsWay(kind, modelId);
    await set('First', () => Promise.resolve());
    expect(title()).toEqual([]);
    expect(holdPlan().holds).toEqual([]);
  });

  it('an answered edit that changes nothing any more is not a lost one', async () => {
    void set('First', () => new Promise(() => {}));
    await trackWrite({ kind: 'edit', modelId: 'm1', apply: (b) => b }, () => Promise.resolve());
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
