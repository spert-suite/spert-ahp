// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** ACCT26 T9: no page reload anywhere in the account flows (MSB precedent: window.location replaced). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { emitAuth, flush, freshPage, makeUser, mountApp, restore, seedAcceptance, seedAdopted, seedBrowserDecision, signInInteractive, signOutViaDialog, uploadDialog } from './harness';
import { seedDoc } from '../fakes/fakeFirestore';

const reload = vi.fn();
beforeEach(() => {
  freshPage();
  reload.mockClear();
  const real = window.location;
  vi.stubGlobal('location', { href: real.href, pathname: '/', search: '', hash: '', origin: real.origin, reload, assign: reload, replace: reload });
});
afterEach(() => vi.unstubAllGlobals());

describe('T9: no reload', () => {
  it('sign in, the upload, sign out by choice, signed out elsewhere, the Terms sign-out', async () => {
    seedAdopted('local');
    await seedBrowserDecision('Laptop');
    seedAcceptance('ana');
    mountApp();
    await flush();
    await signInInteractive(makeUser('ana'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Review…' })[0]!);
    const d = uploadDialog()!;
    fireEvent.click(within(d).getByRole('checkbox', { name: /Laptop/ }));
    await act(async () => fireEvent.click(within(d).getByRole('button', { name: 'Move 1 decision' })));
    await flush();
    await act(async () => fireEvent.click(within(uploadDialog()!).getAllByRole('button', { name: 'Close' }).at(-1)!));
    await flush();
    await signOutViaDialog();
    await signInInteractive(makeUser('ana'));
    await act(async () => emitAuth(null));
    await flush();
    seedDoc('users/ana', { tosVersion: '01-01-2020' });
    localStorage.removeItem('ahp/tos-accepted-version');
    await restore(makeUser('ana'));
    expect(reload).not.toHaveBeenCalled();
  });
});
