// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T15, I11, §9.4: signed in and settled, but the first account load cannot reach the server: the framed error,
 * never an empty list (no Welcome panel), no candidates line, and nothing to create or import.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { flush, freshPage, makeUser, mountApp, restore, seedAcceptance, seedAdopted, seedBrowserDecision } from './harness';
import { fake } from '../fakes/fakeFirestore';
import { plainText, unreachableText } from '../../lib/spert-account';
import { AHP_WORDS } from '../../account/words';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

describe('T15: an account that cannot be reached is never shown as an empty list', () => {
  it('offline at a restore', async () => {
    seedAdopted('cloud');
    await seedBrowserDecision('Browser decision');
    seedAcceptance('ana');
    localStorage.setItem('ahp/acct/hint', '1');
    localStorage.setItem('ahp/tos-accepted-version', '10-26-2026');
    fake.offline = true;
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    const body = document.querySelector('[data-account-body="unreachable"]');
    expect(body?.textContent).toContain(plainText(unreachableText(AHP_WORDS)));
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(document.querySelector('[data-sf="empty"]')).toBeNull();
    expect(document.querySelector('[data-account-notice="candidates"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /New Decision|Import/ })).toBeNull();
    expect(screen.queryByText('Browser decision')).toBeNull();
  });
});
