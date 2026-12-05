// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { AuthProvider, useAuth } from '../AuthContext';
import { clearLocalConsent } from '../../lib/consent';
import type { User } from 'firebase/auth';

// ── Hoisted mocks ─────────────────────────────────────────────────────────────
const { mockOnAuthStateChanged, mockSignOut, mockPerformSignOut } = vi.hoisted(() => ({
  mockOnAuthStateChanged: vi.fn(),
  mockSignOut: vi.fn().mockResolvedValue(undefined),
  mockPerformSignOut: vi.fn().mockResolvedValue(undefined),
}));

// ── Module mocks ──────────────────────────────────────────────────────────────
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: mockOnAuthStateChanged,
  signOut: mockSignOut,
  signInWithPopup: vi.fn(),
  OAuthProvider: vi.fn(),
  GoogleAuthProvider: vi.fn(),
}));

vi.mock('../../lib/firebase', () => ({
  auth: { __mock: true },
  db: null,
  functions: null,
  isFirebaseAvailable: true,
}));

vi.mock('../../lib/performSignOutWithCleanup', () => ({
  performSignOutWithCleanup: mockPerformSignOut,
}));

vi.mock('../../lib/callables', () => ({
  callClaimPendingInvitations: vi.fn(() => Promise.resolve({ claimed: [] })),
}));

vi.mock('../../lib/profileWrites', () => ({
  writeSpertahpProfile: vi.fn(),
  writeSpertsuiteProfile: vi.fn(),
}));

vi.mock('../../lib/featureFlags', () => ({ INVITATIONS_ENABLED: false }));

vi.mock('../../lib/consent', () => ({
  TOS_VERSION: '04-05-2026',
  APP_ID: 'spert-ahp',
  TOS_URL: '',
  PRIVACY_URL: '',
  hasAcceptedCurrentTos: vi.fn(() => true),
  recordLocalAcceptance: vi.fn(),
  setWritePending: vi.fn(),
  clearWritePending: vi.fn(),
  consumeWritePending: vi.fn(() => false),
  peekWritePending: vi.fn(() => false),
  clearLocalConsent: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  getDoc: vi.fn(() => Promise.resolve({
    exists: () => true,
    data: () => ({ tosVersion: '04-05-2026' }),
  })),
  setDoc: vi.fn(() => Promise.resolve()),
  serverTimestamp: vi.fn(() => ({ __type: 'serverTimestamp' })),
}));

// ── Helpers ───────────────────────────────────────────────────────────────────
type AuthCallback = (user: User | null) => Promise<void>;
let capturedCallback: AuthCallback | null = null;

function setupOnAuthStateChanged() {
  capturedCallback = null;
  mockOnAuthStateChanged.mockImplementation((_auth: unknown, cb: AuthCallback) => {
    capturedCallback = cb;
    return () => {};
  });
}

// ── Tests ─────────────────────────────────────────────────────────────────────
// v0.21.5 (R12(b)): Path 3 runs the full cleanup only after the provider has seen a user (lastUserRef). A signed-out
// load's startup null, the first event with no user seen, clears only the consent cache.
const seenUser = { uid: 'u1', email: 'a@b.edu', providerData: [] } as unknown as User;

describe('AuthContext — path 3 sign-out', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    // Restore default mock implementation cleared by vi.clearAllMocks()
    mockPerformSignOut.mockResolvedValue(undefined);
    setupOnAuthStateChanged();
  });

  it('E1: invokes performSignOutWithCleanup when a seen user\'s session is revoked', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    expect(capturedCallback).not.toBeNull();

    await act(async () => {
      await capturedCallback!(seenUser);
      await capturedCallback!(null);
    });

    expect(mockPerformSignOut).toHaveBeenCalledTimes(1);
    expect(result.current.user).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('E1: setUser(null) and setLoading(false) run even if cleanup throws', async () => {
    // Override for this test only; restored by vi.clearAllMocks() in next beforeEach
    mockPerformSignOut.mockRejectedValue(new Error('network error'));

    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    await act(async () => {
      await capturedCallback!(seenUser);
      await capturedCallback!(null);
    });

    // Despite the throw, state must be cleared
    expect(mockPerformSignOut).toHaveBeenCalledTimes(1);
    expect(result.current.user).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('a startup null, with no user seen, runs no cleanup and clears only the consent cache (R12(b), variant N)', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    await act(async () => {
      await capturedCallback!(null);
    });

    expect(mockPerformSignOut).not.toHaveBeenCalled();
    expect(vi.mocked(clearLocalConsent)).toHaveBeenCalledTimes(1);
    expect(result.current.user).toBeNull();
    expect(result.current.loading).toBe(false);
  });
});

// v0.21.3 (WI-3 ruling R12): MOVED here from performSignOutWithCleanup.test.ts ("clears the sessionStorage invite token
// (v0.15.0 finding #5)"). The token is dropped on user-initiated sign-out, so the next person on this tab inherits no
// invitation, and NOT in the shared cleanup, which also runs on the startup null auth event of a signed-out load.
describe('AuthContext — handleSignOut drops the invite token (R12)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.clearAllMocks();
    mockPerformSignOut.mockResolvedValue(undefined);
    setupOnAuthStateChanged();
  });

  it('clears the sessionStorage invite token on user-initiated sign-out (v0.15.0 finding #5)', async () => {
    sessionStorage.setItem('spert:pendingInviteToken', 'test-token-abc');
    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    await act(async () => {
      await result.current.signOut();
    });

    expect(sessionStorage.getItem('spert:pendingInviteToken')).toBeNull();
    expect(mockPerformSignOut).toHaveBeenCalledTimes(1);
  });

  it('the startup null auth event (path 3) leaves the invite token in place', async () => {
    sessionStorage.setItem('spert:pendingInviteToken', 'test-token-abc');
    renderHook(() => useAuth(), { wrapper: AuthProvider });

    await act(async () => {
      await capturedCallback!(null);
    });

    expect(mockPerformSignOut).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('spert:pendingInviteToken')).toBe('test-token-abc');
  });
});
