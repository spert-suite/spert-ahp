// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T13, §6.2, I12: signing in from inside a browser decision: its last edit is in the browser store, no write
 * reached any spertahp_projects or spertahp_settings document, there is no access-denied notice, and the app is on the
 * collection screen. (The URL half does not apply: AHP has no item URLs, contract C2.)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { decisionOrSettingsWrites, flush, freshPage, h1, makeUser, mountApp, openTile, seedAcceptance, seedAdopted, seedBrowserDecision, signInInteractive, uploadDialog } from './harness';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

describe('T13: signing in from inside a browser decision', () => {
  it('the edit lands in the browser store; nothing reaches the account; the collection screen; no access-denied', async () => {
    seedAdopted('local');
    const id = await seedBrowserDecision('Laptop');
    seedAcceptance('ana');
    mountApp();
    await flush();
    await openTile('Laptop');
    const title = screen.getByLabelText('Title');
    fireEvent.focus(title);
    fireEvent.change(title, { target: { value: 'Laptop, last edit' } });
    await signInInteractive(makeUser('ana'));
    await flush();
    expect(JSON.parse(localStorage.getItem('ahp/models/' + id + '/meta')!).title).toBe('Laptop, last edit');
    expect(decisionOrSettingsWrites()).toEqual([]);
    expect(screen.queryByText(/no longer have access|not found/i)).toBeNull();
    expect(h1()).toBe('Decisions');
    // Edited in this page, so the offer opens (§7.2), and nothing is ticked or sent.
    expect(uploadDialog()).not.toBeNull();
  });
});
