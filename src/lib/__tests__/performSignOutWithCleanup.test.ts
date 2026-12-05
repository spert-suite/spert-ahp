// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  registerSignOutCleanup,
  clearSignOutCleanupRegistry,
} from '../signOutCleanupRegistry';

const signOutSpy = vi.fn().mockResolvedValue(undefined);

vi.mock('firebase/auth', () => ({
  signOut: (...args: unknown[]) => signOutSpy(...args),
}));

vi.mock('../firebase', () => ({
  auth: { __mock: true },
  db: null,
  functions: null,
  isFirebaseAvailable: false,
}));

// Lesson 21 — completeness mock for the callable wrapper layer. The
// performSignOutWithCleanup module under test does not import these,
// but the vi.mock pattern is intended to cover the entire surface that
// transitively-imported invitation code might reach. Without this
// mock, a future test added under the same firebase mock that
// happened to touch invitation flow would fail with
// "Firebase Functions is not initialized" out of requireFunctions().
vi.mock('../callables', () => ({
  requireFunctions: vi.fn(() => {
    throw new Error('Firebase Functions is not initialized — VITE_FIREBASE_* env vars are missing.');
  }),
  callSendInvitationEmail: vi.fn(() =>
    Promise.reject(new Error('Firebase Functions is not initialized')),
  ),
  callClaimPendingInvitations: vi.fn(() =>
    Promise.reject(new Error('Firebase Functions is not initialized')),
  ),
  callRevokeInvite: vi.fn(() =>
    Promise.reject(new Error('Firebase Functions is not initialized')),
  ),
  callResendInvite: vi.fn(() =>
    Promise.reject(new Error('Firebase Functions is not initialized')),
  ),
  callUpdateInvite: vi.fn(() =>
    Promise.reject(new Error('Firebase Functions is not initialized')),
  ),
}));

// Import AFTER mocks
import { performSignOutWithCleanup } from '../performSignOutWithCleanup';
import {
  clearConfirmedCloudIds,
  getConfirmedCloudIds,
  recordConfirmedCloudIds,
} from '../../storage/confirmedCloudIds';
import {
  getSynthesisGeneration,
  resetSynthesisGenerationForTests,
} from '../synthesisGeneration';

describe('performSignOutWithCleanup', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearSignOutCleanupRegistry();
    signOutSpy.mockClear();
    resetSynthesisGenerationForTests(); // isolate generation counter per test
  });

  it('clears consent, PII, migration flag, runs registry, then calls firebaseSignOut', async () => {
    localStorage.setItem('ahp/tos-accepted-version', '04-05-2026');
    localStorage.setItem('ahp/tos-write-pending', 'true');
    localStorage.setItem('ahp/exportAttribution', JSON.stringify({ name: 'A', identifier: 'a' }));
    localStorage.setItem('ahp/hasUploadedToCloud', 'true');

    const order: string[] = [];
    registerSignOutCleanup(() => {
      order.push('registry-cb');
      // At the moment the registry runs, the per-user keys should already be cleared
      expect(localStorage.getItem('ahp/exportAttribution')).toBeNull();
      expect(localStorage.getItem('ahp/hasUploadedToCloud')).toBeNull();
      expect(localStorage.getItem('ahp/tos-accepted-version')).toBeNull();
    });

    await performSignOutWithCleanup();

    expect(order).toEqual(['registry-cb']);
    expect(localStorage.getItem('ahp/tos-accepted-version')).toBeNull();
    expect(localStorage.getItem('ahp/tos-write-pending')).toBeNull();
    expect(localStorage.getItem('ahp/exportAttribution')).toBeNull();
    expect(localStorage.getItem('ahp/hasUploadedToCloud')).toBeNull();
    expect(signOutSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps both notice preferences, in local and cloud mode (v0.18.46)', async () => {
    for (const mode of ['local', 'cloud']) {
      localStorage.clear();
      localStorage.setItem('ahp/storageMode', mode);
      localStorage.setItem('spert_firstRun_seen', 'true');
      localStorage.setItem('ahp/suppressLocalStorageWarning', 'true');
      localStorage.setItem('ahp/exportAttribution', JSON.stringify({ name: 'A', identifier: 'a' }));
      await performSignOutWithCleanup();
      // Control: the same run still clears a per-user key, so the run happened.
      expect(localStorage.getItem('ahp/exportAttribution')).toBeNull();
      expect(localStorage.getItem('spert_firstRun_seen')).toBe('true');
      expect(localStorage.getItem('ahp/suppressLocalStorageWarning')).toBe('true');
    }
  });

  // v0.21.3 (WI-3 ruling R12): the v0.15.0 test "clears the sessionStorage invite token (finding #5)" MOVED to
  // AuthContext.test.tsx, as a handleSignOut test. This function also runs on the startup null auth event of every
  // signed-out load, where clearing the token deleted it moments after an invite link captured it.
  it('leaves the sessionStorage invite token alone (R12: only handleSignOut drops it)', async () => {
    sessionStorage.setItem('spert:pendingInviteToken', 'test-token-abc');

    await performSignOutWithCleanup();

    expect(sessionStorage.getItem('spert:pendingInviteToken')).toBe('test-token-abc');
    // Control: the same run still signs out, so the cleanup happened.
    expect(signOutSpy).toHaveBeenCalledTimes(1);
    sessionStorage.clear();
  });

  it('invokes firebaseSignOut after registry callbacks complete', async () => {
    const events: string[] = [];
    registerSignOutCleanup(async () => {
      await Promise.resolve();
      events.push('registry');
    });
    signOutSpy.mockImplementation(async () => {
      events.push('firebaseSignOut');
    });

    await performSignOutWithCleanup();

    expect(events).toEqual(['registry', 'firebaseSignOut']);
  });

  it('does not throw when a registry callback fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    registerSignOutCleanup(() => {
      throw new Error('reset failed');
    });

    await expect(performSignOutWithCleanup()).resolves.toBeUndefined();
    expect(signOutSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it("E2a: the person's own sign-out ('all') clears local project data when signing out of cloud mode", async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    localStorage.setItem('ahp/modelIndex', JSON.stringify([{ modelId: 'm1', title: 'Test' }]));
    localStorage.setItem('ahp/models/m1/meta', JSON.stringify({ title: 'Test' }));
    localStorage.setItem('ahp/models/m1/structure', JSON.stringify({ criteria: [] }));

    await performSignOutWithCleanup({ localModels: 'all' });

    expect(localStorage.getItem('ahp/modelIndex')).toBeNull();
    expect(localStorage.getItem('ahp/models/m1/meta')).toBeNull();
    expect(localStorage.getItem('ahp/models/m1/structure')).toBeNull();
  });

  it('E2a: does NOT clear local project data when signing out of local mode', async () => {
    localStorage.setItem('ahp/storageMode', 'local');
    localStorage.setItem('ahp/modelIndex', JSON.stringify([{ modelId: 'm1', title: 'Test' }]));
    localStorage.setItem('ahp/models/m1/meta', JSON.stringify({ title: 'Test' }));

    await performSignOutWithCleanup();

    // Local mode: model data is the user's only copy — must NOT be cleared.
    expect(localStorage.getItem('ahp/modelIndex')).not.toBeNull();
    expect(localStorage.getItem('ahp/models/m1/meta')).not.toBeNull();
  });

  it('G1: bumps synthesis generation counter as the first step of cleanup', async () => {
    // Baseline is 0 (reset in beforeEach)
    expect(getSynthesisGeneration()).toBe(0);
    await performSignOutWithCleanup();
    expect(getSynthesisGeneration()).toBe(1);
  });
});

// v0.21.6 (A-01 E, decision 11a: KEEP, William, 2026-12-05): the involuntary paths (a revoked session,
// a consent failure) call the cleanup with no argument. They delete only the local decisions read from the server as
// being in this person's cloud, and keep the rest for the next signed-in load to offer.
describe('performSignOutWithCleanup — never-uploaded decisions on an involuntary sign-out (11a)', () => {
  function seed(id: string): void {
    const index = JSON.parse(localStorage.getItem('ahp/modelIndex') ?? '[]') as unknown[];
    index.push({ modelId: id, title: id });
    localStorage.setItem('ahp/modelIndex', JSON.stringify(index));
    localStorage.setItem(`ahp/models/${id}/meta`, JSON.stringify({ title: id }));
    localStorage.setItem(`ahp/models/${id}/structure`, '{}');
  }

  beforeEach(() => {
    localStorage.clear();
    clearConfirmedCloudIds();
    clearSignOutCleanupRegistry();
    localStorage.setItem('ahp/storageMode', 'cloud');
  });

  it('keeps a decision not confirmed in the cloud and removes one that is', async () => {
    seed('uploaded');
    seed('never-uploaded');
    recordConfirmedCloudIds(['uploaded', 'some-cloud-only-id']);

    await performSignOutWithCleanup();

    expect(localStorage.getItem('ahp/models/uploaded/meta')).toBeNull();
    expect(localStorage.getItem('ahp/models/uploaded/structure')).toBeNull();
    expect(localStorage.getItem('ahp/models/never-uploaded/meta')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem('ahp/modelIndex')!)).toEqual([
      { modelId: 'never-uploaded', title: 'never-uploaded' },
    ]);
  });

  it('with no list read from the server, deletes nothing', async () => {
    seed('a');
    seed('b');

    await performSignOutWithCleanup();

    expect(localStorage.getItem('ahp/models/a/meta')).not.toBeNull();
    expect(localStorage.getItem('ahp/models/b/meta')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem('ahp/modelIndex')!)).toHaveLength(2);
  });

  it("'all' deletes every local decision, confirmed or not", async () => {
    seed('uploaded');
    seed('never-uploaded');
    recordConfirmedCloudIds(['uploaded']);

    await performSignOutWithCleanup({ localModels: 'all' });

    expect(localStorage.getItem('ahp/modelIndex')).toBeNull();
    expect(localStorage.getItem('ahp/models/never-uploaded/meta')).toBeNull();
  });

  it('forgets the confirmed list, so it never outlives the person it was read for', async () => {
    recordConfirmedCloudIds(['x']);

    await performSignOutWithCleanup();

    expect(getConfirmedCloudIds()).toBeNull();
  });
});
