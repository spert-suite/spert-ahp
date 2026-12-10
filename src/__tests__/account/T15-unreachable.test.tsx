// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T15, I11, §9.4: signed in and settled, but the first account load cannot reach the server: the framed error,
 * never an empty list (no Welcome panel), no candidates line, and nothing to create or import.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { flush, freshPage, makeUser, mountApp, restore, seedAcceptance, seedAccountDecision, seedAdopted, seedBrowserDecision, tileTitles } from './harness';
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

describe('T15 (v0.23.2): every list load, not only the first (K7, design review -01, -04)', () => {
  async function signedInOnDecisions(): Promise<void> {
    seedAdopted('cloud');
    seedAccountDecision('acct-1', 'Plan', 'ana');
    seedAcceptance('ana');
    localStorage.setItem('ahp/acct/hint', '1');
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(tileTitles()).toEqual(['Plan']);
  }
  const nav = (name: string) => fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name }));

  it('-01: offline after a ready load, a return to Decisions shows §9.4, never the cached list; Try again restores it', async () => {
    await signedInOnDecisions();
    fake.offline = true; // the cache still holds the last-read list (LRU)
    nav('Settings');
    await flush();
    nav('Decisions');
    await flush();
    expect(document.querySelector('[data-account-body="unreachable"]')).not.toBeNull();
    expect(tileTitles()).toEqual([]);
    fake.offline = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await flush();
    await flush();
    expect(tileTitles()).toEqual(['Plan']);
  });

  it('-04: a decision deleted elsewhere never renders on return; the page waits for its own read', async () => {
    await signedInOnDecisions();
    nav('Settings');
    await flush();
    fake.docs.delete('spertahp_projects/acct-1'); // deleted from Manage, or in another tab
    nav('Decisions');
    expect(document.querySelector('[data-account-body="loading"]')).not.toBeNull(); // before the read returns
    expect(tileTitles()).toEqual([]);
    expect(document.querySelector('[data-sf="empty"]')).toBeNull();
    await flush();
    expect(tileTitles()).toEqual([]);
    expect(document.querySelector('[data-sf="empty"]')).not.toBeNull(); // the account's list is now known to be empty
  });
});
