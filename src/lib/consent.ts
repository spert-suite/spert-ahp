// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Lightweight ToS / Privacy Policy consent state for cloud sign-in.
// Mirrors the pattern used by SPERT-CFD (src/lib/consent.ts).

export const TOS_VERSION = '12-31-2026';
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
 * The pending acceptance write (ACCT26, ACCOUNT-CONTRACT §6.3, §9.1, K6). Its value is `{uid, version}`: whose
 * `users/{uid}` record still has to be written, and for which Terms version. Set before an interactive sign-in's write,
 * cleared when it lands. Only a pending write for this account AND the current version passes the Terms check without
 * reading, and only that one is retried after the load settles, unawaited. An older version never passes and is never
 * written as the current one (v0.23.2).
 * (v0.23.0 and v0.23.1 stored the bare uid, under `LEGACY_PENDING_VERSION`; until v0.22.0 this key held 'true' before
 * every popup, and the boot phase removes a leftover 'true'.)
 */
export function setPendingAcceptanceWrite(uid: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(LS_TOS_WRITE_PENDING, JSON.stringify({ uid, version: TOS_VERSION }));
}

/**
 * The only Terms version v0.23.0 and v0.23.1 shipped (consent.ts at 1058136 and a1b9d4d): a bare uid's version. It is
 * history, so it never moves with TOS_VERSION: moved, a note from October would be written as an acceptance of today's.
 */
export const LEGACY_PENDING_VERSION = '10-26-2026';

/** The pending write, or null. Anything that is not a `{uid, version}` object is a v0.23.0/1 bare uid. */
export function readPendingAcceptanceWrite(): { uid: string; version: string } | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem(LS_TOS_WRITE_PENDING);
  if (raw === null) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o['uid'] === 'string' && typeof o['version'] === 'string') return { uid: o['uid'], version: o['version'] };
    }
  } catch {
    // not JSON: a bare uid
  }
  return { uid: raw, version: LEGACY_PENDING_VERSION };
}

/** A pending write for this account and the CURRENT Terms version (K6). */
export function pendingAcceptanceWriteFor(uid: string): boolean {
  const p = readPendingAcceptanceWrite();
  return p !== null && p.uid === uid && p.version === TOS_VERSION;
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
