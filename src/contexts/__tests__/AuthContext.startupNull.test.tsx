// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { User } from 'firebase/auth';
import { act, render } from '@testing-library/react';

// v0.21.5 (WI-3 R12(b)). The REAL AuthProvider, the REAL StorageProvider (whose registered cleanup resets the mode),
// the REAL performSignOutWithCleanup and the REAL consent module; only Firebase and the network edges are mocked.
// Path 3 runs the full cleanup only after the provider has seen a user (lastUserRef). A signed-out load's startup null
// clears only the consent cache, so an invite landing's pre-flip to cloud, the invite key, the Export Attribution and
// local decisions all survive it. Until v0.21.5 the startup null ran the whole cleanup on every signed-out load.

const { mockOnAuthStateChanged, authCb } = vi.hoisted(() => ({
  mockOnAuthStateChanged: vi.fn(),
  authCb: { current: null as ((u: User | null) => Promise<void>) | null },
}));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: mockOnAuthStateChanged,
  signOut: vi.fn(() => Promise.resolve()),
  signInWithPopup: vi.fn(),
  OAuthProvider: vi.fn(),
  GoogleAuthProvider: vi.fn(),
}));

vi.mock('../../lib/firebase', () => ({
  auth: { __mock: true },
  db: null,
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

const INVITE_KEY = 'spert:pendingInviteToken';
const user = { uid: 'u1', email: 'a@b.edu', emailVerified: true, providerData: [] } as unknown as User;

function seedCloudEraState(): void {
  localStorage.setItem('ahp/storageMode', 'cloud');
  localStorage.setItem('ahp/tos-accepted-version', TOS_VERSION);
  localStorage.setItem('ahp/exportAttribution', JSON.stringify({ name: 'Pat Example', identifier: 'pat-1' }));
  localStorage.setItem('ahp/hasUploadedToCloud', 'true');
  localStorage.setItem('ahp/modelIndex', JSON.stringify([{ modelId: 'm1', title: 'Never uploaded' }]));
  localStorage.setItem('ahp/models/m1/meta', '{}');
  sessionStorage.setItem(INVITE_KEY, 'tok123');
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
  authCb.current = null;
  mockOnAuthStateChanged.mockImplementation((_a: unknown, cb: (u: User | null) => Promise<void>) => {
    authCb.current = cb;
    return () => {};
  });
});

describe('the startup null auth event (R12(b), variant N)', () => {
  it('with no user seen, clears only the consent cache', async () => {
    seedCloudEraState();
    app();

    await act(async () => {
      await authCb.current!(null);
    });

    expect(localStorage.getItem('ahp/tos-accepted-version')).toBeNull();
    expect(localStorage.getItem('ahp/storageMode')).toBe('cloud');
    expect(sessionStorage.getItem(INVITE_KEY)).toBe('tok123');
    expect(localStorage.getItem('ahp/exportAttribution')).not.toBeNull();
    expect(localStorage.getItem('ahp/hasUploadedToCloud')).toBe('true');
    expect(localStorage.getItem('ahp/modelIndex')).not.toBeNull();
    expect(localStorage.getItem('ahp/models/m1/meta')).toBe('{}');
  });

  it('after a seen user, runs the full cleanup and still keeps the invite key (R12)', async () => {
    seedCloudEraState();
    app();

    await act(async () => {
      await authCb.current!(user);
    });
    await act(async () => {
      await authCb.current!(null);
    });

    expect(localStorage.getItem('ahp/tos-accepted-version')).toBeNull();
    expect(localStorage.getItem('ahp/storageMode')).toBe('local');
    expect(localStorage.getItem('ahp/exportAttribution')).toBeNull();
    expect(localStorage.getItem('ahp/hasUploadedToCloud')).toBeNull();
    // v0.21.6 (A-01 E, decision 11a: KEEP): m1 was never read from the server as being in the cloud, so a
    // revoked session keeps it for the next signed-in load to offer (AuthContext.involuntaryKeep.test.tsx).
    expect(localStorage.getItem('ahp/modelIndex')).not.toBeNull();
    expect(localStorage.getItem('ahp/models/m1/meta')).toBe('{}');
    expect(sessionStorage.getItem(INVITE_KEY)).toBe('tok123');
  });
});
