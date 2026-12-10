// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { AHPExportBundle } from '../types/ahp';
import {
  D10_PREFIX,
  DISMISSED_PREFIX,
  HELD_PREFIX,
  MOVED_LINE_KEY,
  UPLOAD_PREFIX,
  lsGet,
  lsJSON,
  lsKeys,
  lsRemove,
  lsSet,
} from './keys';

/** The browser store's per-item key prefix. The trailing slash keeps `model-1` from matching `model-10`. */
export function itemPrefix(browserId: string): string {
  return `ahp/models/${browserId}/`;
}

// ── Ids (D9) ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** 16 random hex characters from the platform's CSPRNG (never Math.random: an account id must not be guessable). */
function randomHex(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** A new account id for an upload (D9), in AHP's `model-<time>-<random>` shape. */
export function mintAccountId(): string {
  return `model-${Date.now()}-${randomHex()}`;
}

/** An id for a held change. */
export function mintHeldId(): string {
  return `h-${Date.now()}-${randomHex()}`;
}

// ── Content fingerprint (§7.1) ──────────────────────────────────────────────────────────────────────────────────

/** cyrb53: a fast 53-bit string hash. Content equality, not security: it decides only whether a copy was edited. */
function cyrb53(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The fingerprint of a browser item: every stored value under its prefix, sorted by key. '' when it has none. */
export function fingerprint(browserId: string): string {
  const prefix = itemPrefix(browserId);
  const keys = lsKeys(prefix).sort();
  if (keys.length === 0) return '';
  return cyrb53(JSON.stringify(keys.map((k) => [k, lsGet(k)])));
}

// ── Items touched in this page while signed out (§7.2: "probably the person's") ────────────────────────────────
//
// Page memory. The page forgets it at every sign-out of every kind (the shared steps) and at every signed-in settle once
// the offer has read it (v0.23.2; contract §7.2, Story Map's blind PR review -01): otherwise, on a shared computer, the
// next person to sign in in this tab would get the offer opened by itself for the previous person's decisions.

const touched = new Set<string>();

export function markTouched(browserId: string): void {
  touched.add(browserId);
}
export function touchedThisPage(): ReadonlySet<string> {
  return touched;
}
/** The page forgets what it saw touched (§7.2, -01). Called by the shared steps and after a settle reads it. */
export function forgetTouched(): void {
  touched.clear();
}

// ── Upload records (§7.1) ───────────────────────────────────────────────────────────────────────────────────────

export type UploadState = 'pending' | 'moved' | 'kept';

/**
 * One browser item's upload to one account. Since v0.23.2 it holds no content (P1: AHP's decision is one document): a
 * retry creates from the browser item only while it still matches `fp`. A v0.23.0/1 record may still carry a `bundle`
 * field; nothing reads it.
 */
export interface UploadRecord {
  /** The account id this account minted for the item (D9), or, for a recognised earlier upload, the shared id. */
  accountId: string;
  at: number;
  /** The browser item's fingerprint when the record was written. */
  fp: string;
  state: UploadState;
}

/** Browser ids are decision ids; held items use `held:<heldId>`. */
export function recordKey(uid: string, browserId: string): string {
  return `${UPLOAD_PREFIX}${uid}/${browserId}`;
}

export function getRecord(uid: string, browserId: string): UploadRecord | null {
  return lsJSON<UploadRecord>(recordKey(uid, browserId));
}

export function putRecord(uid: string, browserId: string, rec: UploadRecord): void {
  lsSet(recordKey(uid, browserId), JSON.stringify(rec));
}

export function removeRecord(uid: string, browserId: string): void {
  lsRemove(recordKey(uid, browserId));
}

export function listRecords(uid: string): { browserId: string; rec: UploadRecord }[] {
  const prefix = `${UPLOAD_PREFIX}${uid}/`;
  return lsKeys(prefix)
    .map((k) => ({ browserId: k.slice(prefix.length), rec: lsJSON<UploadRecord>(k) }))
    .filter((r): r is { browserId: string; rec: UploadRecord } => r.rec !== null);
}

/** Every readable upload record of every account (§9.3 drops `kept` records whose item is gone, P5). */
export function listAllRecords(): { uid: string; browserId: string; rec: UploadRecord }[] {
  const out: { uid: string; browserId: string; rec: UploadRecord }[] = [];
  for (const k of lsKeys(UPLOAD_PREFIX)) {
    const rest = k.slice(UPLOAD_PREFIX.length);
    const slash = rest.indexOf('/');
    const rec = lsJSON<UploadRecord>(k);
    if (slash <= 0 || !rec) continue;
    out.push({ uid: rest.slice(0, slash), browserId: rest.slice(slash + 1), rec });
  }
  return out;
}

/**
 * True when ANY account has a `pending` record for this browser item (§7.1, K4, C4): its move may have landed in that
 * account, so no account is offered it until that one resolves.
 */
export function pendingForAnyUid(browserId: string): boolean {
  return listAllRecords().some((r) => r.browserId === browserId && r.rec.state === 'pending');
}

/** True when any account keeps this browser item as a copy (§7.4's marker, shown signed out). */
export function isKeptCopy(browserId: string): boolean {
  return lsKeys(UPLOAD_PREFIX).some(
    (k) => k.endsWith(`/${browserId}`) && lsJSON<UploadRecord>(k)?.state === 'kept',
  );
}

// ── Held unsent changes (§8.1, D12, I3) ─────────────────────────────────────────────────────────────────────────

export interface HeldItem {
  heldId: string;
  /** The id of the decision the changes were made to (an account id). */
  sourceId: string;
  title: string;
  /** The decision was shared with the person: they were not its owner. */
  shared: boolean;
  heldAt: number;
  bundle: AHPExportBundle;
}

export function putHeld(uid: string, item: HeldItem): void {
  lsSet(`${HELD_PREFIX}${uid}/${item.heldId}`, JSON.stringify(item));
}

export function listHeld(uid: string): HeldItem[] {
  return lsKeys(`${HELD_PREFIX}${uid}/`)
    .map((k) => lsJSON<HeldItem>(k))
    .filter((h): h is HeldItem => h !== null);
}

export function getHeld(uid: string, heldId: string): HeldItem | null {
  return lsJSON<HeldItem>(`${HELD_PREFIX}${uid}/${heldId}`);
}

export function removeHeld(uid: string, heldId: string): void {
  lsRemove(`${HELD_PREFIX}${uid}/${heldId}`);
}

// ── Dismissals, D10, the moved line ─────────────────────────────────────────────────────────────────────────────

export function getDismissed(uid: string): Set<string> {
  const v = lsJSON<unknown>(`${DISMISSED_PREFIX}${uid}`);
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
}

export function addDismissed(uid: string, ids: Iterable<string>): void {
  const next = getDismissed(uid);
  for (const id of ids) next.add(id);
  lsSet(`${DISMISSED_PREFIX}${uid}`, JSON.stringify([...next].sort()));
}

export function d10Shown(uid: string): boolean {
  return lsGet(`${D10_PREFIX}${uid}`) === '1';
}
export function markD10Shown(uid: string): void {
  lsSet(`${D10_PREFIX}${uid}`, '1');
}

export interface MovedLine {
  n: number;
  at: number;
}
export function readMovedLine(): MovedLine | null {
  return lsJSON<MovedLine>(MOVED_LINE_KEY);
}
/**
 * Records that `n` browser decisions left this browser by a move (§7.4, P3, C5): a line not yet dismissed is added to,
 * dated by the latest move. Names no item and no account.
 */
export function addMovedLine(n: number, now: number = Date.now()): void {
  if (!Number.isInteger(n) || n < 1) return;
  const prev = readMovedLine();
  const prevN = prev && Number.isInteger(prev.n) && prev.n > 0 ? prev.n : 0;
  lsSet(MOVED_LINE_KEY, JSON.stringify({ n: prevN + n, at: now }));
}
export function clearMovedLine(): void {
  lsRemove(MOVED_LINE_KEY);
}
