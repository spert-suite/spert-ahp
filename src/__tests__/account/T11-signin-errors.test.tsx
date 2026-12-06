// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T11, §6.3: one hook (useSignIn) maps every failure through the module's signInErrorMessage, and the Account
 * dialog and the invitation banner both use it, so both show the same words and neither swallows an error.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, renderHook, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { accountDialog, authState, chip, flush, freshPage, mountApp, seedAdopted } from './harness';
import { useSignIn } from '../../components/account/useSignIn';
import { AuthContext } from '../../contexts/AuthContext';
import { authValue } from '../contextValues';
import { plainText, signInErrorMessage, type Provider } from '../../lib/spert-account';
import { AHP_WORDS } from '../../account/words';

beforeEach(() => {
  freshPage();
  (globalThis as Record<string, unknown>).__INVITATIONS_ENABLED = true;
});
afterEach(() => vi.unstubAllGlobals());

const CODES = [
  'auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled', 'auth/popup-blocked',
  'auth/account-exists-with-different-credential', 'auth/network-request-failed', 'auth/too-many-requests',
  'auth/unauthorized-domain', 'auth/internal-error', 'auth/something-new',
];

describe('T11: the sign-in errors, one hook for both places', () => {
  it('the hook shows the module’s words for every code and provider, and nothing when the module says nothing', async () => {
    for (const provider of ['google', 'microsoft'] as Provider[]) {
      for (const code of CODES) {
        const wrapper = ({ children }: { children: ReactNode }) => (
          <AuthContext.Provider value={authValue({ requestSignIn: async () => ({ ok: false, code }) })}>{children}</AuthContext.Provider>
        );
        const { result } = renderHook(() => useSignIn(), { wrapper });
        await act(async () => result.current.signIn(provider));
        expect(result.current.error, code + ' ' + provider).toEqual(signInErrorMessage(code, provider, AHP_WORDS));
      }
    }
  });

  it('the Account dialog shows it', async () => {
    seedAdopted('local');
    localStorage.setItem('ahp/tos-accepted-version', '10-26-2026');
    mountApp();
    await flush();
    authState.nextPopup = { code: 'auth/popup-blocked' };
    fireEvent.click(chip());
    await act(async () => fireEvent.click(within(accountDialog()!).getByRole('button', { name: 'Sign in with Google' })));
    await flush();
    expect(within(accountDialog()!).getByRole('alert').textContent).toBe(
      plainText(signInErrorMessage('auth/popup-blocked', 'google', AHP_WORDS)!),
    );
  });

  it('the invitation banner shows it too (until v0.22.0 it swallowed every error)', async () => {
    seedAdopted('local');
    localStorage.setItem('ahp/tos-accepted-version', '10-26-2026');
    window.history.replaceState({}, '', '/?invite=tok-1');
    mountApp();
    await flush();
    authState.nextPopup = { code: 'auth/network-request-failed' };
    const banner = screen.getByRole('region', { name: 'Invitation banner' });
    await act(async () => fireEvent.click(within(banner).getByRole('button', { name: 'Sign in with Microsoft' })));
    await flush();
    expect(within(banner).getByRole('alert').textContent).toBe(
      plainText(signInErrorMessage('auth/network-request-failed', 'microsoft', AHP_WORDS)!),
    );
  });
});
