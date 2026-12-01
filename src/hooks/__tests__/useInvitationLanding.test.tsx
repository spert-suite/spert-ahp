// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { act, renderHook, waitFor } from '@testing-library/react';
import { TestProviders } from '../../__tests__/test-utils';
import { AuthContext } from '../../contexts/AuthContext';
import { StorageContext } from '../../contexts/StorageContext';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { useInvitationLanding, fileClaimedRows, authEdge } from '../useInvitationLanding';

// Mock the feature flag module so we can flip it per-suite. Vitest hoists
// vi.mock calls, so the import below resolves to the mocked module.
vi.mock('../../lib/featureFlags', () => ({
  __setFlag: (v: boolean) => {
    (globalThis as Record<string, unknown>).__INVITATIONS_ENABLED = v;
  },
  get INVITATIONS_ENABLED() {
    return Boolean((globalThis as Record<string, unknown>).__INVITATIONS_ENABLED);
  },
}));

function setFlag(value: boolean) {
  (globalThis as Record<string, unknown>).__INVITATIONS_ENABLED = value;
}

function setUrl(url: string) {
  window.history.replaceState({}, '', url);
}

describe('useInvitationLanding', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    setUrl('/');
    setFlag(true);
  });

  afterEach(() => {
    setFlag(false);
  });

  it('stays idle when the flag is off', () => {
    setFlag(false);
    setUrl('/?invite=tok123');
    const { result } = renderHook(() => useInvitationLanding(), {
      wrapper: TestProviders,
    });
    expect(result.current.state.kind).toBe('idle');
    // Flag-off path should not even touch sessionStorage.
    expect(sessionStorage.getItem('spert:pendingInviteToken')).toBeNull();
  });

  it('captures ?invite= into sessionStorage and surfaces a pre_auth state', () => {
    setUrl('/?invite=tok123');
    const { result } = renderHook(() => useInvitationLanding(), {
      wrapper: TestProviders,
    });
    expect(result.current.state).toEqual({ kind: 'pre_auth', tokenId: 'tok123' });
    expect(sessionStorage.getItem('spert:pendingInviteToken')).toBe('tok123');
    // Query string should be stripped so a reload doesn't replay the banner.
    expect(window.location.search).toBe('');
  });

  it('reads an existing token from sessionStorage when no query param is present', () => {
    sessionStorage.setItem('spert:pendingInviteToken', 'persisted-tok');
    const { result } = renderHook(() => useInvitationLanding(), {
      wrapper: TestProviders,
    });
    expect(result.current.state).toEqual({
      kind: 'pre_auth',
      tokenId: 'persisted-tok',
    });
  });

  it('transitions to claimed when spert:models-changed fires', () => {
    setUrl('/?invite=tok123');
    sessionStorage.setItem('spert:pendingInviteToken', 'tok123');
    const { result } = renderHook(() => useInvitationLanding(), {
      wrapper: TestProviders,
    });
    expect(result.current.state.kind).toBe('pre_auth');
    act(() => {
      window.dispatchEvent(
        new CustomEvent('spert:models-changed', {
          detail: {
            claimed: [
              { appId: 'spertahp', modelId: 'm1', modelName: 'Pricing decision' },
            ],
          },
        }),
      );
    });
    expect(result.current.state).toEqual({
      kind: 'claimed',
      modelNames: ['Pricing decision'],
    });
    expect(sessionStorage.getItem('spert:pendingInviteToken')).toBeNull();
  });

  it('ignores empty claimed payloads', () => {
    sessionStorage.setItem('spert:pendingInviteToken', 'tok123');
    const { result } = renderHook(() => useInvitationLanding(), {
      wrapper: TestProviders,
    });
    expect(result.current.state.kind).toBe('pre_auth');
    act(() => {
      window.dispatchEvent(
        new CustomEvent('spert:models-changed', { detail: { claimed: [] } }),
      );
    });
    // No transition — token stays put for a future claim.
    expect(result.current.state.kind).toBe('pre_auth');
  });

  // SESSION_KEY gate (Lesson 27): a non-empty claim payload arriving
  // without a SESSION_KEY in sessionStorage MUST NOT transition to
  // 'claimed'. Otherwise a returning user whose claim CF resolved cached
  // invitations would see a spurious banner instead of silently picking
  // up the projects.
  it('ignores spert:models-changed when SESSION_KEY is absent (Lesson 27 gate)', () => {
    // No URL token, no sessionStorage entry — user is not in an invite flow.
    const { result } = renderHook(() => useInvitationLanding(), {
      wrapper: TestProviders,
    });
    expect(result.current.state.kind).toBe('idle');
    act(() => {
      window.dispatchEvent(
        new CustomEvent('spert:models-changed', {
          detail: {
            claimed: [
              { appId: 'spertahp', modelId: 'm1', modelName: 'Cached project' },
            ],
          },
        }),
      );
    });
    // No transition — payload was dispatched but SESSION_KEY gate held.
    expect(result.current.state.kind).toBe('idle');
  });

  it('dismiss returns to idle and clears sessionStorage', () => {
    setUrl('/?invite=tok123');
    const { result } = renderHook(() => useInvitationLanding(), {
      wrapper: TestProviders,
    });
    expect(result.current.state.kind).toBe('pre_auth');
    act(() => {
      result.current.dismiss();
    });
    expect(result.current.state.kind).toBe('idle');
    expect(sessionStorage.getItem('spert:pendingInviteToken')).toBeNull();
  });

  // ─── auto-switchMode('cloud') on ?invite= detection ─────────

  function makeWrapperWithStorage(opts: {
    isCloudAvailable: boolean;
    switchMode: (mode: 'local' | 'cloud') => void;
  }) {
    return function Wrapper({ children }: { children: ReactNode }) {
      const adapter = new LocalStorageAdapter();
      return (
        <AuthContext.Provider
          value={{
            user: null,
            loading: false,
            firebaseAvailable: opts.isCloudAvailable,
            signInError: null,
            clearSignInError: () => {},
            signInWithGoogle: async () => {},
            signInWithMicrosoft: async () => {},
            signOut: async () => {},
          }}
        >
          <StorageContext.Provider
            value={{
              adapter,
              mode: 'local',
              isCloudAvailable: opts.isCloudAvailable,
              switchMode: opts.switchMode,
              cloudDataLoaded: true,
              setCloudDataLoaded: () => {},
            }}
          >
            {children}
          </StorageContext.Provider>
        </AuthContext.Provider>
      );
    };
  }

  it("calls switchMode('cloud') when ?invite= is detected and cloud is available with no local projects", async () => {
    setUrl('/?invite=tok123');
    const switchMode = vi.fn();
    renderHook(() => useInvitationLanding(), {
      wrapper: makeWrapperWithStorage({ isCloudAvailable: true, switchMode }),
    });
    // hasLocalProjects() is async; waitFor lets the fire-and-forget
    // promise resolve before asserting.
    await waitFor(() => {
      expect(switchMode).toHaveBeenCalledWith('cloud');
    });
  });

  // Lesson 28 gate: never silently flip to cloud when the device has
  // existing local projects — that would orphan the user's local data.
  it('does NOT call switchMode when local projects exist (Lesson 28 gate)', async () => {
    setUrl('/?invite=tok123');
    // Pre-populate the localStorage modelIndex that hasLocalProjects() reads.
    localStorage.setItem(
      'ahp/modelIndex',
      JSON.stringify([
        { modelId: 'm1', title: 'Existing local', status: 'draft', createdAt: 1, order: 0 },
      ]),
    );
    const switchMode = vi.fn();
    renderHook(() => useInvitationLanding(), {
      wrapper: makeWrapperWithStorage({ isCloudAvailable: true, switchMode }),
    });
    // Give the async hasLocalProjects() check a chance to resolve.
    await new Promise((r) => setTimeout(r, 10));
    expect(switchMode).not.toHaveBeenCalled();
  });

  it('does not call switchMode when cloud is unavailable (Firebase not configured)', async () => {
    setUrl('/?invite=tok123');
    const switchMode = vi.fn();
    renderHook(() => useInvitationLanding(), {
      wrapper: makeWrapperWithStorage({ isCloudAvailable: false, switchMode }),
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(switchMode).not.toHaveBeenCalled();
  });

  it('does not call switchMode when no ?invite= param is present', async () => {
    setUrl('/');
    const switchMode = vi.fn();
    renderHook(() => useInvitationLanding(), {
      wrapper: makeWrapperWithStorage({ isCloudAvailable: true, switchMode }),
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(switchMode).not.toHaveBeenCalled();
  });

  it('does not call switchMode on dismiss', async () => {
    setUrl('/?invite=tok123');
    const switchMode = vi.fn();
    const { result } = renderHook(() => useInvitationLanding(), {
      wrapper: makeWrapperWithStorage({ isCloudAvailable: true, switchMode }),
    });
    await waitFor(() => expect(switchMode).toHaveBeenCalledTimes(1));
    act(() => {
      result.current.dismiss();
    });
    expect(switchMode).toHaveBeenCalledTimes(1);
  });

  // ─── v0.12.1: pre_auth → idle when user signs in but no claim event arrives ──

  function makeWrapperWithUserToggle(getUser: () => User | null) {
    return function Wrapper({ children }: { children: ReactNode }) {
      const adapter = new LocalStorageAdapter();
      return (
        <AuthContext.Provider
          value={{
            user: getUser(),
            loading: false,
            firebaseAvailable: true,
            signInError: null,
            clearSignInError: () => {},
            signInWithGoogle: async () => {},
            signInWithMicrosoft: async () => {},
            signOut: async () => {},
          }}
        >
          <StorageContext.Provider
            value={{
              adapter,
              mode: 'local',
              isCloudAvailable: true,
              switchMode: () => {},
              cloudDataLoaded: true,
              setCloudDataLoaded: () => {},
            }}
          >
            {children}
          </StorageContext.Provider>
        </AuthContext.Provider>
      );
    };
  }

  // 30s grace timer (Lesson 7). Since v0.21.3 (WI-3) sign-in moves pre_auth to
  // 'claiming', and the timer is the last resort: with no answer in 30s the hook
  // reports 'failed' with the timeout wording (settled: null), instead of the
  // silent idle it went to before. CHANGED in v0.21.3, by design.
  it('30s grace timer: claiming → failed (no answer) when user signs in but no claim arrives', () => {
    vi.useFakeTimers();
    try {
      setUrl('/?invite=tok123');
      let currentUser: User | null = null;
      const { result, rerender } = renderHook(() => useInvitationLanding(), {
        wrapper: makeWrapperWithUserToggle(() => currentUser),
      });
      expect(result.current.state.kind).toBe('pre_auth');

      // User signs in — 'claiming'; the timer starts.
      act(() => {
        currentUser = { uid: 'user-1' } as User;
      });
      rerender();
      expect(result.current.state.kind).toBe('claiming');

      // Just before 30s: still claiming.
      act(() => {
        vi.advanceTimersByTime(29_999);
      });
      expect(result.current.state.kind).toBe('claiming');

      // At 30s: timer fires, consumes SESSION_KEY before setState (Lesson 59).
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(result.current.state).toEqual({ kind: 'failed', settled: null });
      expect(sessionStorage.getItem('spert:pendingInviteToken')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a successful claim transition: signed-in then claim event yields claimed, not idle', () => {
    setUrl('/?invite=tok123');
    let currentUser: User | null = null;
    const { result, rerender } = renderHook(() => useInvitationLanding(), {
      wrapper: makeWrapperWithUserToggle(() => currentUser),
    });
    expect(result.current.state.kind).toBe('pre_auth');

    act(() => {
      currentUser = { uid: 'user-1' } as User;
    });
    rerender();

    // pre_auth persists (no immediate idle transition); claim event arrives
    // within the 30s window, transitions to claimed, and Effect 4's cleanup
    // clears the pending grace-timer.
    act(() => {
      window.dispatchEvent(
        new CustomEvent('spert:models-changed', {
          detail: {
            claimed: [
              { appId: 'spertahp', modelId: 'm1', modelName: 'Pricing decision' },
            ],
          },
        }),
      );
    });

    expect(result.current.state).toEqual({
      kind: 'claimed',
      modelNames: ['Pricing decision'],
    });
  });

  it('grace timer does not fire when claim event arrives first (cleanup races)', () => {
    vi.useFakeTimers();
    try {
      setUrl('/?invite=tok123');
      let currentUser: User | null = null;
      const { result, rerender } = renderHook(() => useInvitationLanding(), {
        wrapper: makeWrapperWithUserToggle(() => currentUser),
      });
      act(() => {
        currentUser = { uid: 'user-1' } as User;
      });
      rerender();
      // v0.21.3 (WI-3): sign-in moves pre_auth to 'claiming' (was 'pre_auth').
      expect(result.current.state.kind).toBe('claiming');

      // Claim arrives at 5s
      act(() => {
        vi.advanceTimersByTime(5_000);
        window.dispatchEvent(
          new CustomEvent('spert:models-changed', {
            detail: {
              claimed: [
                { appId: 'spertahp', modelId: 'm1', modelName: 'Pricing decision' },
              ],
            },
          }),
        );
      });
      expect(result.current.state.kind).toBe('claimed');

      // Advance past the original 30s window — timer was cleaned up,
      // so claimed state must survive.
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(result.current.state.kind).toBe('claimed');
    } finally {
      vi.useRealTimers();
    }
  });
});

// ─── v0.21.3 (WI-3): claiming, claimed_elsewhere, failed ───────────────────────
describe('useInvitationLanding — WI-3 outcomes', () => {
  const SETTLED = 'spert:invite-claim-settled';
  const KEY = 'spert:pendingInviteToken';

  function wrapperFor(getUser: () => User | null) {
    return function Wrapper({ children }: { children: ReactNode }) {
      const adapter = new LocalStorageAdapter();
      return (
        <AuthContext.Provider
          value={{
            user: getUser(),
            loading: false,
            firebaseAvailable: true,
            signInError: null,
            clearSignInError: () => {},
            signInWithGoogle: async () => {},
            signInWithMicrosoft: async () => {},
            signOut: async () => {},
          }}
        >
          <StorageContext.Provider
            value={{
              adapter,
              mode: 'local',
              isCloudAvailable: false,
              switchMode: () => {},
              cloudDataLoaded: true,
              setCloudDataLoaded: () => {},
            }}
          >
            {children}
          </StorageContext.Provider>
        </AuthContext.Provider>
      );
    };
  }

  function changed(detail?: unknown) {
    act(() => {
      window.dispatchEvent(
        detail === undefined ? new CustomEvent('spert:models-changed') : new CustomEvent('spert:models-changed', { detail }),
      );
    });
  }

  function settled(detail: unknown) {
    act(() => {
      window.dispatchEvent(new CustomEvent(SETTLED, { detail }));
    });
  }

  function landed() {
    setUrl('/?invite=tok123');
    let currentUser: User | null = null;
    const hook = renderHook(() => useInvitationLanding(), { wrapper: wrapperFor(() => currentUser) });
    const signIn = () => {
      act(() => {
        currentUser = { uid: 'user-1' } as User;
      });
      hook.rerender();
    };
    const signOut = () => {
      act(() => {
        currentUser = null;
      });
      hook.rerender();
    };
    return { ...hook, signIn, signOut };
  }

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    setUrl('/');
    setFlag(true);
  });

  afterEach(() => {
    setFlag(false);
  });

  // ── The pure functions ──
  it('fileClaimedRows: no rows → null', () => {
    expect(fileClaimedRows([])).toBeNull();
  });

  it("fileClaimedRows: this app's rows → claimed, naming only this app's rows", () => {
    expect(
      fileClaimedRows([
        { appId: 'spertstorymap', modelId: 'p1', modelName: 'Roadmap' },
        { appId: 'spertahp', modelId: 'm1', modelName: 'Pricing decision' },
        { appId: 'spertahp', modelId: 'm2', modelName: 'Hiring decision' },
      ]),
    ).toEqual({ kind: 'claimed', modelNames: ['Pricing decision', 'Hiring decision'] });
  });

  it("fileClaimedRows: only another app's rows → claimed_elsewhere, de-duplicated in claim order", () => {
    expect(
      fileClaimedRows([
        { appId: 'spertstorymap', modelId: 'p1', modelName: 'A' },
        { appId: 'ganttapp', modelId: 'g1', modelName: 'B' },
        { appId: 'spertstorymap', modelId: 'p2', modelName: 'C' },
      ]),
    ).toEqual({ kind: 'claimed_elsewhere', apps: ['SPERT Story Map', 'GanttApp'] });
  });

  it("fileClaimedRows: a row carrying the consent id 'spert-ahp' counts as another app's (note 4)", () => {
    expect(fileClaimedRows([{ appId: 'spert-ahp', modelId: 'm1', modelName: 'X' }])).toEqual({
      kind: 'claimed_elsewhere',
      apps: ['spert-ahp'],
    });
  });

  it("fileClaimedRows: '', whitespace-only and missing names show as Untitled (R9)", () => {
    expect(
      fileClaimedRows([
        { appId: 'spertahp', modelId: 'm1', modelName: '' },
        { appId: 'spertahp', modelId: 'm2', modelName: '   ' },
        { appId: 'spertahp', modelId: 'm3' },
      ]),
    ).toEqual({ kind: 'claimed', modelNames: ['Untitled', 'Untitled', 'Untitled'] });
  });

  it('authEdge: only pre_auth moves to claiming on sign-in; claiming moves to idle on sign-out (R2)', () => {
    expect(authEdge({ kind: 'pre_auth', tokenId: 't' }, true)).toEqual({ kind: 'claiming', tokenId: 't' });
    expect(authEdge({ kind: 'pre_auth', tokenId: 't' }, false)).toBeNull();
    expect(authEdge({ kind: 'claiming', tokenId: 't' }, false)).toEqual({ kind: 'idle' });
    expect(authEdge({ kind: 'claiming', tokenId: 't' }, true)).toBeNull();
    expect(authEdge({ kind: 'failed', settled: null }, true)).toBeNull();
    expect(authEdge({ kind: 'idle' }, true)).toBeNull();
  });

  // ── The hook ──
  it('sign-in moves pre_auth to claiming', () => {
    const h = landed();
    expect(h.result.current.state.kind).toBe('pre_auth');
    h.signIn();
    expect(h.result.current.state).toEqual({ kind: 'claiming', tokenId: 'tok123' });
  });

  it("this app's rows reach claimed and consume the key", () => {
    const h = landed();
    h.signIn();
    changed({ claimed: [{ appId: 'spertahp', modelId: 'm1', modelName: 'Pricing decision' }] });
    expect(h.result.current.state).toEqual({ kind: 'claimed', modelNames: ['Pricing decision'] });
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("only another app's rows reach claimed_elsewhere and consume the key", () => {
    const h = landed();
    h.signIn();
    changed({ claimed: [{ appId: 'spertstorymap', modelId: 'p1', modelName: 'Roadmap' }] });
    expect(h.result.current.state).toEqual({ kind: 'claimed_elsewhere', apps: ['SPERT Story Map'] });
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('a blank name reaches claimed as Untitled and consumes the key (R9)', () => {
    const h = landed();
    h.signIn();
    changed({ claimed: [{ appId: 'spertahp', modelId: 'm1', modelName: '' }] });
    expect(h.result.current.state).toEqual({ kind: 'claimed', modelNames: ['Untitled'] });
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('settled none reaches failed with its detail and consumes the key', () => {
    const h = landed();
    h.signIn();
    settled({ outcome: 'none', email: 'a@b.edu' });
    expect(h.result.current.state).toEqual({ kind: 'failed', settled: { outcome: 'none', email: 'a@b.edu' } });
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('settled error reaches failed with its code', () => {
    const h = landed();
    h.signIn();
    settled({ outcome: 'error', code: 'functions/unauthenticated' });
    expect(h.result.current.state).toEqual({
      kind: 'failed',
      settled: { outcome: 'error', code: 'functions/unauthenticated' },
    });
  });

  it('the ordering trap: a settlement while still pre_auth reaches failed, and sign-in does not overwrite it', () => {
    const h = landed();
    settled({ outcome: 'none', email: null });
    expect(h.result.current.state).toEqual({ kind: 'failed', settled: { outcome: 'none', email: null } });
    h.signIn();
    expect(h.result.current.state).toEqual({ kind: 'failed', settled: { outcome: 'none', email: null } });
  });

  it('without the key, neither event shows anything (R1)', () => {
    let currentUser: User | null = { uid: 'user-1' } as User;
    const { result } = renderHook(() => useInvitationLanding(), { wrapper: wrapperFor(() => currentUser) });
    expect(result.current.state.kind).toBe('idle');
    settled({ outcome: 'none', email: 'a@b.edu' });
    expect(result.current.state.kind).toBe('idle');
    settled({ outcome: 'error', code: 'functions/internal' });
    expect(result.current.state.kind).toBe('idle');
    changed({ claimed: [{ appId: 'spertstorymap', modelId: 'p1', modelName: 'Roadmap' }] });
    expect(result.current.state.kind).toBe('idle');
    currentUser = null;
  });

  it('a settled event with no detail changes nothing and keeps the key', () => {
    const h = landed();
    h.signIn();
    settled(undefined);
    expect(h.result.current.state.kind).toBe('claiming');
    expect(sessionStorage.getItem(KEY)).toBe('tok123');
  });

  it("useImportState's detail-less spert:models-changed changes nothing, with the key", () => {
    const h = landed();
    h.signIn();
    changed();
    expect(h.result.current.state.kind).toBe('claiming');
    expect(sessionStorage.getItem(KEY)).toBe('tok123');
  });

  it("useImportState's detail-less spert:models-changed changes nothing, without the key", () => {
    const { result } = renderHook(() => useInvitationLanding(), { wrapper: wrapperFor(() => null) });
    changed();
    expect(result.current.state.kind).toBe('idle');
  });

  it('sign-out during claiming gives idle with the key consumed (R2)', () => {
    const h = landed();
    h.signIn();
    expect(h.result.current.state.kind).toBe('claiming');
    h.signOut();
    expect(h.result.current.state).toEqual({ kind: 'idle' });
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('a settlement cancels the 30 s timer', () => {
    vi.useFakeTimers();
    try {
      const h = landed();
      h.signIn();
      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      settled({ outcome: 'none', email: 'a@b.edu' });
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(h.result.current.state).toEqual({ kind: 'failed', settled: { outcome: 'none', email: 'a@b.edu' } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('dismiss from failed returns to idle', () => {
    const h = landed();
    h.signIn();
    settled({ outcome: 'error', code: 'functions/internal' });
    act(() => {
      h.result.current.dismiss();
    });
    expect(h.result.current.state).toEqual({ kind: 'idle' });
  });
});
