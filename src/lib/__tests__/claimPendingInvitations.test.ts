// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { User } from 'firebase/auth';

// The claim module (v0.21.3, WI-3). Event names are written out as literals here, never imported, so a misspelt
// constant or dispatcher fails these tests.
const SETTLED = 'spert:invite-claim-settled';
const CHANGED = 'spert:models-changed';

const { env, mockCall } = vi.hoisted(() => ({
  env: { enabled: true, available: true, functions: { __mock: true } as unknown },
  mockCall: vi.fn(),
}));

vi.mock('../featureFlags', () => ({
  get INVITATIONS_ENABLED() {
    return env.enabled;
  },
}));

vi.mock('../firebase', () => ({
  get functions() {
    return env.functions;
  },
  get isFirebaseAvailable() {
    return env.available;
  },
  INVITE_CLAIM_SETTLED_EVENT: 'spert:invite-claim-settled',
}));

vi.mock('../callables', () => ({ callClaimPendingInvitations: mockCall }));

import { claimPendingInvitationsAndNotify, CLAIM_DOWNGRADED_CODE } from '../claimPendingInvitations';

function makeUser(overrides: Partial<User> = {}): User {
  return { uid: 'u1', email: 'invitee@example.edu', emailVerified: false, ...overrides } as User;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function record() {
  const events: { name: string; detail: unknown }[] = [];
  const on = (name: string) => (e: Event) => events.push({ name, detail: (e as CustomEvent).detail });
  const s = on(SETTLED);
  const c = on(CHANGED);
  window.addEventListener(SETTLED, s);
  window.addEventListener(CHANGED, c);
  return { events, stop: () => { window.removeEventListener(SETTLED, s); window.removeEventListener(CHANGED, c); } };
}

describe('claimPendingInvitationsAndNotify (WI-3)', () => {
  let rec: ReturnType<typeof record>;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let debugSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    env.enabled = true;
    env.available = true;
    env.functions = { __mock: true };
    mockCall.mockReset();
    rec = record();
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
  });

  afterEach(() => {
    rec.stop();
    errorSpy.mockRestore();
    debugSpy.mockRestore();
  });

  // ── Condition 1: the guard is gone, and only the guard ──
  it('calls the callable for a user whose email is NOT verified (every Microsoft sign-in)', async () => {
    mockCall.mockResolvedValue({ claimed: [] });
    claimPendingInvitationsAndNotify(makeUser({ emailVerified: false }));
    await flush();
    expect(mockCall).toHaveBeenCalledTimes(1);
  });

  it('keeps the kill switch: INVITATIONS_ENABLED off → no call, nothing dispatched', async () => {
    env.enabled = false;
    claimPendingInvitationsAndNotify(makeUser());
    await flush();
    expect(mockCall).not.toHaveBeenCalled();
    expect(rec.events).toEqual([]);
  });

  it('Functions not initialised → no call, nothing dispatched', async () => {
    env.functions = null;
    claimPendingInvitationsAndNotify(makeUser());
    await flush();
    expect(mockCall).not.toHaveBeenCalled();
    expect(rec.events).toEqual([]);
  });

  it('Firebase not available → no call, nothing dispatched', async () => {
    env.available = false;
    claimPendingInvitationsAndNotify(makeUser());
    await flush();
    expect(mockCall).not.toHaveBeenCalled();
    expect(rec.events).toEqual([]);
  });

  // ── Conditions 2 and 3: one event per settlement, the right one ──
  it('rows → spert:models-changed with { claimed } exactly as before, and no settled event', async () => {
    const claimed = [
      { appId: 'spertahp', modelId: 'm1', modelName: 'Pricing decision' },
      { appId: 'spertstorymap', modelId: 'p1', modelName: 'Roadmap' },
    ];
    mockCall.mockResolvedValue({ claimed });
    claimPendingInvitationsAndNotify(makeUser());
    await flush();
    expect(rec.events).toEqual([{ name: CHANGED, detail: { claimed } }]);
  });

  it('an empty answer → settled none with the email, exactly once, and no models-changed', async () => {
    mockCall.mockResolvedValue({ claimed: [] });
    claimPendingInvitationsAndNotify(makeUser({ email: 'a@b.edu' }));
    await flush();
    expect(rec.events).toEqual([{ name: SETTLED, detail: { outcome: 'none', email: 'a@b.edu' } }]);
  });

  it('an empty answer for a user with no email → settled none with email null', async () => {
    mockCall.mockResolvedValue({ claimed: [] });
    claimPendingInvitationsAndNotify(makeUser({ email: null }));
    await flush();
    expect(rec.events).toEqual([{ name: SETTLED, detail: { outcome: 'none', email: null } }]);
  });

  it('an answer with no claimed array settles as none', async () => {
    mockCall.mockResolvedValue({});
    claimPendingInvitationsAndNotify(makeUser());
    await flush();
    expect(rec.events).toEqual([{ name: SETTLED, detail: { outcome: 'none', email: 'invitee@example.edu' } }]);
  });

  it('a rejection → settled error with its code, exactly once', async () => {
    mockCall.mockRejectedValue(Object.assign(new Error('boom'), { code: 'functions/unavailable' }));
    claimPendingInvitationsAndNotify(makeUser());
    await flush();
    expect(rec.events).toEqual([{ name: SETTLED, detail: { outcome: 'error', code: 'functions/unavailable' } }]);
  });

  it('a rejection without a code settles as error "unknown"', async () => {
    mockCall.mockRejectedValue(new Error('no code'));
    claimPendingInvitationsAndNotify(makeUser());
    await flush();
    expect(rec.events).toEqual([{ name: SETTLED, detail: { outcome: 'error', code: 'unknown' } }]);
  });

  // ── R11: never throws synchronously ──
  it('a synchronous throw before the promise exists → settled error, never a throw (R11)', () => {
    mockCall.mockImplementation(() => {
      throw Object.assign(new Error('sync'), { code: 'functions/internal' });
    });
    expect(() => claimPendingInvitationsAndNotify(makeUser())).not.toThrow();
    expect(rec.events).toEqual([{ name: SETTLED, detail: { outcome: 'error', code: 'functions/internal' } }]);
  });

  // ── Condition 4: the debug downgrade is exactly one code wide ──
  it('downgrades functions/failed-precondition, and only it, to console.debug', async () => {
    expect(CLAIM_DOWNGRADED_CODE).toBe('functions/failed-precondition');
    mockCall.mockRejectedValue(Object.assign(new Error('x'), { code: 'functions/failed-precondition' }));
    claimPendingInvitationsAndNotify(makeUser());
    await flush();
    expect(debugSpy).toHaveBeenCalledWith('claimPendingInvitations refused:', 'functions/failed-precondition');
    expect(errorSpy).not.toHaveBeenCalled();
    expect(rec.events).toHaveLength(1);
  });

  it('positive control: functions/unauthenticated is logged at console.error, not debug', async () => {
    mockCall.mockRejectedValue(Object.assign(new Error('x'), { code: 'functions/unauthenticated' }));
    claimPendingInvitationsAndNotify(makeUser());
    await flush();
    expect(errorSpy).toHaveBeenCalledWith('claimPendingInvitations failed:', 'functions/unauthenticated');
    expect(debugSpy).not.toHaveBeenCalled();
  });
});
