// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** ACCT26 T1 (ACCOUNT-CONTRACT §14): signing in shows the account's decisions with no further step. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { freshPage, makeUser, mountApp, seedAccountDecision, seedBrowserDecision, signInInteractive, tileTitles, flush } from './harness';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

describe('T1: signing in shows the account’s decisions, with no further step', () => {
  it('the list becomes the account’s, and the browser’s are not shown', async () => {
    await seedBrowserDecision('Browser one');
    await seedBrowserDecision('Browser two');
    seedAccountDecision('acct-1', 'In my account', 'ana');
    mountApp();
    await flush();
    expect(tileTitles().sort()).toEqual(['Browser one', 'Browser two']);

    await signInInteractive(makeUser('ana'));
    await flush();

    expect(tileTitles()).toEqual(['In my account']);
  });
});
