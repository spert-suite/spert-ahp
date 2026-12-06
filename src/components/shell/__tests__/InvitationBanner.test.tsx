// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { authValue, storageValue } from '../../../__tests__/contextValues';
import { AHP_WORDS } from '../../../account/words';
import { NO_FIREBASE_TEXT, invitationSignedOutText, plainText } from '../../../lib/spert-account';
import type { AuthContextType } from '../../../contexts/AuthContext';
import type { ReactNode } from 'react';
import { fireEvent, render, screen, act } from '@testing-library/react';
import { AuthContext } from '../../../contexts/AuthContext';
import { StorageContext } from '../../../contexts/StorageContext';
import { LocalStorageAdapter } from '../../../storage/LocalStorageAdapter';
import InvitationBanner from '../InvitationBanner';

vi.mock('../../../lib/featureFlags', () => ({
  get INVITATIONS_ENABLED() {
    return Boolean((globalThis as Record<string, unknown>).__INVITATIONS_ENABLED);
  },
}));

function setFlag(value: boolean) {
  (globalThis as Record<string, unknown>).__INVITATIONS_ENABLED = value;
}

function setUrl(url: string) {
  window.history.replaceState({}, '', url);
}

interface WrapperOpts {
  requestSignIn?: AuthContextType['requestSignIn'];
  firebaseAvailable?: boolean;
}

function makeWrapper(opts: WrapperOpts = {}) {
  const auth = authValue({
    firebaseAvailable: opts.firebaseAvailable ?? true,
    ...(opts.requestSignIn ? { requestSignIn: opts.requestSignIn } : {}),
  });
  const storage = storageValue(new LocalStorageAdapter(), { isCloudAvailable: opts.firebaseAvailable ?? true });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AuthContext.Provider value={auth}>
        <StorageContext.Provider value={storage}>{children}</StorageContext.Provider>
      </AuthContext.Provider>
    );
  };
}

describe('InvitationBanner', () => {
  beforeEach(() => {
    sessionStorage.clear();
    setUrl('/');
    setFlag(true);
  });

  afterEach(() => {
    setFlag(false);
  });

  it('renders nothing when no invitation is in flight', () => {
    const { container } = render(<InvitationBanner />, { wrapper: makeWrapper() });
    expect(container.firstChild).toBeNull();
  });

  it('renders the pre-auth message + both sign-in CTAs when ?invite= is captured', () => {
    setUrl('/?invite=tok123');
    render(<InvitationBanner />, { wrapper: makeWrapper() });
    // getByText / getByRole throw if the node is missing — assertion is implicit.
    // ACCT26 §10: the module's signed-out sentence, with ® as the frame's mark.
    expect(screen.getByRole('region', { name: 'Invitation banner' }).textContent).toContain(
      plainText(invitationSignedOutText(AHP_WORDS)),
    );
    screen.getByRole('button', { name: /sign in with google/i });
    screen.getByRole('button', { name: /sign in with microsoft/i });
  });

  it('with no Firebase in the build: both buttons disabled, and the module line (ACCT26 §5)', () => {
    setUrl('/?invite=tok123');
    render(<InvitationBanner />, {
      wrapper: makeWrapper({ firebaseAvailable: false }),
    });
    screen.getByText(NO_FIREBASE_TEXT);
    expect((screen.getByRole('button', { name: /sign in with google/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /sign in with microsoft/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('clicking "Sign in with Google" starts the sign-in with Google', async () => {
    setUrl('/?invite=tok123');
    const requestSignIn = vi.fn(async () => ({ ok: true }) as const);
    render(<InvitationBanner />, { wrapper: makeWrapper({ requestSignIn }) });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /sign in with google/i }));
    });
    expect(requestSignIn.mock.calls).toEqual([['google']]);
  });

  it('clicking "Sign in with Microsoft" starts the sign-in with Microsoft', async () => {
    setUrl('/?invite=tok123');
    const requestSignIn = vi.fn(async () => ({ ok: true }) as const);
    render(<InvitationBanner />, { wrapper: makeWrapper({ requestSignIn }) });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /sign in with microsoft/i }));
    });
    expect(requestSignIn.mock.calls).toEqual([['microsoft']]);
  });

  it('renders the claim message after spert:models-changed fires', () => {
    setUrl('/?invite=tok123');
    render(<InvitationBanner />, { wrapper: makeWrapper() });
    // ACCT26 §10: the module's signed-out sentence, with ® as the frame's mark.
    expect(screen.getByRole('region', { name: 'Invitation banner' }).textContent).toContain(
      plainText(invitationSignedOutText(AHP_WORDS)),
    );
    act(() => {
      window.dispatchEvent(
        new CustomEvent('spert:models-changed', {
          detail: {
            claimed: [
              { appId: 'spertahp', modelId: 'm1', modelName: 'Q3 staffing decision' },
            ],
          },
        }),
      );
    });
    screen.getByText(/added to/i);
    screen.getByText(/Q3 staffing decision/);
  });

  it('dismiss button removes the banner', () => {
    setUrl('/?invite=tok123');
    const { container } = render(<InvitationBanner />, { wrapper: makeWrapper() });
    expect(container.firstChild).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /dismiss invitation banner/i }));
    expect(container.firstChild).toBeNull();
  });
});

// ─── v0.21.3 (WI-3): one root, variants by state, a live region, R13's hint ────
describe('InvitationBanner — WI-3 states', () => {
  const SETTLED = 'spert:invite-claim-settled';
  const X_CLASS =
    'absolute top-2 right-2 rounded px-2 py-0.5 text-blue-600 hover:bg-blue-100 hover:text-blue-800 dark:text-blue-300 dark:hover:bg-blue-900/40 dark:hover:text-blue-100';

  function wrapperFor(getUser: () => { uid: string } | null, mode: 'local' | 'cloud' = 'local') {
    return function Wrapper({ children }: { children: ReactNode }) {
      return (
        <AuthContext.Provider value={authValue({ user: getUser() as never, firebaseAvailable: true })}>
          <StorageContext.Provider value={storageValue(new LocalStorageAdapter(), { mode })}>{children}</StorageContext.Provider>
        </AuthContext.Provider>
      );
    };
  }

  function landed(mode: 'local' | 'cloud' = 'local') {
    setUrl('/?invite=tok123');
    let currentUser: { uid: string } | null = null;
    const view = render(<InvitationBanner />, { wrapper: wrapperFor(() => currentUser, mode) });
    const signIn = () => {
      act(() => {
        currentUser = { uid: 'user-1' };
      });
      view.rerender(<InvitationBanner />);
    };
    return { ...view, signIn };
  }

  const root = () => screen.getByRole('region', { name: 'Invitation banner' });
  const live = () => root().querySelector('[aria-live="polite"]') as HTMLElement;

  function changed(claimed: unknown[]) {
    act(() => {
      window.dispatchEvent(new CustomEvent('spert:models-changed', { detail: { claimed } }));
    });
  }

  function settled(detail: unknown) {
    act(() => {
      window.dispatchEvent(new CustomEvent(SETTLED, { detail }));
    });
  }

  beforeEach(() => {
    sessionStorage.clear();
    setUrl('/');
    setFlag(true);
  });

  afterEach(() => {
    setFlag(false);
  });

  it('invited (pre_auth, signed out): info, with the sign-in buttons', () => {
    landed();
    expect(root().className).toBe('sf-notice sf-notice--info relative');
    screen.getByRole('button', { name: /sign in with google/i });
  });

  it('claiming: info, "Verifying invitation…", no sign-in buttons', () => {
    const v = landed();
    v.signIn();
    expect(root().className).toBe('sf-notice sf-notice--info relative');
    expect(live().textContent).toBe('Verifying invitation…');
    expect(screen.queryByRole('button', { name: /sign in with google/i })).toBeNull();
  });

  it('claimed: success, naming this app\'s decisions, with no local-mode hint (ACCT26 §10: the local tails are gone)', () => {
    const v = landed('local');
    v.signIn();
    changed([
      { appId: 'spertahp', modelId: 'm1', modelName: 'A' },
      { appId: 'spertahp', modelId: 'm2', modelName: 'B' },
    ]);
    expect(root().className).toBe('sf-notice sf-notice--success relative');
    expect(live().textContent).toBe('You’ve been added to A, B.');
  });

  it('claimed in cloud mode: no local-mode hint', () => {
    const v = landed('cloud');
    v.signIn();
    changed([{ appId: 'spertahp', modelId: 'm1', modelName: 'Pricing decision' }]);
    expect(live().textContent).toBe('You’ve been added to Pricing decision.');
  });

  it('claimed_elsewhere: success, naming the other app', () => {
    const v = landed();
    v.signIn();
    changed([{ appId: 'spertstorymap', modelId: 'p1', modelName: 'Roadmap' }]);
    expect(root().className).toBe('sf-notice sf-notice--success relative');
    expect(live().textContent).toBe(
      'Your invitation was accepted in SPERT Story Map, not in SPERT AHP. Open SPERT Story Map to see it.',
    );
  });

  it('failed (none): caution, with the email', () => {
    const v = landed();
    v.signIn();
    settled({ outcome: 'none', email: 'a@b.edu' });
    expect(root().className).toBe('sf-notice sf-notice--caution relative');
    expect(live().textContent).toMatch(/^No pending invitation was found for a@b\.edu\./);
  });

  it('failed (error): caution, worded by code; an unmapped code gets the timeout wording', () => {
    const v = landed();
    v.signIn();
    settled({ outcome: 'error', code: 'functions/teapot' });
    expect(root().className).toBe('sf-notice sf-notice--caution relative');
    expect(live().textContent).toBe(
      "We couldn't confirm your invitation. Check your connection, then open the link from your invitation email to try again.",
    );
  });

  it('the root and the live region are the same nodes from pre_auth to claiming to failed (R8, note 1)', () => {
    const v = landed();
    const r0 = root();
    const l0 = live();
    v.signIn();
    expect(root()).toBe(r0);
    expect(live()).toBe(l0);
    settled({ outcome: 'none', email: null });
    expect(root()).toBe(r0);
    expect(live()).toBe(l0);
    expect(r0.getAttribute('role')).toBe('region');
  });

  it('the × keeps its own look and name in every state', () => {
    const v = landed();
    const x = () => screen.getByRole('button', { name: 'Dismiss invitation banner' });
    expect(x().className).toBe(X_CLASS);
    v.signIn();
    expect(x().className).toBe(X_CLASS);
    settled({ outcome: 'error', code: 'functions/internal' });
    expect(x().className).toBe(X_CLASS);
    expect(x().textContent).toBe('×');
  });
});
