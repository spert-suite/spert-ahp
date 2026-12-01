// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { act, renderHook } from '@testing-library/react';

// v0.21.3 (WI-3). Two wirings, each with only the edges mocked:
//   1. Condition 9: the REAL claim module, the callable mocked, drives the REAL hook to `claimed` and to `failed`.
//   2. Condition 16 (ruling R12): the REAL AuthProvider and the REAL performSignOutWithCleanup. The startup
//      onAuthStateChanged(null) of a signed-out load fires first, as it does in every browser, and the invite key
//      must survive it so the claim's answer, after sign-in, still reaches `claimed`. Until v0.21.3 that startup
//      cleanup removed the key a few milliseconds after the invite link captured it.

const { mockCall, mockOnAuthStateChanged, authCb } = vi.hoisted(() => ({
  mockCall: vi.fn(),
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

vi.mock('../lib/firebase', () => ({
  auth: { __mock: true },
  db: null,
  functions: { __mock: true },
  isFirebaseAvailable: true,
  INVITE_CLAIM_SETTLED_EVENT: 'spert:invite-claim-settled',
}));

vi.mock('../lib/callables', () => ({ callClaimPendingInvitations: mockCall }));

vi.mock('../lib/profileWrites', () => ({
  writeSpertahpProfile: vi.fn(),
  writeSpertsuiteProfile: vi.fn(),
}));

vi.mock('../lib/featureFlags', () => ({ INVITATIONS_ENABLED: true }));

import { AuthProvider, AuthContext } from '../contexts/AuthContext';
import { StorageContext } from '../contexts/StorageContext';
import { LocalStorageAdapter } from '../storage/LocalStorageAdapter';
import { useInvitationLanding } from '../hooks/useInvitationLanding';
import { claimPendingInvitationsAndNotify } from '../lib/claimPendingInvitations';

const KEY = 'spert:pendingInviteToken';
const flush = () => new Promise((r) => setTimeout(r, 0));

function storage({ children }: { children: ReactNode }) {
  return (
    <StorageContext.Provider
      value={{
        adapter: new LocalStorageAdapter(),
        mode: 'local',
        isCloudAvailable: false,
        switchMode: () => {},
        cloudDataLoaded: true,
        setCloudDataLoaded: () => {},
      }}
    >
      {children}
    </StorageContext.Provider>
  );
}

const invitee = { uid: 'u1', email: 'invitee@example.edu', emailVerified: false, providerData: [] } as unknown as User;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  mockCall.mockReset();
  authCb.current = null;
  mockOnAuthStateChanged.mockImplementation((_a: unknown, cb: (u: User | null) => Promise<void>) => {
    authCb.current = cb;
    return () => {};
  });
  window.history.replaceState({}, '', '/?invite=tok123');
});

describe('condition 9: the real claim module drives the real hook', () => {
  function signedInHook() {
    return renderHook(() => useInvitationLanding(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AuthContext.Provider
          value={{
            user: invitee,
            loading: false,
            firebaseAvailable: true,
            signInError: null,
            clearSignInError: () => {},
            signInWithGoogle: async () => {},
            signInWithMicrosoft: async () => {},
            signOut: async () => {},
          }}
        >
          {storage({ children })}
        </AuthContext.Provider>
      ),
    });
  }

  it('rows for this app → claimed', async () => {
    mockCall.mockResolvedValue({ claimed: [{ appId: 'spertahp', modelId: 'm1', modelName: 'Pricing decision' }] });
    const { result } = signedInHook();
    expect(result.current.state.kind).toBe('claiming');
    await act(async () => {
      claimPendingInvitationsAndNotify(invitee);
      await flush();
    });
    expect(result.current.state).toEqual({ kind: 'claimed', modelNames: ['Pricing decision'] });
  });

  it('a rejection → failed with its code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockCall.mockRejectedValue(Object.assign(new Error('x'), { code: 'functions/unavailable' }));
    const { result } = signedInHook();
    await act(async () => {
      claimPendingInvitationsAndNotify(invitee);
      await flush();
    });
    expect(result.current.state).toEqual({
      kind: 'failed',
      settled: { outcome: 'error', code: 'functions/unavailable' },
    });
    vi.restoreAllMocks();
  });

  it('an empty answer → failed none, with the email', async () => {
    mockCall.mockResolvedValue({ claimed: [] });
    const { result } = signedInHook();
    await act(async () => {
      claimPendingInvitationsAndNotify(invitee);
      await flush();
    });
    expect(result.current.state).toEqual({
      kind: 'failed',
      settled: { outcome: 'none', email: 'invitee@example.edu' },
    });
  });
});

describe('condition 16: the invite key survives the startup null auth event (R12)', () => {
  function app() {
    return renderHook(
      () => ({ landing: useInvitationLanding() }),
      {
        wrapper: ({ children }: { children: ReactNode }) => <AuthProvider>{storage({ children })}</AuthProvider>,
      },
    );
  }

  it('signed-out landing → startup null → sign-in → claim answer → claimed', async () => {
    mockCall.mockResolvedValue({ claimed: [{ appId: 'spertahp', modelId: 'm1', modelName: 'Pricing decision' }] });
    const { result } = app();
    expect(result.current.landing.state).toEqual({ kind: 'pre_auth', tokenId: 'tok123' });
    expect(sessionStorage.getItem(KEY)).toBe('tok123');

    // The startup event of every signed-out page load: the real shared cleanup runs.
    await act(async () => {
      await authCb.current!(null);
    });
    expect(sessionStorage.getItem(KEY)).toBe('tok123');
    expect(result.current.landing.state.kind).toBe('pre_auth');

    // The invitee signs in: the real AuthProvider fires the real claim, then sets the user.
    await act(async () => {
      await authCb.current!(invitee);
      await flush();
    });
    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(result.current.landing.state).toEqual({ kind: 'claimed', modelNames: ['Pricing decision'] });
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });
});
