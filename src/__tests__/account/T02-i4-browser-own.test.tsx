// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T2, I4 (ACCOUNT-CONTRACT §14): on a post-adoption state, sign in, sign out, sign in, sign out, then restore:
 * this browser's decisions, settings and per-item preferences are unchanged. Excluded by name only: the stored Terms
 * acceptance and a pending acceptance write, the hint, upload records, D10's marker and dismissals.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { flush, freshPage, makeUser, mountApp, restore, seedAccountDecision, seedAcceptance, seedAdopted, seedBrowserDecision, signInInteractive, signOutViaDialog, snapshotStorage } from './harness';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

const EXCLUDED = [
  'local:ahp/tos-accepted-version',
  'local:ahp/tos-write-pending',
  'local:ahp/acct/hint',
  'local:ahp/acct/upload/',
  'local:ahp/acct/d10/',
  // v0.23.2: D10's record, consumed at the first signed-in settle (R5), and the account lock's fallback key (K3).
  'local:ahp/acct/oldMode',
  'local:ahp/acct/lock/',
  'local:ahp/acct/dismissed/',
];
const kept = (snap: Record<string, string>) =>
  Object.fromEntries(Object.entries(snap).filter(([k]) => !EXCLUDED.some((x) => k.startsWith(x))));

describe('T2: signing in and out never changes this browser’s own decisions, settings or preferences (I4)', () => {
  it('through two sign-ins, two sign-outs by choice and a restore', async () => {
    seedAdopted('local');
    await seedBrowserDecision('Laptop');
    await seedBrowserDecision('Vendor');
    localStorage.setItem('ahp/exportAttribution', JSON.stringify({ name: 'Ana Ruiz', identifier: 'S1234' }));
    localStorage.setItem('ahp/suppressLocalStorageWarning', 'true');
    localStorage.setItem('spert_firstRun_seen', 'true');
    localStorage.setItem('spert-theme', 'dark');
    localStorage.setItem('ahp/workspaceId', 'ws-browser');
    seedAccountDecision('acct-1', 'In my account', 'ana');
    seedAcceptance('ana');
    const before = kept(snapshotStorage());
    expect(Object.keys(before).filter((k) => k.startsWith('local:ahp/models/')).length).toBeGreaterThan(0);

    mountApp();
    await flush();
    await signInInteractive(makeUser('ana'));
    await signOutViaDialog();
    await signInInteractive(makeUser('ana'));
    await signOutViaDialog();
    cleanup();
    localStorage.setItem('ahp/acct/hint', '1');
    mountApp();
    await restore(makeUser('ana'));
    await flush();

    expect(kept(snapshotStorage())).toEqual(before);
  });
});
