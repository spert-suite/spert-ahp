// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Lightweight ToS / Privacy Policy consent state for cloud sign-in.
// Mirrors the pattern used by SPERT-CFD (src/lib/consent.ts).

export const TOS_VERSION = '10-26-2026';
export const APP_ID = 'spert-ahp';
export const TOS_URL = 'https://spertsuite.com/TOS.pdf';
export const PRIVACY_URL = 'https://spertsuite.com/PRIVACY.pdf';

const LS_TOS_ACCEPTED_VERSION = 'ahp/tos-accepted-version';
const LS_TOS_WRITE_PENDING = 'ahp/tos-write-pending';

/** Has the user accepted the current ToS version on this device? */
export function hasAcceptedCurrentTos(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(LS_TOS_ACCEPTED_VERSION) === TOS_VERSION;
}

/** Record local ToS acceptance for the current version. */
export function recordLocalAcceptance(): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(LS_TOS_ACCEPTED_VERSION, TOS_VERSION);
}

/**
 * The pending acceptance write (ACCT26, ACCOUNT-CONTRACT §6.3, §9.1). Its value is the uid whose `users/{uid}` record
 * still has to be written: set before an interactive sign-in's write, cleared when it lands. While it names this
 * account, the Terms check passes without reading, and the write is retried after the load settles, unawaited.
 * (Until v0.22.0 this key held 'true' before every popup; the boot phase removes a leftover 'true'.)
 */
export function setPendingAcceptanceWrite(uid: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(LS_TOS_WRITE_PENDING, uid);
}

export function pendingAcceptanceWriteFor(uid: string): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(LS_TOS_WRITE_PENDING) === uid;
}

export function clearPendingAcceptanceWrite(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(LS_TOS_WRITE_PENDING);
}

/** A load that settles signed out (§9.3): the stored acceptance goes; a pending write for an account stays. */
export function clearLocalAcceptance(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(LS_TOS_ACCEPTED_VERSION);
}

/** Every sign-out (§8 step 4): the stored acceptance and any pending write go. */
export function clearLocalConsent(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(LS_TOS_ACCEPTED_VERSION);
  localStorage.removeItem(LS_TOS_WRITE_PENDING);
}
