// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T4: I5, I6, I7 and the move (ACCOUNT-CONTRACT §7, §14), against the fake that refuses a `get` of a missing
 * project exactly as the rules do (fakeFirestore.test.ts is its control). A retry, a double click and an interrupted move
 * never make two account decisions, and never write to one that existed before the first attempt.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { fake, resetFake, readDoc, seedDoc } from '../fakes/fakeFirestore';
import { resetAuth, emitAuth, makeUser } from '../fakes/fakeAuth';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { computeCandidates, finishMoves, moveOne, resolveRecords, type Candidate } from '../../account/upload';
import { fingerprint, getRecord, putRecord } from '../../account/records';
import { seedAccountDecision, seedBrowserDecision } from './harness';

const UID = 'ana';
const LOCAL = 'user-local-1';

const ownedDocs = () => [...fake.docs.keys()].filter((k) => k.startsWith('spertahp_projects/') && readDoc(k)?.['owner'] === UID);
const browserIds = async () => (await new LocalStorageAdapter().listModels()).map((m) => m.modelId);
const cand = (id: string, title = 'Laptop'): Candidate => ({ kind: 'browser', key: id, id, title, createdAt: 1, mayAlready: false, dismissed: false });

beforeEach(() => {
  localStorage.clear();
  resetFake();
  resetAuth();
  emitAuth(makeUser(UID));
});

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
    putRecord(UID, id, { accountId: 'minted-1', at: 1, fp: fingerprint(id), state: 'pending', bundle: undefined });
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

  it('a pending item edited before the retry: the account decision is completed as recorded; the edit stays a candidate', async () => {
    const id = await seedBrowserDecision('Laptop', LOCAL);
    const cloud = new FirestoreAdapter(UID);
    fake.offline = true;
    await moveOne(UID, cloud, cand(id), LOCAL);
    fake.offline = false;
    await new LocalStorageAdapter().updateModel(id, { title: 'Laptop, edited' });
    await resolveRecords(UID, cloud);
    const docs = ownedDocs();
    expect(docs).toHaveLength(1);
    expect(readDoc(docs[0]!)?.['title']).toBe('Laptop');
    expect(await browserIds()).toEqual([id]);
    expect((await computeCandidates(UID, [])).map((c) => c.key)).toEqual([id]);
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

  it('the fake refuses a get of a missing decision: what makes "refused = absent" safe for an id this account minted', async () => {
    await expect(new FirestoreAdapter(UID).getModel('never-minted')).rejects.toMatchObject({ code: 'permission-denied' });
    seedDoc('spertahp_projects/theirs', { owner: 'ben', members: { ben: 'owner' } });
    await expect(new FirestoreAdapter(UID).getModel('theirs')).rejects.toMatchObject({ code: 'permission-denied' });
  });
});
