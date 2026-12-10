// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.21.6 (A-01 E). Two adapter facts the upload and the sign-out warning rest on:
 *  1. `createModelFromBundle` names ONLY its creator in `members`, whatever the bundle's collaborators say. The landing
 *     rules will require `members.size() == 1` on every AHP create; until v0.21.6 this map was built from the bundle.
 *  2. `listModelIdsFromServer` reads from the SERVER, with the membership filter the `list` rule requires, and rejects
 *     offline. `getDocs` would answer from the memory cache, empty at a cold load, and every local decision would then
 *     look absent from the cloud and be offered for upload.
 *
 * Same vi.mock pattern as FirestoreAdapter.query-shape.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const whereMock = vi.fn((...args: unknown[]) => ({ __where: args }));
const setDocMock = vi.fn(async (..._args: unknown[]) => undefined);
const getDocsMock = vi.fn(async (..._args: unknown[]) => ({ docs: [], forEach: () => {} }));
const getDocsFromServerMock = vi.fn(async (..._args: unknown[]) => ({
  forEach: (fn: (s: { id: string }) => void) => {
    fn({ id: 'cloud-1' });
    fn({ id: 'cloud-2' });
  },
}));

vi.mock('firebase/firestore', () => ({
  doc: (db: unknown, col: string, id: string) => ({ db, col, id }),
  getDoc: vi.fn(),
  setDoc: (...args: unknown[]) => setDocMock(...args),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  deleteField: () => '__DELETE__',
  collection: (_db: unknown, path: string) => ({ __col: path }),
  query: (...args: unknown[]) => ({ __query: args }),
  where: (...args: unknown[]) => whereMock(...args),
  getDocs: (...args: unknown[]) => getDocsMock(...args),
  getDocsFromServer: (...args: unknown[]) => getDocsFromServerMock(...args),
  onSnapshot: vi.fn(),
  writeBatch: vi.fn(() => ({ update: vi.fn(), commit: vi.fn() })),
  runTransaction: vi.fn(),
}));

vi.mock('../../lib/firebase', () => ({ getDb: () => ({ __mock: true }) }));

vi.mock('../../lib/callables', () => ({
  callRevokeInvite: vi.fn(),
  callResendInvite: vi.fn(),
  callUpdateInvite: vi.fn(),
}));

import { FirestoreAdapter } from '../FirestoreAdapter';
import { createModelDoc, createStructureDoc, createResponseDoc } from '../../core/models/AHPModel';

const UID = 'uploader-uid';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('createModelFromBundle names only its creator in members (A-01)', () => {
  it('writes members {uid: owner} even when the bundle lists other collaborators', async () => {
    await new FirestoreAdapter(UID).createModelFromBundle('m1', {
      meta: createModelDoc('T', 'G', UID),
      structure: createStructureDoc(),
      collaborators: [
        { userId: UID, role: 'owner', isVoting: true },
        { userId: 'someone-else', role: 'owner', isVoting: true },
        { userId: 'an-editor', role: 'editor', isVoting: true },
      ],
      responses: { [UID]: createResponseDoc(UID) },
      synthesis: null,
    });

    expect(setDocMock).toHaveBeenCalledTimes(1);
    const payload = setDocMock.mock.calls[0]![1] as Record<string, unknown>;
    expect(payload['members']).toEqual({ [UID]: 'owner' });
    expect(payload['owner']).toBe(UID);
  });
});

describe('listModelsFromServer (ACCT26: the first account load, I11)', () => {
  it('reads from the server with the membership filter, never from the cache', async () => {
    getDocsFromServerMock.mockResolvedValueOnce({
      forEach: (fn: (s: { id: string; data: () => Record<string, unknown> }) => void) => {
        for (const id of ['cloud-1', 'cloud-2']) {
          fn({
            id,
            data: () => ({
              owner: UID,
              members: { [UID]: 'owner' },
              title: id,
              status: 'draft',
              createdAt: 1,
              _originRef: 'ws-1',
            }),
          });
        }
      },
    });
    const entries = await new FirestoreAdapter(UID).listModelsFromServer();

    expect(entries.map((e) => e.modelId)).toEqual(['cloud-1', 'cloud-2']);
    expect(entries[0]?.originRef).toBe('ws-1');
    expect(getDocsFromServerMock).toHaveBeenCalledTimes(1);
    expect(getDocsMock).not.toHaveBeenCalled();
    expect(whereMock.mock.calls).toEqual([[`members.${UID}`, 'in', ['owner', 'editor', 'viewer']]]);
  });

  it('offline: rejects, never an empty cached list', async () => {
    getDocsFromServerMock.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
    await expect(new FirestoreAdapter(UID).listModelsFromServer()).rejects.toThrow('offline');
  });
});
