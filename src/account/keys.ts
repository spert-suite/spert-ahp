// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The browser keys of the account contract (ACCT26, ACCOUNT-CONTRACT v5, adopted in v0.23.0), the boot phase (§3.4)
 * and the "signed in here" hint (§9.1). Every new key is under `ahp/acct/`.
 *
 * | Key | Holds | Kept at sign-out? |
 * |---|---|---|
 * | `ahp/acct/boot` | the boot phase's run-once marker | yes |
 * | `ahp/acct/oldMode` | what the boot phase found: 'local-signed-in', 'local' or 'cloud' (D10) | yes |
 * | `ahp/acct/hint` | '1' while a session lives here (no identity in it) | removed (I8) |
 * | `ahp/acct/upload/<uid>/<browserId>` | an upload record (§7.1) | yes (I8 exception) |
 * | `ahp/acct/held/<uid>/<heldId>` | unsent changes held for that account (§8.1, D12) | yes (I8 exception) |
 * | `ahp/acct/dismissed/<uid>` | browser ids the person said not to show again for | yes |
 * | `ahp/acct/d10/<uid>` | D10's "shown" marker | yes |
 * | `ahp/acct/movedLine` | the signed-out "were moved" line (§7.4) | yes |
 * | `ahp/acct/lock/<uid>` | the account lock's fallback timestamp where Web Locks are missing (v0.23.2, K3) | yes |
 */

export const BOOT_KEY = 'ahp/acct/boot';
export const OLD_MODE_KEY = 'ahp/acct/oldMode';
export const HINT_KEY = 'ahp/acct/hint';
export const MOVED_LINE_KEY = 'ahp/acct/movedLine';
export const UPLOAD_PREFIX = 'ahp/acct/upload/';
export const HELD_PREFIX = 'ahp/acct/held/';
export const DISMISSED_PREFIX = 'ahp/acct/dismissed/';
export const D10_PREFIX = 'ahp/acct/d10/';
export const LOCK_PREFIX = 'ahp/acct/lock/';

/** The account lock's fallback key (`lock.ts`), where the browser has no Web Locks. */
export function lockFallbackKey(uid: string): string {
  return `${LOCK_PREFIX}${uid}`;
}

/** Keys v0.22.0 and earlier wrote, identified and retired by the boot phase. */
export const LEGACY_MODE_KEY = 'ahp/storageMode';
export const LEGACY_HAS_UPLOADED_KEY = 'ahp/hasUploadedToCloud';
export const LEGACY_UPLOAD_OFFER_KEPT_PREFIX = 'ahp/uploadOfferKept/';
/** v0.22.0's stored Terms acceptance; the same key and meaning today (consent.ts). */
const ACCEPTANCE_KEY = 'ahp/tos-accepted-version';
/** v0.22.0 wrote 'true' here before every popup; v0.23.0 writes the uid whose acceptance write is pending. */
const PENDING_ACCEPTANCE_KEY = 'ahp/tos-write-pending';

export type OldMode = 'local-signed-in' | 'local' | 'cloud';

export function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function lsSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage full or unavailable: the caller's state still holds for this page.
  }
}

export function lsRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // nothing to remove
  }
}

/** Every localStorage key starting with `prefix`, from a snapshot (safe to remove while walking). */
export function lsKeys(prefix: string): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== null && k.startsWith(prefix)) out.push(k);
    }
  } catch {
    // unavailable
  }
  return out;
}

export function lsJSON<T>(key: string): T | null {
  const raw = lsGet(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// ── The hint (§9.1) ─────────────────────────────────────────────────────────────────────────────────────────────

export function hasHint(): boolean {
  return lsGet(HINT_KEY) === '1';
}
export function writeHint(): void {
  lsSet(HINT_KEY, '1');
}
export function removeHint(): void {
  lsRemove(HINT_KEY);
}

export function readOldMode(): OldMode | null {
  const v = lsGet(OLD_MODE_KEY);
  return v === 'local-signed-in' || v === 'local' || v === 'cloud' ? v : null;
}

// ── The boot phase (§3.4) ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Runs once per browser, before the first render, with no account. It identifies only what is certain without one:
 *
 * - v0.22.0's mode key. A stored Terms acceptance means a session was live on the last page (v0.22.0 recorded it at every
 *   sign-in and when the Terms box was accepted before the popup, and cleared it at every sign-out and every signed-out
 *   startup). So: mode 'cloud' → 'cloud'; otherwise an acceptance → 'local-signed-in'; otherwise 'local'. A false
 *   positive (a sign-in started, then the page closed) costs one bounded Restoring wait (contract §3.4, C4).
 * - The hint is written when an acceptance is present.
 *
 * P8 (v0.23.2, Story Map's `account/boot.ts`): it never throws; the MARKER is written FIRST, then each record only where
 * it is absent, so a second tab booting at the same moment, or a retried run, never changes what an earlier run
 * recorded; if the marker cannot be written the run stops and the next load tries again. Nothing is deleted in the run
 * that recorded: a LATER load (the marker present) deletes the four retired keys below, which are identified by then.
 * Nothing unidentified is touched (I1).
 */
export function runBootPhase(): void {
  try {
    if (localStorage.getItem(BOOT_KEY) !== null) {
      removeRetiredKeys();
      return;
    }
    const mode = localStorage.getItem(LEGACY_MODE_KEY);
    const accepted = localStorage.getItem(ACCEPTANCE_KEY) !== null;
    localStorage.setItem(BOOT_KEY, '1');
    const old: OldMode = mode === 'cloud' ? 'cloud' : accepted ? 'local-signed-in' : 'local';
    setIfAbsent(OLD_MODE_KEY, old);
    if (accepted) setIfAbsent(HINT_KEY, '1');
  } catch (e) {
    console.error('[spert-account] boot phase failed; it runs again on the next load', e);
  }
}

/** Writes `value` at `key` only when the key is absent (P8). */
function setIfAbsent(key: string, value: string): void {
  if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
}

/** A load after the recording one: the retired keys v0.22.0 wrote, identified by then, go (P8). */
function removeRetiredKeys(): void {
  lsRemove(LEGACY_MODE_KEY);
  lsRemove(LEGACY_HAS_UPLOADED_KEY);
  // v0.22.0's pre-popup flag: no popup is open at boot, so a leftover 'true' is a sign-in that never finished.
  if (lsGet(PENDING_ACCEPTANCE_KEY) === 'true') lsRemove(PENDING_ACCEPTANCE_KEY);
  try {
    const stale: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k !== null && k.startsWith(LEGACY_UPLOAD_OFFER_KEPT_PREFIX)) stale.push(k);
    }
    stale.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // sessionStorage unavailable: other tabs' copies die with their tabs anyway.
  }
}
