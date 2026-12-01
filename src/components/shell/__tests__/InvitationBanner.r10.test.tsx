// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { AuthContext } from '../../../contexts/AuthContext';
import { StorageContext } from '../../../contexts/StorageContext';
import { LocalStorageAdapter } from '../../../storage/LocalStorageAdapter';
import type { InvitationLandingState } from '../../../hooks/useInvitationLanding';

// WI-3 ruling R10 (v0.21.3): `pre_auth` with a signed-in user renders as `claiming`. The real hook moves to
// `claiming` within the render that sees the user, so this file drives the banner with a stubbed hook to reach the
// pairing directly: the one place the banner itself must decide.
const hook = vi.hoisted(() => ({ state: { kind: 'idle' } as InvitationLandingState }));
vi.mock('../../../hooks/useInvitationLanding', () => ({
  useInvitationLanding: () => ({ state: hook.state, dismiss: () => {} }),
}));

import InvitationBanner from '../InvitationBanner';

function wrapperFor(getUser: () => { uid: string } | null) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AuthContext.Provider
        value={{
          user: getUser() as never,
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
            adapter: new LocalStorageAdapter(),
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

const root = () => screen.getByRole('region', { name: 'Invitation banner' });
const live = () => root().querySelector('[aria-live="polite"]') as HTMLElement;

describe('InvitationBanner — R10: pre_auth with a signed-in user renders as claiming', () => {
  it('shows "Verifying invitation…" in info, and no sign-in buttons', () => {
    hook.state = { kind: 'pre_auth', tokenId: 't' };
    render(<InvitationBanner />, { wrapper: wrapperFor(() => ({ uid: 'u1' })) });
    expect(root().className).toBe('sf-notice sf-notice--info relative');
    expect(live().textContent).toBe('Verifying invitation…');
    expect(screen.queryByRole('button', { name: /sign in with/i })).toBeNull();
  });

  it('keeps the same root and live region: pre_auth signed out → pre_auth signed in → claiming → failed', () => {
    let user: { uid: string } | null = null;
    hook.state = { kind: 'pre_auth', tokenId: 't' };
    const v = render(<InvitationBanner />, { wrapper: wrapperFor(() => user) });
    const r0 = root();
    const l0 = live();
    screen.getByRole('button', { name: /sign in with google/i });

    user = { uid: 'u1' };
    v.rerender(<InvitationBanner />);
    expect(root()).toBe(r0);
    expect(live()).toBe(l0);
    expect(l0.textContent).toBe('Verifying invitation…');

    hook.state = { kind: 'claiming', tokenId: 't' };
    v.rerender(<InvitationBanner />);
    expect(root()).toBe(r0);
    expect(live()).toBe(l0);
    expect(l0.textContent).toBe('Verifying invitation…');

    hook.state = { kind: 'failed', settled: null };
    v.rerender(<InvitationBanner />);
    expect(root()).toBe(r0);
    expect(live()).toBe(l0);
    expect(r0.className).toBe('sf-notice sf-notice--caution relative');
  });
});
