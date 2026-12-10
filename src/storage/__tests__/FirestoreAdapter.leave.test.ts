// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.21.7 (A-01 C): the Leave write is exactly one of the two shapes the landing rules admit (v2.15.14):
 *   - two-key: `members.<uid>` deleted, and the stored `collaborators[]` without the leaver's one entry (LA, LA2);
 *   - members-only: `members.<uid>` deleted alone (K6, KC6), when the stored list has zero or several entries for the
 *     leaver, or once more when the two-key form is refused (KC4).
 * Nothing else in the write (no updatedAt, no schemaVersion), the stored list read RAW, never the cloud delete.
 *
 * Same vi.mock pattern as FirestoreAdapter.a01-create.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const DELETE = '__DELETE__';
const txUpdate = vi.fn();
const updateDocMock = vi.fn(async (..._args: unknown[]) => undefined);
const deleteDocMock = vi.fn(async (..._args: unknown[]) => undefined);
let stored: Record<string, unknown> | null = null;
/** When set, the transaction rejects with this after its callback ran (the server refused its write). */
let txRejection: unknown = null;

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, col: string, id: string) => ({ col, id }),
  getDoc: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: (...args: unknown[]) => updateDocMock(...args),
  deleteDoc: (...args: unknown[]) => deleteDocMock(...args),
  deleteField: () => DELETE,
  collection: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  getDocs: vi.fn(),
  getDocsFromServer: vi.fn(),
  onSnapshot: vi.fn(),
  writeBatch: vi.fn(),
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) => {
    const tx = {
      get: async () => ({ exists: () => stored !== null, data: () => stored }),
      update: (...args: unknown[]) => txUpdate(...args),
    };
    await fn(tx);
    if (txRejection) throw txRejection;
  },
}));

vi.mock('../../lib/firebase', () => ({ getDb: () => ({ __mock: true }) }));
vi.mock('../../lib/callables', () => ({
  callRevokeInvite: vi.fn(),
  callResendInvite: vi.fn(),
  callUpdateInvite: vi.fn(),
}));

import { FirestoreAdapter } from '../FirestoreAdapter';
import { LeaveRefusal } from '../../lib/leaveDecision';

const ME = 'member-uid';
const OWNER = 'owner-uid';
const REF = { col: 'spertahp_projects', id: 'm1' };

function seed(collaborators: unknown, members: Record<string, string> = { [OWNER]: 'owner', [ME]: 'editor' }, owner = OWNER) {
  stored = {
    owner,
    members,
    collaborators,
    title: 'T',
    responses: { [ME]: { userId: ME } },
  };
}

const firestoreError = (code: string) => Object.assign(new Error(code), { code });

beforeEach(() => {
  vi.clearAllMocks();
  stored = null;
  txRejection = null;
});

describe('leaveModel: the write is exactly the shape the rules admit', () => {
  it('one stored entry for the leaver: the two-key form, the stored list without that entry, and nothing else', async () => {
    // Two stored entries the read guard would change: a string isVoting (it would write `false`) and a role outside
    // the three (it would set the entry aside). A raw read writes both back exactly; a guarded one would send a list
    // that differs in more than the leaver's entry, which the rules refuse.
    // ⚠️ The expectation is written as fresh literals, never as the seeded objects: the guard normalises IN PLACE,
    // so comparing against the seeded references would hide exactly the change this test exists to catch (measured:
    // falsifier F6 passed against the first version of this test).
    seed([
      { userId: OWNER, role: 'owner', isVoting: 'yes' },
      { userId: ME, role: 'editor', isVoting: true },
      { userId: 'legacy', role: 'collaborator', isVoting: true },
    ]);

    await new FirestoreAdapter(ME).leaveModel('m1');

    expect(txUpdate).toHaveBeenCalledTimes(1);
    const [ref, payload] = txUpdate.mock.calls[0]!;
    expect(ref).toEqual(REF);
    expect(payload).toStrictEqual({
      [`members.${ME}`]: DELETE,
      collaborators: [
        { userId: OWNER, role: 'owner', isVoting: 'yes' },
        { userId: 'legacy', role: 'collaborator', isVoting: true },
      ],
    });
    expect(Object.keys(payload as object).sort()).toEqual(['collaborators', `members.${ME}`]);
    expect(updateDocMock).not.toHaveBeenCalled();
    expect(deleteDocMock).not.toHaveBeenCalled();
  });

  it('no stored entry for the leaver: the members-only form', async () => {
    seed([{ userId: OWNER, role: 'owner', isVoting: true }]);
    await new FirestoreAdapter(ME).leaveModel('m1');
    expect(txUpdate.mock.calls).toEqual([[REF, { [`members.${ME}`]: DELETE }]]);
    expect(deleteDocMock).not.toHaveBeenCalled();
  });

  it('two stored entries for the leaver (an owner-made duplicate, KO): the members-only form', async () => {
    const mine = { userId: ME, role: 'editor', isVoting: true };
    seed([{ userId: OWNER, role: 'owner', isVoting: true }, mine, { ...mine }]);
    await new FirestoreAdapter(ME).leaveModel('m1');
    expect(txUpdate.mock.calls).toEqual([[REF, { [`members.${ME}`]: DELETE }]]);
  });

  it('no collaborators field at all: the members-only form', async () => {
    seed(undefined);
    await new FirestoreAdapter(ME).leaveModel('m1');
    expect(txUpdate.mock.calls).toEqual([[REF, { [`members.${ME}`]: DELETE }]]);
  });

  it('two-key form refused (permission-denied): the members-only form is sent once, as a plain update', async () => {
    seed([{ userId: OWNER, role: 'owner', isVoting: true }, { userId: ME, role: 'editor', isVoting: true }]);
    txRejection = firestoreError('permission-denied');
    await new FirestoreAdapter(ME).leaveModel('m1');
    expect(updateDocMock.mock.calls).toEqual([[REF, { [`members.${ME}`]: DELETE }]]);
  });

  it('the fallback refused too: the refusal propagates, and nothing more is sent', async () => {
    seed([{ userId: OWNER, role: 'owner', isVoting: true }, { userId: ME, role: 'editor', isVoting: true }]);
    txRejection = firestoreError('permission-denied');
    updateDocMock.mockRejectedValueOnce(firestoreError('permission-denied'));
    await expect(new FirestoreAdapter(ME).leaveModel('m1')).rejects.toMatchObject({ code: 'permission-denied' });
    expect(updateDocMock).toHaveBeenCalledTimes(1);
    expect(deleteDocMock).not.toHaveBeenCalled();
  });

  it('two-key form failing for another reason (unavailable): no fallback; the error propagates', async () => {
    seed([{ userId: OWNER, role: 'owner', isVoting: true }, { userId: ME, role: 'editor', isVoting: true }]);
    txRejection = firestoreError('unavailable');
    await expect(new FirestoreAdapter(ME).leaveModel('m1')).rejects.toMatchObject({ code: 'unavailable' });
    expect(updateDocMock).not.toHaveBeenCalled();
  });

  it('members-only form refused: no second attempt', async () => {
    seed([{ userId: OWNER, role: 'owner', isVoting: true }]);
    txRejection = firestoreError('permission-denied');
    await expect(new FirestoreAdapter(ME).leaveModel('m1')).rejects.toMatchObject({ code: 'permission-denied' });
    expect(updateDocMock).not.toHaveBeenCalled();
  });
});

describe('leaveModel: who may leave is the `owner` field, not the role', () => {
  it('the owner field: refused before any write', async () => {
    seed([{ userId: ME, role: 'owner', isVoting: true }], { [ME]: 'owner' }, ME);
    const err = await new FirestoreAdapter(ME).leaveModel('m1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LeaveRefusal);
    expect((err as LeaveRefusal).code).toBe('owner');
    expect(txUpdate).not.toHaveBeenCalled();
    expect(updateDocMock).not.toHaveBeenCalled();
  });

  it("the role 'owner' without the owner field: leaves like anyone else", async () => {
    seed(
      [{ userId: OWNER, role: 'owner', isVoting: true }, { userId: ME, role: 'owner', isVoting: true }],
      { [OWNER]: 'owner', [ME]: 'owner' },
    );
    await new FirestoreAdapter(ME).leaveModel('m1');
    expect(txUpdate.mock.calls).toEqual([
      [REF, { [`members.${ME}`]: DELETE, collaborators: [{ userId: OWNER, role: 'owner', isVoting: true }] }],
    ]);
  });

  it('not a member (already removed): refused before any write', async () => {
    seed([{ userId: OWNER, role: 'owner', isVoting: true }], { [OWNER]: 'owner' });
    const err = await new FirestoreAdapter(ME).leaveModel('m1').catch((e: unknown) => e);
    expect((err as LeaveRefusal).code).toBe('not-member');
    expect(txUpdate).not.toHaveBeenCalled();
  });

  it('the decision is gone: refused as not a member, before any write', async () => {
    const err = await new FirestoreAdapter(ME).leaveModel('m1').catch((e: unknown) => e);
    expect((err as LeaveRefusal).code).toBe('not-member');
    expect(txUpdate).not.toHaveBeenCalled();
  });
});
