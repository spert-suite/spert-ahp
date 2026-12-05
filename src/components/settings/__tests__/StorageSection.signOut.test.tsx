// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { User } from 'firebase/auth';
import { act, fireEvent, render, screen } from '@testing-library/react';

// v0.21.5 (WI-3 ruling R12, routed). The Settings page's Sign out button is the app's only user-initiated sign-out. It
// goes through AuthContext's signOut (handleSignOut), which drops the pending invite token so the next person on this
// tab inherits no invitation. Until v0.21.5 the button called performSignOutWithCleanup directly and kept the token.
// The REAL AuthProvider and the REAL cleanup; Firebase is mocked.

const { mockOnAuthStateChanged, mockFirebaseSignOut, authCb } = vi.hoisted(() => ({
  mockOnAuthStateChanged: vi.fn(),
  mockFirebaseSignOut: vi.fn(() => Promise.resolve()),
  authCb: { current: null as ((u: User | null) => Promise<void>) | null },
}));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: mockOnAuthStateChanged,
  signOut: mockFirebaseSignOut,
  signInWithPopup: vi.fn(),
  OAuthProvider: vi.fn(),
  GoogleAuthProvider: vi.fn(),
}));

vi.mock('../../../lib/firebase', () => ({
  auth: { __mock: true },
  db: null,
  functions: null,
  isFirebaseAvailable: true,
  INVITE_CLAIM_SETTLED_EVENT: 'spert:invite-claim-settled',
}));

vi.mock('../../../lib/callables', () => ({
  callClaimPendingInvitations: vi.fn(() => Promise.resolve({ claimed: [] })),
}));

vi.mock('../../../lib/profileWrites', () => ({
  writeSpertahpProfile: vi.fn(),
  writeSpertsuiteProfile: vi.fn(),
}));

vi.mock('../../../lib/featureFlags', () => ({ INVITATIONS_ENABLED: false }));

import { AuthProvider } from '../../../contexts/AuthContext';
import { StorageContext } from '../../../contexts/StorageContext';
import { LocalStorageAdapter } from '../../../storage/LocalStorageAdapter';
import { TOS_VERSION } from '../../../lib/consent';
import StorageSection from '../StorageSection';

const INVITE_KEY = 'spert:pendingInviteToken';
const user = { uid: 'u1', email: 'a@b.edu', displayName: 'Pat Example', providerData: [] } as unknown as User;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  authCb.current = null;
  mockOnAuthStateChanged.mockImplementation((_a: unknown, cb: (u: User | null) => Promise<void>) => {
    authCb.current = cb;
    return () => {};
  });
});

describe('StorageSection — Sign out', () => {
  it('drops the pending invite token (R12 on the real sign-out path)', async () => {
    localStorage.setItem('ahp/tos-accepted-version', TOS_VERSION);
    sessionStorage.setItem(INVITE_KEY, 'tok123');
    render(
      <AuthProvider>
        <StorageContext.Provider
          value={{
            adapter: new LocalStorageAdapter(),
            mode: 'local',
            isCloudAvailable: true,
            switchMode: () => {},
            cloudDataLoaded: true,
            setCloudDataLoaded: () => {},
          }}
        >
          <StorageSection />
        </StorageContext.Provider>
      </AuthProvider>,
    );

    await act(async () => {
      await authCb.current!(user);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    });

    expect(mockFirebaseSignOut).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(INVITE_KEY)).toBeNull();
  });
});
