// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T4: I5, I6, I7 and the move (ACCOUNT-CONTRACT §7, §14), against the fake that refuses a `get` of a missing
 * project exactly as the rules do (fakeFirestore.test.ts is its control). A retry, a double click and an interrupted move
 * never make two account decisions, and never write to one that existed before the first attempt.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { fake, replaceFakeDb, resetFake, readDoc, seedDoc } from '../fakes/fakeFirestore';
import { resetAuth, emitAuth, makeUser } from '../fakes/fakeAuth';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { computeCandidates, dropOrphanKeptRecords, finishMoves, moveOne, resolveRecords, type Candidate } from '../../account/upload';
import { fingerprint, getRecord, putRecord, readMovedLine } from '../../account/records';
import { endSession } from '../../account/sessionEnd';
import { getSessionUserId } from '../../hooks/useSession';
import { hasUnconfirmedWrites } from '../../account/pendingWrites';
import { seedAccountDecision, seedBrowserDecision } from './harness';

const UID = 'ana';
const LOCAL = 'user-local-1';

const ownedDocs = () => [...fake.docs.keys()].filter((k) => k.startsWith('spertahp_projects/') && readDoc(k)?.['owner'] === UID);
const browserIds = async () => (await new LocalStorageAdapter().listModels()).map((m) => m.modelId);
const cand = (id: string, title = 'Laptop'): Candidate => ({ kind: 'browser', key: id, id, title, createdAt: 1, mayAlready: false, dismissed: false, counted: true });
/** What the shared steps do to a move in flight: the session ends and the instance is replaced (v0.23.2). */
async function sessionEnds(): Promise<void> {
  endSession();
  await replaceFakeDb();
}

beforeEach(() => {
  localStorage.clear();
  resetFake();
  resetAuth();
  emitAuth(makeUser(UID));
});
afterEach(() => vi.useRealTimers());

describe('T4: the move', () => {
  it('moves into a NEW account decision; the browser copy stays until Close, then goes (D6, D9, I6)', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const out = await moveOne(UID, new FirestoreAdapter(UID), cand(id), LOCAL);
    expect(out.status).toBe('moved');
    const accountId = out.status === 'moved' ? out.accountId : '';
    expect(accountId).not.toBe(id);
    // The account copy is complete (one document: structure, collaborators, responses) BEFORE the browser copy goes.
    const doc = readDoc(`spertahp_projects/${accountId}`)!;
    expect(doc['title']).toBe('Laptop');
    expect(Object.keys(doc['responses'] as object)).toEqual([UID]);
    expect(await browserIds()).toEqual([id]);
    await finishMoves(UID, [id], false);
    expect(await browserIds()).toEqual([]);
    expect(getRecord(UID, id)).toBeNull();
  });

  it('a double click makes one account decision (I7)', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    const [a, b] = await Promise.all([moveOne(UID, cloud, cand(id), LOCAL), moveOne(UID, cloud, cand(id), LOCAL)]);
    expect(a).toEqual(b);
    expect(ownedDocs()).toHaveLength(1);
  });

  it('interrupted before the create (offline): pending; the retry at load creates it once and finishes the move (I7)', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    fake.offline = true;
    const out = await moveOne(UID, cloud, cand(id), LOCAL);
    expect(out).toMatchObject({ status: 'failed', reason: 'unreachable' });
    expect(getRecord(UID, id)?.state).toBe('pending');
    expect(await computeCandidates(UID, [])).toEqual([]); // a pending item is not a candidate
    fake.offline = false;
    await resolveRecords(UID, cloud);
    await resolveRecords(UID, cloud);
    expect(ownedDocs()).toHaveLength(1);
    expect(await browserIds()).toEqual([]);
  });

  it('interrupted after the create, before `moved`: the retry finds it and never creates or writes again (I5, I7)', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    seedAccountDecision('minted-1', 'Laptop', UID);
    putRecord(UID, id, { accountId: 'minted-1', at: 1, fp: fingerprint(id), state: 'pending' });
    fake.log = [];
    await resolveRecords(UID, new FirestoreAdapter(UID));
    expect(fake.log).toEqual([]);
    expect(ownedDocs()).toEqual(['spertahp_projects/minted-1']);
    expect(await browserIds()).toEqual([]);
  });

  it('`moved` found at load with the browser copy present: the removal is completed', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    putRecord(UID, id, { accountId: 'minted-2', at: 1, fp: fingerprint(id), state: 'moved' });
    await resolveRecords(UID, new FirestoreAdapter(UID));
    expect(await browserIds()).toEqual([]);
    expect(getRecord(UID, id)).toBeNull();
  });

  it('never writes to a decision that existed before: a same-id copy moves under a new id (I5)', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL, 'same-id-1');
    seedAccountDecision(id, 'Old account copy', UID);
    const before = readDoc(`spertahp_projects/${id}`);
    fake.log = [];
    const out = await moveOne(UID, new FirestoreAdapter(UID), cand(id), LOCAL);
    expect(out.status).toBe('moved');
    expect(fake.log.some((l) => l.endsWith(`/${id}`))).toBe(false);
    expect(readDoc(`spertahp_projects/${id}`)).toEqual(before);
    expect(ownedDocs()).toHaveLength(2);
  });

  it('P1 (v0.23.2): a pending item edited before the retry: nothing is created, the record goes, the edit is a candidate', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    fake.offline = true;
    await moveOne(UID, cloud, cand(id), LOCAL);
    expect(getRecord(UID, id)?.state).toBe('pending');
    expect(getRecord(UID, id)).not.toHaveProperty('bundle'); // the record holds no content (P1)
    fake.offline = false;
    await new LocalStorageAdapter().updateModel(id, { title: 'Laptop, edited' });
    await resolveRecords(UID, cloud);
    expect(ownedDocs()).toHaveLength(0);
    expect(getRecord(UID, id)).toBeNull();
    expect(await browserIds()).toEqual([id]);
    expect((await computeCandidates(UID, [])).map((c) => c.key)).toEqual([id]);
  });

  it('R1-load: create landed, then edited signed out; at the next sign-in the browser copy stays, a candidate', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    expect((await moveOne(UID, cloud, cand(id), LOCAL)).status).toBe('moved'); // the page closed before Close
    await new LocalStorageAdapter().updateModel(id, { title: 'Laptop, edited signed out' });
    await resolveRecords(UID, cloud);
    expect(await browserIds()).toEqual([id]);
    expect(getRecord(UID, id)).toBeNull();
    expect(ownedDocs()).toHaveLength(1); // no second create
    expect((await computeCandidates(UID, [])).map((c) => c.key)).toEqual([id]);
    expect(readMovedLine()).toBeNull();
  });

  it('R1-close: edited in another tab during the move; Close leaves it, a candidate', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    await moveOne(UID, cloud, cand(id), LOCAL);
    await new LocalStorageAdapter().updateModel(id, { title: 'Laptop, edited in tab 2' });
    expect(await finishMoves(UID, [id], false)).toBe(0);
    expect(await browserIds()).toEqual([id]);
    expect(getRecord(UID, id)).toBeNull();
    expect((await computeCandidates(UID, [])).map((c) => c.key)).toEqual([id]);
  });

  it('R1-retry: a resumed move whose create had landed, edited since: the browser copy stays', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    await moveOne(UID, cloud, cand(id), LOCAL);
    const rec = getRecord(UID, id)!;
    putRecord(UID, id, { ...rec, state: 'pending' }); // the create landed; the page closed before `moved`
    await new LocalStorageAdapter().updateModel(id, { title: 'Laptop, edited' });
    await resolveRecords(UID, cloud);
    expect(ownedDocs()).toHaveLength(1);
    expect(await browserIds()).toEqual([id]);
  });

  it('P3: Close that leaves the list non-empty still writes the moved line, and a later move adds to it (C5)', async () => {
    const a = await seedBrowserDecision('Laptop', LOCAL);
    const b = await seedBrowserDecision('Vendor', LOCAL);
    await seedBrowserDecision('Stays', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    await moveOne(UID, cloud, cand(a), LOCAL);
    await finishMoves(UID, [a], false);
    expect(readMovedLine()?.n).toBe(1);
    await moveOne(UID, cloud, cand(b, 'Vendor'), LOCAL);
    await finishMoves(UID, [b], false);
    expect(readMovedLine()?.n).toBe(2);
  });

  it('P3: a `moved` record resolved at load writes the moved line too', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    await seedBrowserDecision('Stays', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    await moveOne(UID, cloud, cand(id), LOCAL);
    await resolveRecords(UID, cloud);
    expect(readMovedLine()?.n).toBe(1);
  });

  it('K3: two moves of one item at once (two tabs, or a double click) make one account decision', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const [a, b] = await Promise.all([
      moveOne(UID, new FirestoreAdapter(UID), cand(id), LOCAL),
      moveOne(UID, new FirestoreAdapter(UID), cand(id), LOCAL),
    ]);
    expect([a.status, b.status]).toEqual(['moved', 'moved']);
    expect(ownedDocs()).toHaveLength(1);
  });

  it('-02: a move whose create hangs when the session ends gives up, releases the lock, and leaves `pending`', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    fake.writes = 'hang';
    const moving = moveOne(UID, new FirestoreAdapter(UID), cand(id), LOCAL);
    await new Promise((r) => setTimeout(r, 10));
    expect(hasUnconfirmedWrites()).toBe(false); // -03: the move's create is never a pending write to hold
    await sessionEnds();
    expect(await moving).toMatchObject({ status: 'failed', reason: 'unreachable' });
    expect(getRecord(UID, id)?.state).toBe('pending');
    // The lock is free: the next session's phase in this page runs at once, and completes the move exactly once.
    fake.writes = 'ok';
    await resolveRecords(UID, new FirestoreAdapter(UID), LOCAL);
    expect(ownedDocs()).toHaveLength(1);
    expect(await browserIds()).toEqual([]);
  }, 3000);

  it('-16: a resumed move builds the same account decision as an interactive move (no falsifier: stated)', async () => {
    // One moment for both: `lastModifiedAt` is compared below, and two made 1 ms apart differ in it (v0.23.7). The clock
    // is held only while they are made, not for the two moves.
    vi.useFakeTimers({ toFake: ['Date'], now: 1_700_000_000_000 });
    const a = await seedBrowserDecision('Same', LOCAL);
    const b = await seedBrowserDecision('Same', LOCAL);
    vi.useRealTimers();
    const cloud = new FirestoreAdapter(UID);
    const out = await moveOne(UID, cloud, cand(a, 'Same'), LOCAL);
    if (out.status !== 'moved') throw new Error('the interactive move did not move');
    putRecord(UID, b, { accountId: 'model-b-resumed', at: 1, fp: fingerprint(b), state: 'pending' });
    await resolveRecords(UID, cloud, getSessionUserId());
    const pick = (d: Record<string, unknown> | undefined) => [d?.['collaborators'], d?.['responses'], d?.['createdBy']];
    const interactive = readDoc(`spertahp_projects/${out.accountId}`);
    expect(pick(readDoc('spertahp_projects/model-b-resumed'))).toEqual(pick(interactive));
  });

  it('K4: another account’s `pending` item is not a candidate for this account', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    putRecord('ben', id, { accountId: 'model-x', at: 1, fp: fingerprint(id), state: 'pending' });
    expect(await computeCandidates(UID, [])).toEqual([]);
  });

  it('P6: an unreadable decision (no meta, bad meta, a bad response) is never listed or counted', async () => {
    const ok = await seedBrowserDecision('Fine', LOCAL);
    const noMeta = await seedBrowserDecision('No meta', LOCAL);
    const badMeta = await seedBrowserDecision('Bad meta', LOCAL);
    const badResponse = await seedBrowserDecision('Bad response', LOCAL);
    localStorage.removeItem(`ahp/models/${noMeta}/meta`);
    localStorage.setItem(`ahp/models/${badMeta}/meta`, '{not json');
    localStorage.setItem(`ahp/models/${badResponse}/responses/${LOCAL}`, '{not json');
    expect((await computeCandidates(UID, [])).map((c) => c.key)).toEqual([ok]);
  });

  it('P5: a `kept` record whose copy was deleted goes at the per-account phase (this account) and at §9.3 (any)', async () => {
    const a = await seedBrowserDecision('Laptop', LOCAL);
    const b = await seedBrowserDecision('Vendor', LOCAL);
    putRecord(UID, a, { accountId: 'model-a', at: 1, fp: fingerprint(a), state: 'kept' });
    putRecord('ben', b, { accountId: 'model-b', at: 1, fp: fingerprint(b), state: 'kept' });
    await new LocalStorageAdapter().deleteModel(a);
    await new LocalStorageAdapter().deleteModel(b);
    await resolveRecords(UID, new FirestoreAdapter(UID));
    expect(getRecord(UID, a)).toBeNull();
    expect(getRecord('ben', b)).not.toBeNull(); // another account's: not this phase's
    dropOrphanKeptRecords();
    expect(getRecord('ben', b)).toBeNull();
  });

  it('a kept copy is not a candidate until it is edited, and then moves as a new decision', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    await moveOne(UID, cloud, cand(id), LOCAL);
    await finishMoves(UID, [id], true);
    expect(getRecord(UID, id)?.state).toBe('kept');
    expect(await computeCandidates(UID, [])).toEqual([]);
    await new LocalStorageAdapter().updateModel(id, { title: 'Laptop v2' });
    expect((await computeCandidates(UID, [])).map((c) => c.key)).toEqual([id]);
    await moveOne(UID, cloud, cand(id, 'Laptop v2'), LOCAL);
    expect(ownedDocs()).toHaveLength(2);
  });

  it('-07 (v0.23.2, blind PR review): "Keep a copy" after an edit during the move: the copy is a candidate again (§7.4)', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    await moveOne(UID, cloud, cand(id), LOCAL);
    const sent = getRecord(UID, id)?.fp;
    await new LocalStorageAdapter().updateModel(id, { title: 'Laptop, edited in tab 2' }); // never reached the account
    expect(fingerprint(id)).not.toBe(sent); // the premise: the copy differs from what the move sent
    await finishMoves(UID, [id], true);
    expect(getRecord(UID, id)).toMatchObject({ state: 'kept', fp: sent }); // the fingerprint of what the move sent
    expect((await computeCandidates(UID, [])).map((c) => c.key)).toEqual([id]);
  });

  it('the fake refuses a get of a missing decision: what makes "refused = absent" safe for an id this account minted', async () => {
    await expect(new FirestoreAdapter(UID).getModel('never-minted')).rejects.toMatchObject({ code: 'permission-denied' });
    seedDoc('spertahp_projects/theirs', { owner: 'ben', members: { ben: 'owner' } });
    await expect(new FirestoreAdapter(UID).getModel('theirs')).rejects.toMatchObject({ code: 'permission-denied' });
  });
});
