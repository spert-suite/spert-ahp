// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { getDb } from '../lib/firebase';
import { registerFlushParticipant, trackWrite } from './pendingWrites';
import { lsGet, lsSet } from './keys';
import { guardWrite } from './session';

/**
 * Export Attribution (D15a, ACCOUNT-CONTRACT §3.1): the account's while signed in, the browser's own while signed out.
 *
 * - Signed in: read from and written to `spertahp_settings/{uid}` (field `exportAttribution`, merge writes; the rule
 *   allows the person's own document, so no rules change). Held in memory only, never in localStorage (I8).
 * - Signed out: the browser's `ahp/exportAttribution`, as before v0.23.0.
 * - Nothing is copied between the two: signing in never sends the browser's value (I12), signing out never wipes it
 *   (I4; v0.12.2's F5 wipe is retired), and an account starts with none.
 */

export interface ExportAttribution {
  name: string;
  identifier: string;
}

export const BROWSER_ATTRIBUTION_KEY = 'ahp/exportAttribution';
export const ATTRIBUTION_FIELD = 'exportAttribution';
const EMPTY: ExportAttribution = { name: '', identifier: '' };

let accountUid: string | null = null;
let accountValue: ExportAttribution = EMPTY;
/** The account whose value has been read successfully (v0.23.2, design review -06): until then nothing is written. */
let loadedFor: string | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((l) => l());
}

function parse(v: unknown): ExportAttribution {
  if (!v || typeof v !== 'object') return EMPTY;
  const o = v as Record<string, unknown>;
  return {
    name: typeof o['name'] === 'string' ? o['name'] : '',
    identifier: typeof o['identifier'] === 'string' ? o['identifier'] : '',
  };
}

function browserValue(): ExportAttribution {
  const raw = lsGet(BROWSER_ATTRIBUTION_KEY);
  if (!raw) return EMPTY;
  try {
    return parse(JSON.parse(raw));
  } catch {
    return EMPTY;
  }
}

let snapshot: ExportAttribution = EMPTY;
function refresh(): void {
  const next = accountUid ? accountValue : browserValue();
  if (next.name !== snapshot.name || next.identifier !== snapshot.identifier) snapshot = next;
}

export function subscribeAttribution(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** The attribution exports carry now: the account's while signed in, else this browser's. */
export function getExportAttribution(): ExportAttribution {
  refresh();
  return snapshot;
}

/**
 * The session settles signed in (v0.23.2, blind PR review -02): from this moment the attribution is the account's,
 * empty and read-only until its read succeeds. The browser's own value is never shown or written while signed in, even
 * while the account is loading or unreachable (§3.1, I4). The same account again changes nothing.
 */
export function beginAccountAttribution(uid: string): void {
  if (accountUid === uid) return;
  accountUid = uid;
  accountValue = EMPTY;
  loadedFor = null;
  emit();
}

/**
 * Read the account's value into memory, once per account (v0.23.2, design review -06), once the account can be reached.
 * A load for the same account never resets what was read; a failed read leaves the value empty and NOT loaded, so the
 * field stays read-only and nothing is written until a later load succeeds (exports carry none meanwhile).
 */
export async function loadAccountAttribution(uid: string): Promise<void> {
  beginAccountAttribution(uid);
  const db = getDb();
  if (!db || loadedFor === uid) return;
  try {
    const snap = await getDoc(doc(db, 'spertahp_settings', uid));
    if (accountUid !== uid) return;
    accountValue = snap.exists() ? parse(snap.data()?.[ATTRIBUTION_FIELD]) : EMPTY;
    loadedFor = uid;
  } catch (err) {
    console.error('[spert-account] attribution read failed:', (err as { code?: string }).code ?? 'unknown');
  }
  emit();
}

/** True once this account's value has been read (or signed out): the Settings field may be edited. */
export function isAttributionEditable(): boolean {
  return accountUid === null || loadedFor === accountUid;
}

/** The account whose value has been read, or null: StorageContext loads it once per account. */
export function attributionLoadedFor(): string | null {
  return loadedFor;
}

/**
 * Signing out (§8 step 3): the account's value leaves memory. The browser's own is untouched (I4). A write still waiting
 * out its pause is dropped, not sent: a sign-out by choice has already flushed it (it is a flush participant, K8), and
 * any other sign-out names it with the lost-changes line (v0.23.2; the instance it would use has ended).
 */
export function forgetAccountAttribution(): void {
  if (writeTimer !== null) clearTimeout(writeTimer);
  writeTimer = null;
  accountUid = null;
  loadedFor = null;
  accountValue = EMPTY;
  emit();
}

let writeTimer: ReturnType<typeof setTimeout> | null = null;
const WRITE_DELAY_MS = 600;

/** Signed in, the account write follows typing after a short pause; `flushAttributionWrite` sends it at once. */
export function flushAttributionWrite(): void {
  if (writeTimer === null) return;
  clearTimeout(writeTimer);
  writeTimer = null;
  const uid = accountUid;
  const db = getDb();
  if (!uid || !db) return;
  const value = accountValue;
  // Registered (K8): a sign-out waits for it, and names it lost if it never lands. Whole-value, so a later one supersedes.
  // Guarded (-04): under any other session it is refused and never sent.
  void trackWrite({ kind: 'attribution' }, () =>
    guardWrite(uid, () => setDoc(doc(db, 'spertahp_settings', uid), { [ATTRIBUTION_FIELD]: value }, { merge: true })),
  ).catch((err: unknown) =>
    console.error('[spert-account] attribution write failed:', (err as { code?: string }).code ?? 'unknown'),
  );
}

// A sign-out by choice flushes the pause first, so the write is in the registry before it waits (K8).
registerFlushParticipant({ hasPending: () => writeTimer !== null, save: flushAttributionWrite });

export function setExportAttribution(value: ExportAttribution): void {
  if (accountUid && getDb()) {
    if (loadedFor !== accountUid) return; // -06: never write over the account's value before it has been read
    accountValue = value;
    emit();
    if (writeTimer !== null) clearTimeout(writeTimer);
    writeTimer = setTimeout(flushAttributionWrite, WRITE_DELAY_MS);
    return;
  }
  lsSet(BROWSER_ATTRIBUTION_KEY, JSON.stringify(value));
  emit();
}
