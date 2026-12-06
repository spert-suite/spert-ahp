// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { type ReactNode } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useInvitationLanding, type InvitationLandingState } from '../../hooks/useInvitationLanding';
import {
  CLAIMING_MESSAGE,
  claimedElsewhereMessage,
  describeClaimFailure,
} from '../../lib/claimWording';
import { GoogleLogo, MicrosoftLogo } from './AuthProviderLogos';
import Segments from '../account/Segments';
import { useSignIn } from '../account/useSignIn';
import { AHP_WORDS } from '../../account/words';
import {
  NO_FIREBASE_TEXT,
  SIGN_IN_WITH_GOOGLE,
  SIGN_IN_WITH_MICROSOFT,
  SIGNING_IN,
  invitationSignedOutText,
} from '../../lib/spert-account';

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

/**
 * The signed-out banner's two buttons (ACCOUNT-CONTRACT §10): the Terms gate, the popup and §6.3's words, through the
 * same hook as the Account dialog (T11), so an error is shown here rather than swallowed.
 */
function SignInButtons({ firebaseAvailable }: { firebaseAvailable: boolean }) {
  const { error, busy, signIn } = useSignIn();
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-2">
        {(['google', 'microsoft'] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => void signIn(p)}
            disabled={!firebaseAvailable || busy !== null}
            className="flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {p === 'google' ? <GoogleLogo /> : <MicrosoftLogo />}
            {busy === p ? SIGNING_IN : p === 'google' ? SIGN_IN_WITH_GOOGLE : SIGN_IN_WITH_MICROSOFT}
          </button>
        ))}
      </div>
      {!firebaseAvailable && <div className="mt-1 text-xs">{NO_FIREBASE_TEXT}</div>}
      {error && (
        <div role="alert" className="mt-2 text-xs">
          <Segments value={error} />
        </div>
      )}
    </>
  );
}

function content(
  shown: Shown,
  state: Visible,
  opts: { firebaseAvailable: boolean },
): ReactNode {
  switch (shown) {
    case 'invited':
      return (
        <>
          <div className="font-medium">
            <Segments value={invitationSignedOutText(AHP_WORDS)} />
          </div>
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
 *   claimed            — `--success`, "You've been added to …"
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
        {content(shown, state, { firebaseAvailable })}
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
