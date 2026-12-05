// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { User } from 'firebase/auth';
import { act, render } from '@testing-library/react';

// v0.21.6 (A-01 E, decision 11a: KEEP, William, 2026-12-05). The involuntary sign-outs cannot warn
// anyone: (d) a session revoked mid-use, and (f) the two consent branches (Branch A's consent write failing, Branch B's
// stored consent not matching). On each, in cloud mode, a decision saved in this browser that was never read from the
// server as being in the person's cloud is KEPT, for the next signed-in load to offer; one that was is removed.
// The REAL AuthProvider, StorageProvider and cleanup; Firebase is mocked.

const { mockOnAuthStateChanged, authCb, consent } = vi.hoisted(() => ({
  mockOnAuthStateChanged: vi.fn(),
  authCb: { current: null as ((u: User | null) => Promise<void>) | null },
  consent: { getDoc: null as null | (() => Promise<unknown>) },
}));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: mockOnAuthStateChanged,
  signOut: vi.fn(() => Promise.resolve()),
  signInWithPopup: vi.fn(),
  OAuthProvider: vi.fn(),
  GoogleAuthProvider: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  getDoc: vi.fn(() => consent.getDoc!()),
  setDoc: vi.fn(() => Promise.resolve()),
  serverTimestamp: vi.fn(() => ({ __type: 'serverTimestamp' })),
}));

vi.mock('../../lib/firebase', () => ({
  auth: { __mock: true },
  db: { __mock: true },
  functions: null,
  isFirebaseAvailable: true,
  INVITE_CLAIM_SETTLED_EVENT: 'spert:invite-claim-settled',
}));

vi.mock('../../lib/callables', () => ({
  callClaimPendingInvitations: vi.fn(() => Promise.resolve({ claimed: [] })),
}));

vi.mock('../../lib/profileWrites', () => ({
  writeSpertahpProfile: vi.fn(),
  writeSpertsuiteProfile: vi.fn(),
}));

vi.mock('../../lib/featureFlags', () => ({ INVITATIONS_ENABLED: false }));

import { AuthProvider } from '../AuthContext';
import { StorageProvider } from '../StorageContext';
import { TOS_VERSION } from '../../lib/consent';
import { clearConfirmedCloudIds, recordConfirmedCloudIds } from '../../storage/confirmedCloudIds';

const user = { uid: 'u1', email: 'a@b.edu', emailVerified: true, providerData: [] } as unknown as User;

function seedTwoLocalDecisions(): void {
  localStorage.setItem('ahp/storageMode', 'cloud');
  localStorage.setItem(
    'ahp/modelIndex',
    JSON.stringify([
      { modelId: 'in-cloud', title: 'Uploaded' },
      { modelId: 'local-only', title: 'Never uploaded' },
    ]),
  );
  localStorage.setItem('ahp/models/in-cloud/meta', '{}');
  localStorage.setItem('ahp/models/local-only/meta', '{}');
}

function expectOnlyNeverUploadedKept(): void {
  expect(localStorage.getItem('ahp/models/local-only/meta')).toBe('{}');
  expect(localStorage.getItem('ahp/models/in-cloud/meta')).toBeNull();
  expect(JSON.parse(localStorage.getItem('ahp/modelIndex')!)).toEqual([
    { modelId: 'local-only', title: 'Never uploaded' },
  ]);
  expect(localStorage.getItem('ahp/storageMode')).toBe('local');
}

function app() {
  return render(
    <AuthProvider>
      <StorageProvider>
        <div>app</div>
      </StorageProvider>
    </AuthProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearConfirmedCloudIds();
  authCb.current = null;
  consent.getDoc = () => Promise.resolve({ exists: () => true, data: () => ({ tosVersion: TOS_VERSION }) });
  mockOnAuthStateChanged.mockImplementation((_a: unknown, cb: (u: User | null) => Promise<void>) => {
    authCb.current = cb;
    return () => {};
  });
});

describe('involuntary sign-outs keep decisions never confirmed in the cloud (11a)', () => {
  it('(d) a session revoked mid-use', async () => {
    seedTwoLocalDecisions();
    localStorage.setItem('ahp/tos-accepted-version', TOS_VERSION);
    app();

    await act(async () => {
      await authCb.current!(user);
    });
    recordConfirmedCloudIds(['in-cloud']); // what this load read from the server
    await act(async () => {
      await authCb.current!(null);
    });

    expectOnlyNeverUploadedKept();
  });

  it('(f) Branch A: the consent write fails', async () => {
    seedTwoLocalDecisions();
    localStorage.setItem('ahp/tos-write-pending', 'true');
    consent.getDoc = () => Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' }));
    recordConfirmedCloudIds(['in-cloud']);
    app();

    await act(async () => {
      await authCb.current!(user);
    });

    expectOnlyNeverUploadedKept();
  });

  it('(f) Branch B: the stored consent does not match', async () => {
    seedTwoLocalDecisions();
    consent.getDoc = () => Promise.resolve({ exists: () => true, data: () => ({ tosVersion: 'an-old-version' }) });
    recordConfirmedCloudIds(['in-cloud']);
    app();

    await act(async () => {
      await authCb.current!(user);
    });

    expectOnlyNeverUploadedKept();
  });

  it('(f) with nothing read from the server yet, keeps every local decision', async () => {
    seedTwoLocalDecisions();
    consent.getDoc = () => Promise.resolve({ exists: () => true, data: () => ({ tosVersion: 'an-old-version' }) });
    app();

    await act(async () => {
      await authCb.current!(user);
    });

    expect(localStorage.getItem('ahp/models/in-cloud/meta')).toBe('{}');
    expect(localStorage.getItem('ahp/models/local-only/meta')).toBe('{}');
  });
});
