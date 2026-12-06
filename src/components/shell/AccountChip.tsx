// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useAuth } from '../../contexts/AuthContext';
import { useAccount } from '../../contexts/accountContextValue';
import {
  CHIP_LOCAL_ONLY,
  CHIP_RESTORING_TEXT,
  CHIP_SIGN_IN,
  chipAccessibleName,
  chipFirstName,
} from '../../lib/spert-account';

/** The avatar's fill: white initials on it measure 4.55 : 1. Used only as the avatar's background. */
const BRAND = '#0070f3';

/*
 * The account chip (ACCOUNT-CONTRACT §4; FRAME §3, §6, §7 fix its geometry), on the frame's `.sf-chip`. Its colours are
 * the frame's, never this file's: the state segment is the muted text colour, the action segment the link colour, and
 * no colour is set inline or by a utility on the chip or its segments (`AccountChip.frame.test.tsx`).
 *
 *   Restoring   the box, muted "Account", no icon, no action; named "Account, checking sign-in"; aria-disabled; never hidden
 *   Signed out  lock · "Local only" │ "Sign in"; named "Sign in"; opens the Account dialog
 *   Signed in   22 px avatar · first name │ cloud; named "Signed in as ‹first›. Open account."; opens the Account dialog
 *
 * With no Firebase in the build it is Signed out at once. It never navigates. `data-sf-account="1"` is the adoption
 * marker frame-check looks for (§15.2). The name "Sign in" with the visible "Local only │ Sign in" is kept (§15.3).
 */
export default function AccountChip() {
  const { user, status } = useAuth();
  const { openAccountDialog, chipRef } = useAccount();

  if (status === 'restoring') {
    return (
      <button
        type="button"
        ref={chipRef}
        aria-disabled="true"
        aria-label={chipAccessibleName('restoring', '')}
        className="sf-chip"
        data-sf="chip"
        data-sf-account="1"
        onClick={(e) => e.preventDefault()}
      >
        <span className="sf-chip-state">{CHIP_RESTORING_TEXT}</span>
      </button>
    );
  }

  if (status === 'signedIn' && user) {
    const first = chipFirstName(user.displayName, user.email);
    const initial = (first[0] ?? '?').toUpperCase();
    return (
      <button
        type="button"
        ref={chipRef}
        onClick={openAccountDialog}
        aria-haspopup="dialog"
        aria-label={chipAccessibleName('signedIn', first)}
        className="sf-chip"
        data-sf="chip"
        data-sf-account="1"
      >
        <span className="sf-chip-state">
          <span
            className="w-[22px] h-[22px] shrink-0 rounded-full flex items-center justify-center text-white text-[11px] font-medium"
            style={{ backgroundColor: BRAND }}
          >
            {initial}
          </span>
          <span className="font-medium">{first}</span>
        </span>
        <span className="sf-chip-act">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M17.5 19H9a7 7 0 1 1 6.71-9H17.5a4.5 4.5 0 0 1 0 9z" />
          </svg>
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      ref={chipRef}
      onClick={openAccountDialog}
      aria-haspopup="dialog"
      aria-label={chipAccessibleName('signedOut', '')}
      className="sf-chip"
      data-sf="chip"
      data-sf-account="1"
    >
      <span className="sf-chip-state">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
        <span>{CHIP_LOCAL_ONLY}</span>
      </span>
      <span className="sf-chip-act">{CHIP_SIGN_IN}</span>
    </button>
  );
}
