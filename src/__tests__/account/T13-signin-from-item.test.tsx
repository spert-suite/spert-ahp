// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T13, §6.2, I12: signing in from inside a browser decision: its last edit is in the browser store, no write
 * reached any spertahp_projects or spertahp_settings document, there is no access-denied notice, and the app is on the
 * collection screen. (The URL half does not apply: AHP has no item URLs, contract C2.)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { createStructureDoc } from '../../core/models/AHPModel';
import { decisionOrSettingsWrites, flush, freshPage, h1, makeUser, mountApp, openTile, seedAcceptance, seedAdopted, seedBrowserDecision, signInInteractive, uploadDialog } from './harness';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

describe('T13: signing in from inside a browser decision', () => {
  it('a comparison still in its 1.5 s debounce lands in the browser store; nothing reaches the account', async () => {
    seedAdopted('local');
    const id = await seedBrowserDecision('Laptop');
    const item = (n: number) => ({ id: 'c' + n, label: 'Criterion ' + n, description: '' });
    await new LocalStorageAdapter().updateStructure(id, createStructureDoc([item(1), item(2)], [item(3), item(4)]));
    seedAcceptance('ana');
    mountApp();
    await flush();
    await openTile('Laptop');
    fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Compare' }));
    await flush();
    fireEvent.click(screen.getAllByRole('button', { name: /^Set comparison to position / })[0]!);
    const responses = () => Object.keys(localStorage).filter((k) => k.startsWith('ahp/models/' + id + '/responses/'));
    const judged = () => responses().some((k) => Object.keys(JSON.parse(localStorage.getItem(k)!).criteriaMatrix ?? {}).length > 0);
    expect(judged()).toBe(false); // still in the debounce
    await signInInteractive(makeUser('ana'));
    await flush();
    expect(judged()).toBe(true);
    expect(decisionOrSettingsWrites()).toEqual([]);
    expect(screen.queryByText(/no longer have access|not found/i)).toBeNull();
    expect(h1()).toBe('Decisions');
  });

  it('a title still being typed lands in the browser store too', async () => {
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
    expect(uploadDialog()).not.toBeNull(); // edited in this page: the offer opens, with nothing ticked or sent
  });
});
