// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState, type ReactNode } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useStorage } from '../../contexts/StorageContext';
import { useInvitationLanding, type InvitationLandingState } from '../../hooks/useInvitationLanding';
import {
  CLAIMING_MESSAGE,
  claimedElsewhereMessage,
  claimedLocalHint,
  describeClaimFailure,
} from '../../lib/claimWording';
import { GoogleLogo, MicrosoftLogo } from './AuthProviderLogos';

type Visible = Exclude<InvitationLandingState, { kind: 'idle' }>;

/**
 * What the banner shows. `pre_auth` with a signed-in user is shown as `claiming` (WI-3 ruling R10): the claim fires
 * before setUser, and the hook's sign-in edge follows the user, so that pairing can be rendered; showing the sign-in
 * buttons to a signed-in person, as before v0.21.3, or showing nothing, which would unmount the live region, are both
 * wrong there.
 */
type Shown = 'invited' | 'claiming' | 'claimed' | 'claimed_elsewhere' | 'failed';

function shownFor(state: Visible, signedIn: boolean): Shown {
  if (state.kind === 'pre_auth') return signedIn ? 'claiming' : 'invited';
  return state.kind;
}

/** The frame's notice variant for each state (plan §3.4): waiting is info, the two successes success, failure caution. */
const VARIANT: Readonly<Record<Shown, string>> = {
  invited: 'sf-notice--info',
  claiming: 'sf-notice--info',
  claimed: 'sf-notice--success',
  claimed_elsewhere: 'sf-notice--success',
  failed: 'sf-notice--caution',
};

function SignInButtons({ firebaseAvailable }: { firebaseAvailable: boolean }) {
  const { signInWithGoogle, signInWithMicrosoft } = useAuth();
  const [busy, setBusy] = useState<'google' | 'microsoft' | null>(null);

  if (!firebaseAvailable) {
    return (
      <div className="mt-0.5 text-xs text-blue-800 dark:text-blue-300">
        Cloud sign-in is unavailable in this build.
      </div>
    );
  }

  const handleSignIn = async (provider: 'google' | 'microsoft') => {
    setBusy(provider);
    try {
      if (provider === 'google') await signInWithGoogle();
      else await signInWithMicrosoft();
      // useInvitationLanding moves to 'claiming' once the user is set, then to the claim's outcome. If sign-in
      // failed, the sessionStorage token stays put so a retry still works.
    } catch {
      // AuthContext surfaces sign-in errors via signInError; nothing to do here.
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="mt-0.5 text-xs text-blue-800 dark:text-blue-300">
        Sign in with the email address that received this invitation to accept.
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => { void handleSignIn('google'); }}
          disabled={busy !== null}
          className="flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          <GoogleLogo />
          {busy === 'google' ? 'Signing in…' : 'Sign in with Google'}
        </button>
        <button
          type="button"
          onClick={() => { void handleSignIn('microsoft'); }}
          disabled={busy !== null}
          className="flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          <MicrosoftLogo />
          {busy === 'microsoft' ? 'Signing in…' : 'Sign in with Microsoft'}
        </button>
      </div>
    </>
  );
}

function content(
  shown: Shown,
  state: Visible,
  opts: { firebaseAvailable: boolean; localMode: boolean },
): ReactNode {
  switch (shown) {
    case 'invited':
      return (
        <>
          <div className="font-medium">You&rsquo;ve been invited to a SPERT AHP decision.</div>
          <SignInButtons firebaseAvailable={opts.firebaseAvailable} />
        </>
      );
    case 'claiming':
      return <div>{CLAIMING_MESSAGE}</div>;
    case 'claimed': {
      // R9 makes every claimed row's name non-blank ("Untitled"), so the pre-v0.21.3 fallback "a shared decision"
      // could no longer be reached and is gone.
      const names = state.kind === 'claimed' ? state.modelNames : [];
      return (
        <>
          <div>
            You&rsquo;ve been added to <span className="font-medium">{names.join(', ')}</span>.
          </div>
          {opts.localMode && <div className="mt-0.5">{claimedLocalHint(names.length)}</div>}
        </>
      );
    }
    case 'claimed_elsewhere':
      return <div>{claimedElsewhereMessage(state.kind === 'claimed_elsewhere' ? state.apps : [])}</div>;
    case 'failed':
      return <div>{describeClaimFailure(state.kind === 'failed' ? state.settled : null)}</div>;
  }
}

/**
 * Renders the dismissible banner for the ?invite=tokenId landing flow: hidden when the hook is 'idle', otherwise ONE
 * frame notice whose variant follows the state (v0.21.3, WI-3):
 *
 *   invited            — `--info`, `pre_auth` signed out, with the Google and Microsoft sign-in buttons
 *   claiming           — `--info`, "Verifying invitation…" (also `pre_auth` signed in, R10)
 *   claimed            — `--success`, "You've been added to …", and in local mode where to see it (R13)
 *   claimed_elsewhere  — `--success`, the claim landed in another SPERT app
 *   failed             — `--caution`, no invitation found, refused, or no answer (the hook's `settled`)
 *
 * The root, and the `aria-live="polite"` region inside it, stay the same nodes from the first visible state to the
 * last (WI-3 ruling R8, contract note 1), so each transition is announced: a claim's result arrives without any page
 * change. The root keeps `role="region"`. The sign-in buttons and the × keep their own look; only "Got it"-style
 * buttons take `.sf-notice-dismiss`.
 */
export default function InvitationBanner() {
  const { state, dismiss } = useInvitationLanding();
  const { user, firebaseAvailable } = useAuth();
  const { mode } = useStorage();

  if (state.kind === 'idle') return null;

  const shown = shownFor(state, user !== null);

  return (
    <div
      role="region"
      aria-label="Invitation banner"
      // The frame's notice (contract §3): full column width, first in the notices slot.
      className={`sf-notice ${VARIANT[shown]} relative`}
      data-invitation-state={shown}
    >
      <div className="pr-6" aria-live="polite">
        {content(shown, state, { firebaseAvailable, localMode: mode === 'local' })}
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss invitation banner"
        className="absolute top-2 right-2 rounded px-2 py-0.5 text-blue-600 hover:bg-blue-100 hover:text-blue-800 dark:text-blue-300 dark:hover:bg-blue-900/40 dark:hover:text-blue-100"
      >
        ×
      </button>
    </div>
  );
}
