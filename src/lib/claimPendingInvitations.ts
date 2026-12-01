// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { User } from 'firebase/auth';
import {
  functions,
  isFirebaseAvailable,
  INVITE_CLAIM_SETTLED_EVENT,
  type ClaimPendingInvitationsResult,
  type InviteClaimSettledDetail,
} from './firebase';
import { callClaimPendingInvitations } from './callables';
import { INVITATIONS_ENABLED } from './featureFlags';

/**
 * The ONE rejection code logged at debug rather than error, and it must stay exactly one. The claim callable throws
 * it for a caller whose email is unverified AND whose sign-in provider is not allowlisted; since landing v2.5.34
 * Microsoft is allowlisted, so it reaches only a Google account that Firebase reports unverified. Widening this to any
 * other code silences the failure channel this module exists to open.
 */
export const CLAIM_DOWNGRADED_CODE = 'functions/failed-precondition';

function dispatch<T>(name: string, detail: T): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<T>(name, { detail }));
}

function settleAnswer(claimed: ClaimPendingInvitationsResult['claimed'], email: string | null): void {
  if (claimed.length === 0) {
    // No pending row for this address, or every row was expired, pointed at a deleted decision, or failed its own
    // transaction: the server answers `[]` for all of them, and when the token carries no email at all.
    dispatch<InviteClaimSettledDetail>(INVITE_CLAIM_SETTLED_EVENT, { outcome: 'none', email });
    return;
  }
  // Unchanged since v0.11.0: every app's rows, unfiltered. DashboardPanel re-lists on it.
  dispatch('spert:models-changed', { claimed });
}

function settleRejection(err: unknown): void {
  const code = (err as { code?: unknown } | null)?.code;
  const known = typeof code === 'string' ? code : 'unknown';
  if (known === CLAIM_DOWNGRADED_CODE) {
    console.debug('claimPendingInvitations refused:', known);
  } else {
    console.error('claimPendingInvitations failed:', known);
  }
  dispatch<InviteClaimSettledDetail>(INVITE_CLAIM_SETTLED_EVENT, { outcome: 'error', code: known });
}

/**
 * Ask the claimPendingInvitations callable to accept every pending invitation for the signed-in address, and report
 * its answer through exactly one window event:
 *
 *   `spert:models-changed`        — one or more rows (detail `{ claimed }`, every app's rows, unfiltered, as before)
 *   `spert:invite-claim-settled`  — no rows (`{ outcome: 'none', email }`) or a rejection (`{ outcome: 'error', code }`)
 *
 * useInvitationLanding turns either into what the InvitationBanner says. Fire and forget: AuthProvider calls it from
 * `onAuthStateChanged`, after the Terms check, and never awaits it. Idempotent on the server, so it is safe on every
 * auth resolution.
 *
 * Guards: the `INVITATIONS_ENABLED` kill switch, and Firebase or its Functions instance not initialised (no call,
 * nothing dispatched). Nothing else.
 *
 * ⚠️ v0.21.3 (WI-3): the `emailVerified` guard is DELETED. It read `if (!firebaseUser.emailVerified) return;` and
 * claimed to spare "Microsoft personal MSA" accounts a doomed call. But Firebase marks EVERY `microsoft.com` sign-in
 * `emailVerified: false`, work and school accounts included, so the guard stopped every Microsoft user from ever
 * asking the server, which has accepted Microsoft since landing v2.5.34. The server's check is the policy; the client
 * does not decide. Do not re-add a provider or verified check here. (MyScrumBudget v0.38.1, Forecaster v0.54.4 and
 * Story Map v0.59.3 removed the same line.)
 *
 * Never reads the invitation document: as the invitee, that read hits `email_verified == true` in the rules and would
 * re-break the same people.
 *
 * NEVER THROWS SYNCHRONOUSLY. AuthProvider calls this before `setUser`, so a throw here would leave the person looking
 * signed out. Everything that runs before the callable's promise exists is inside the `try`; a throw there is settled
 * as a rejection, like any other.
 *
 * `.then(onAnswer, onRejection)` rather than `.then().catch()`, so an error thrown while dispatching the answer can
 * never dispatch a second event.
 */
export function claimPendingInvitationsAndNotify(firebaseUser: User): void {
  let call: Promise<ClaimPendingInvitationsResult>;
  try {
    if (!INVITATIONS_ENABLED) return;
    if (!isFirebaseAvailable || !functions) return;
    call = callClaimPendingInvitations();
  } catch (err) {
    settleRejection(err);
    return;
  }
  void call.then((res) => settleAnswer(res?.claimed ?? [], firebaseUser.email ?? null), settleRejection);
}
