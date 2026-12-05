// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LocalStorageAdapter } from '../LocalStorageAdapter';
import { uploadLocalToCloud, uploadOneModel, hasUploadedToCloud, clearHasUploadedFlag } from '../migration';
import {
  createModelDoc,
  createStructureDoc,
  createCollaboratorDoc,
  createResponseDoc,
} from '../../core/models/AHPModel';
import type { FirestoreAdapter } from '../FirestoreAdapter';
import type { ModelBundle } from '../FirestoreAdapter';

/**
 * Mock FirestoreAdapter that records calls. We do not touch real Firestore.
 */
function makeMockCloud() {
  const created: Array<{ modelId: string; bundle: ModelBundle }> = [];
  const existingIds = new Set<string>();

  const cloud = {
    async getModel(modelId: string) {
      if (existingIds.has(modelId)) {
        return { meta: {} as never, structure: {} as never };
      }
      return null;
    },
    async createModelFromBundle(modelId: string, bundle: ModelBundle) {
      created.push({ modelId, bundle });
      existingIds.add(modelId);
    },
  } as unknown as FirestoreAdapter;

  return { cloud, created, existingIds };
}

const LOCAL_UID = 'user-local-12345';
const FIREBASE_UID = 'firebase-uid-abcdef';

describe('uploadLocalToCloud', () => {
  let local: LocalStorageAdapter;

  beforeEach(() => {
    localStorage.clear();
    local = new LocalStorageAdapter();
    clearHasUploadedFlag();
  });

  it('rewrites local userId → firebase uid in all fields', async () => {
    // Seed one local model
    const meta = createModelDoc('Test Decision', 'Goal', LOCAL_UID);
    await local.createModel('m1', meta, createStructureDoc());
    await local.addCollaborator('m1', createCollaboratorDoc(LOCAL_UID, 'owner', true));
    await local.createResponse('m1', createResponseDoc(LOCAL_UID));
    await local.saveComparisons('m1', LOCAL_UID, 'criteria', { '0,1': 3 });

    const { cloud, created } = makeMockCloud();
    const result = await uploadLocalToCloud(local, cloud, LOCAL_UID, FIREBASE_UID);

    expect(result.uploaded).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.errors).toEqual([]);
    expect(created.length).toBe(1);

    const bundle = created[0]!.bundle;

    // meta.createdBy rewritten
    expect(bundle.meta.createdBy).toBe(FIREBASE_UID);

    // _originRef preserved (workspace UUID, never a userId)
    expect(bundle.meta._originRef).toBeTruthy();
    expect(bundle.meta._originRef).not.toBe(FIREBASE_UID);
    expect(bundle.meta._originRef).not.toBe(LOCAL_UID);

    // _changeLog has 'created' actor rewritten + appended 'uploaded' entry
    const changeLog = bundle.meta._changeLog;
    expect(changeLog.length).toBe(2);
    expect(changeLog[0]!.action).toBe('created');
    expect(changeLog[0]!.actor).toBe(FIREBASE_UID);
    expect(changeLog[1]!.action).toBe('uploaded');
    expect(changeLog[1]!.actor).toBe(FIREBASE_UID);

    // collaborators[].userId rewritten
    expect(bundle.collaborators.length).toBe(1);
    expect(bundle.collaborators[0]!.userId).toBe(FIREBASE_UID);
    expect(bundle.collaborators[0]!.role).toBe('owner');

    // responses map keyed by firebase uid, inner userId also rewritten
    expect(Object.keys(bundle.responses)).toEqual([FIREBASE_UID]);
    expect(bundle.responses[FIREBASE_UID]!.userId).toBe(FIREBASE_UID);
    expect(bundle.responses[FIREBASE_UID]!.criteriaMatrix).toEqual({ '0,1': 3 });

    // flag set
    expect(hasUploadedToCloud()).toBe(true);
  });

  it('skips models that already exist in cloud', async () => {
    const meta = createModelDoc('Existing', 'Goal', LOCAL_UID);
    await local.createModel('m1', meta, createStructureDoc());
    await local.addCollaborator('m1', createCollaboratorDoc(LOCAL_UID, 'owner', true));
    await local.createResponse('m1', createResponseDoc(LOCAL_UID));

    const { cloud, created, existingIds } = makeMockCloud();
    existingIds.add('m1');

    const result = await uploadLocalToCloud(local, cloud, LOCAL_UID, FIREBASE_UID);
    expect(result.uploaded).toBe(0);
    expect(result.skipped).toBe(1);
    expect(created.length).toBe(0);
  });

  it('records errors per-model and continues', async () => {
    const meta1 = createModelDoc('Good', 'Goal', LOCAL_UID);
    await local.createModel('m1', meta1, createStructureDoc());
    await local.addCollaborator('m1', createCollaboratorDoc(LOCAL_UID, 'owner', true));
    await local.createResponse('m1', createResponseDoc(LOCAL_UID));

    const meta2 = createModelDoc('Bad', 'Goal', LOCAL_UID);
    await local.createModel('m2', meta2, createStructureDoc());
    await local.addCollaborator('m2', createCollaboratorDoc(LOCAL_UID, 'owner', true));
    await local.createResponse('m2', createResponseDoc(LOCAL_UID));

    const cloud = {
      getModel: vi.fn().mockResolvedValue(null),
      createModelFromBundle: vi
        .fn()
        .mockImplementation(async (modelId: string) => {
          if (modelId === 'm2') throw new Error('simulated write failure');
        }),
    } as unknown as FirestoreAdapter;

    const result = await uploadLocalToCloud(local, cloud, LOCAL_UID, FIREBASE_UID);
    expect(result.uploaded).toBe(1);
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]!.modelId).toBe('m2');
  });

  it('treats PERMISSION_DENIED on getModel as not-exists', async () => {
    const meta = createModelDoc('Test', 'Goal', LOCAL_UID);
    await local.createModel('m1', meta, createStructureDoc());
    await local.addCollaborator('m1', createCollaboratorDoc(LOCAL_UID, 'owner', true));
    await local.createResponse('m1', createResponseDoc(LOCAL_UID));

    const cloud = {
      getModel: vi.fn().mockRejectedValue(new Error('PERMISSION_DENIED')),
      createModelFromBundle: vi.fn().mockResolvedValue(undefined),
    } as unknown as FirestoreAdapter;

    const result = await uploadLocalToCloud(local, cloud, LOCAL_UID, FIREBASE_UID);
    expect(result.uploaded).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.errors).toEqual([]);
  });
});

// ── v0.21.6 (A-01 E): the upload names only the uploader, says what failed, and sets the flag only on success ──

describe('uploadLocalToCloud — A-01 E', () => {
  let local: LocalStorageAdapter;
  const OLD_SESSION_ID = 'user-old-session-999'; // the same person, before ahp/sessionUserId was regenerated
  const OTHER_ID = 'someone-else-777';

  beforeEach(() => {
    localStorage.clear();
    local = new LocalStorageAdapter();
    clearHasUploadedFlag();
  });

  async function seedForeignOwnerModel(): Promise<void> {
    const meta = createModelDoc('Old browser decision', 'Goal', OLD_SESSION_ID);
    await local.createModel('mf', meta, createStructureDoc());
    await local.addCollaborator('mf', createCollaboratorDoc(OLD_SESSION_ID, 'owner', false));
    await local.addCollaborator('mf', createCollaboratorDoc(OTHER_ID, 'editor', true));
    await local.createResponse('mf', createResponseDoc(OLD_SESSION_ID));
    await local.saveComparisons('mf', OLD_SESSION_ID, 'criteria', { '0,1': 5 });
    await local.createResponse('mf', createResponseDoc(OTHER_ID));
    await local.saveComparisons('mf', OTHER_ID, 'criteria', { '0,1': 2 });
  }

  it('a decision holding a foreign collaborator id is uploaded naming exactly the uploader; other responses kept', async () => {
    await seedForeignOwnerModel();
    const { cloud, created } = makeMockCloud();

    const result = await uploadLocalToCloud(local, cloud, LOCAL_UID, FIREBASE_UID);

    expect(result).toEqual({ uploaded: 1, skipped: 0, errors: [] });
    const bundle = created[0]!.bundle;
    // collaborators[] (and so members) name only the uploader, as owner; the owner entry's isVoting is kept (P1).
    expect(bundle.collaborators).toEqual([{ userId: FIREBASE_UID, role: 'owner', isVoting: false }]);
    // The owner entry's response is re-keyed to the uploader; the other id's response is kept under its own id.
    expect(Object.keys(bundle.responses).sort()).toEqual([FIREBASE_UID, OTHER_ID].sort());
    expect(bundle.responses[FIREBASE_UID]!.userId).toBe(FIREBASE_UID);
    expect(bundle.responses[FIREBASE_UID]!.criteriaMatrix).toEqual({ '0,1': 5 });
    expect(bundle.responses[OTHER_ID]!.criteriaMatrix).toEqual({ '0,1': 2 });
    expect(bundle.responses).not.toHaveProperty(OLD_SESSION_ID);
    // createdBy and _changeLog actors equal to the owner entry's id become the uploader (P1b).
    expect(bundle.meta.createdBy).toBe(FIREBASE_UID);
    expect(bundle.meta._changeLog.every((e) => e.actor === FIREBASE_UID)).toBe(true);
  });

  it('a decision with no owner entry gets the uploader as a voting owner', async () => {
    const meta = createModelDoc('No owner', 'Goal', OTHER_ID);
    await local.createModel('mn', meta, createStructureDoc());
    await local.addCollaborator('mn', createCollaboratorDoc(OTHER_ID, 'editor', true));
    const { cloud, created } = makeMockCloud();

    await uploadLocalToCloud(local, cloud, LOCAL_UID, FIREBASE_UID);

    expect(created[0]!.bundle.collaborators).toEqual([{ userId: FIREBASE_UID, role: 'owner', isVoting: true }]);
    expect(created[0]!.bundle.meta.createdBy).toBe(OTHER_ID);
  });

  it('a failure leaves the flag unset and is returned with its title and reason', async () => {
    const meta = createModelDoc('Refused one', 'Goal', LOCAL_UID);
    await local.createModel('m1', meta, createStructureDoc());
    await local.addCollaborator('m1', createCollaboratorDoc(LOCAL_UID, 'owner', true));
    const cloud = {
      getModel: vi.fn().mockResolvedValue(null),
      createModelFromBundle: vi.fn().mockRejectedValue(new Error('network down')),
    } as unknown as FirestoreAdapter;

    const result = await uploadLocalToCloud(local, cloud, LOCAL_UID, FIREBASE_UID);

    expect(result.errors).toEqual([
      { modelId: 'm1', title: 'Refused one', reason: 'failed', error: 'network down' },
    ]);
    expect(hasUploadedToCloud()).toBe(false);
  });

  it('every decision uploaded sets the flag', async () => {
    const meta = createModelDoc('Fine', 'Goal', LOCAL_UID);
    await local.createModel('m1', meta, createStructureDoc());
    await local.addCollaborator('m1', createCollaboratorDoc(LOCAL_UID, 'owner', true));
    const { cloud } = makeMockCloud();

    await uploadLocalToCloud(local, cloud, LOCAL_UID, FIREBASE_UID);

    expect(hasUploadedToCloud()).toBe(true);
  });

  it("a create refused as not permitted is reported as another account's decision (P2-MIN)", async () => {
    const meta = createModelDoc('Held elsewhere', 'Goal', LOCAL_UID);
    await local.createModel('m1', meta, createStructureDoc());
    await local.addCollaborator('m1', createCollaboratorDoc(LOCAL_UID, 'owner', true));
    const createModelFromBundle = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }));
    const cloud = {
      getModel: vi.fn().mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' })),
      createModelFromBundle,
    } as unknown as FirestoreAdapter;

    const result = await uploadLocalToCloud(local, cloud, LOCAL_UID, FIREBASE_UID);

    expect(createModelFromBundle).toHaveBeenCalledTimes(1); // no retry under a fresh id
    expect(result.errors[0]).toMatchObject({ modelId: 'm1', title: 'Held elsewhere', reason: 'other-account' });
    expect(hasUploadedToCloud()).toBe(false);
  });

  it('a decision that cannot be read on this browser is a failure, not silently dropped', async () => {
    // An index row with no stored decision behind it.
    localStorage.setItem('ahp/modelIndex', JSON.stringify([{ modelId: 'ghost', title: 'Ghost', status: 'draft', createdAt: 1 }]));
    const { cloud, created } = makeMockCloud();

    const result = await uploadLocalToCloud(local, cloud, LOCAL_UID, FIREBASE_UID);

    expect(created).toEqual([]);
    expect(result.errors).toEqual([
      { modelId: 'ghost', title: 'Ghost', reason: 'unreadable', error: 'not found on this browser' },
    ]);
    expect(hasUploadedToCloud()).toBe(false);
  });
});

describe('uploadOneModel', () => {
  it('a decision the cloud already holds for this person is skipped, not written', async () => {
    localStorage.clear();
    const local = new LocalStorageAdapter();
    await local.createModel('m1', createModelDoc('Mine', 'Goal', LOCAL_UID), createStructureDoc());
    const { cloud, created, existingIds } = makeMockCloud();
    existingIds.add('m1');

    expect(await uploadOneModel(local, cloud, LOCAL_UID, FIREBASE_UID, 'm1')).toEqual({ status: 'skipped', modelId: 'm1' });
    expect(created).toEqual([]);
  });
});
