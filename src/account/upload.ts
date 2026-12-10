// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { LocalStorageAdapter } from '../storage/LocalStorageAdapter';
import type { FirestoreAdapter } from '../storage/FirestoreAdapter';
import type { AHPExportBundle, CollaboratorDoc, ModelIndexEntry, ResponseDoc } from '../types/ahp';
import {
  addMovedLine,
  fingerprint,
  getDismissed,
  getHeld,
  getRecord,
  listAllRecords,
  listHeld,
  mintAccountId,
  listRecords,
  pendingForAnyUid,
  putRecord,
  removeHeld,
  removeRecord,
  type HeldItem,
  type UploadRecord,
} from './records';
import { withAccountLock } from './lock';
import { SESSION_ENDED, currentSessionEnd, sessionGeneration, untilSessionEnds } from './sessionEnd';

/**
 * The upload (ACCOUNT-CONTRACT §7, D6, D9, I5-I7), the recogniser (§3.4) and the candidates (§7.1). v0.23.2 brings it to
 * the corrected contract, porting Story Map v0.62.0's `account/upload.ts` and `perAccount.ts` where they apply.
 *
 * Moving one item, under the account's lock (K3), one at a time:
 *  1. Start nothing if the session that began the move has ended while it waited for the lock.
 *  2. Re-read the record (K3): `pending` resumes its account id; an unchanged `moved` is already moved; an unchanged
 *     `kept` is not moved again. Otherwise a `pending` record with a freshly minted id, and NO content (P1).
 *  3. `get` that id. This account minted it, so `permission-denied` means absent (the rules refuse a get of a missing
 *     project exactly as another account's, firestore.rules:1188-1189). Found: an earlier attempt's create landed; never
 *     a second create (I7). Absent: create it from the browser item, only if that still matches the record's
 *     fingerprint (P1); on a mismatch the record goes and the item is a candidate again.
 *  4. `moved`. Nothing leaves this browser here: the result screen's Close removes each moved item, only if it still
 *     matches (R1).
 * Every network wait races the session's end (design review -02 at Story Map): when the session ends first, the item
 * fails "couldn't reach your account", its record stays `pending` for the retry, and the lock is released.
 * The create goes through `createUploaded`: guarded, never registered with the pending writes, so a sign-out never
 * holds the move's own create as unsent changes (design review -03); the record is its retry.
 */

export type MoveReason = 'unreachable' | 'unreadable' | 'failed';

export type MoveOutcome =
  | { status: 'moved'; key: string; accountId: string }
  /** Not moved, and not a failure: an unchanged kept copy, or an item edited since its attempt (P1). */
  | { status: 'skipped'; key: string }
  | { status: 'failed'; key: string; title: string; reason: MoveReason };

export type Candidate =
  | { kind: 'browser'; key: string; id: string; title: string; createdAt: number; mayAlready: boolean; dismissed: boolean; counted: boolean }
  | { kind: 'held'; key: string; heldId: string; title: string; shared: boolean; heldAt: number; dismissed: boolean; counted: boolean };

function code(err: unknown): string | undefined {
  const c = (err as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c : undefined;
}

function reasonFor(err: unknown): MoveReason {
  const c = code(err);
  return c === 'unavailable' || c === 'deadline-exceeded' || c === 'spert/wrong-user' ? 'unreachable' : 'failed';
}

/**
 * The account bundle for one item, naming only the uploader (A-01 E rulings P1 / P1b, kept): the owner entry is
 * re-keyed to the uploader whatever its id, the owner's response with it, other responses keep their ids, `createdBy`
 * and the change log's actors that were the owner become the uploader, and 'uploaded' is appended. `_originRef` is the
 * workspace of origin, not a person, and is kept.
 */
export function bundleForUpload(source: AHPExportBundle, selfIds: readonly string[], uid: string): AHPExportBundle {
  const collabs = source.collaborators;
  // The person's own entry, whatever its role (held changes to a decision shared with them); else the owner entry, which
  // for a browser decision is its author under an older session id.
  const ownerEntry = collabs.find((c) => selfIds.includes(c.userId)) ?? collabs.find((c) => c.role === 'owner');
  const isSelf = (id: string): boolean => selfIds.includes(id) || (ownerEntry !== undefined && id === ownerEntry.userId);
  const toUploader = (id: string): string => (isSelf(id) ? uid : id);

  const collaborators: CollaboratorDoc[] = [{ userId: uid, role: 'owner', isVoting: ownerEntry ? ownerEntry.isVoting : true }];
  const ordered = ownerEntry ? [ownerEntry, ...collabs.filter((c) => c !== ownerEntry)] : collabs;
  const responses: Record<string, ResponseDoc> = {};
  for (const c of ordered) {
    const r = source.responses[c.userId];
    const k = toUploader(c.userId);
    if (!r || responses[k]) continue;
    responses[k] = { ...r, userId: k };
  }
  if (!responses[uid]) {
    const own = source.responses[uid];
    if (own) responses[uid] = own;
  }
  const changeLog = (source.meta._changeLog ?? []).map((e) => ({
    ...e,
    actor: e.actor !== undefined && isSelf(e.actor) ? uid : e.actor,
  }));
  changeLog.push({ action: 'uploaded', timestamp: Date.now(), actor: uid });
  return {
    meta: { ...source.meta, createdBy: toUploader(source.meta.createdBy), _changeLog: changeLog },
    structure: source.structure,
    collaborators,
    responses,
    synthesis: null,
  };
}

/**
 * A browser item as a bundle, or null when it cannot be read. This is the one readability test (P6; design review -15):
 * the candidates list and the move both use it, so an item is listed only if the move can read it.
 */
export async function readBrowserBundle(browserId: string): Promise<AHPExportBundle | null> {
  const local = new LocalStorageAdapter();
  try {
    const data = await local.getModel(browserId);
    if (!data || !data.structure) return null;
    const collaborators = await local.getCollaborators(browserId);
    const responses: Record<string, ResponseDoc> = {};
    for (const c of collaborators) {
      const r = await local.getResponse(browserId, c.userId);
      if (r) responses[c.userId] = r;
    }
    return { meta: data.meta, structure: data.structure, collaborators, responses, synthesis: null };
  } catch {
    return null;
  }
}

interface Ctx {
  uid: string;
  cloud: FirestoreAdapter;
  /** The local author's session id (`ahp/sessionUserId`, design review -16), for `bundleForUpload`'s `selfIds`. */
  localUserId: string;
  /** The session the move began in (design review -02). */
  gen: number;
  end: Promise<void>;
}

const failed = (key: string, title: string, reason: MoveReason): MoveOutcome => ({ status: 'failed', key, title, reason });

/** The content the create sends, from the browser item NOW (P1), and its fingerprint. Null when unreadable. */
async function sourceNow(ctx: Ctx, key: string): Promise<{ bundle: AHPExportBundle; fp: string } | null> {
  if (key.startsWith('held:')) {
    const held = getHeld(ctx.uid, key.slice(5));
    return held ? { bundle: bundleForUpload(held.bundle, [ctx.uid], ctx.uid), fp: '' } : null;
  }
  const source = await readBrowserBundle(key);
  return source ? { bundle: bundleForUpload(source, [ctx.localUserId], ctx.uid), fp: fingerprint(key) } : null;
}

/** Step 3. 'ready' when the account copy exists (created now or earlier); otherwise the outcome. */
async function ensureCreated(ctx: Ctx, key: string, title: string, accountId: string, fp: string): Promise<'ready' | MoveOutcome> {
  try {
    const found = await untilSessionEnds(ctx.cloud.getModel(accountId), ctx.end);
    if (found === SESSION_ENDED) return failed(key, title, 'unreachable');
    if (found !== null) return 'ready'; // an earlier attempt's create landed: never a second (I7)
  } catch (err) {
    if (code(err) !== 'permission-denied') return failed(key, title, reasonFor(err));
  }
  const now = await sourceNow(ctx, key);
  if (!now) return failed(key, title, 'unreadable');
  if (now.fp !== fp) {
    removeRecord(ctx.uid, key); // P1: no account copy, and the item changed since: a candidate again
    return { status: 'skipped', key };
  }
  try {
    const wrote = await untilSessionEnds(ctx.cloud.createUploaded(accountId, now.bundle), ctx.end);
    // The session ended first: the create may still land, so the record stays `pending` and the retry's get decides.
    return wrote === SESSION_ENDED ? failed(key, title, 'unreachable') : 'ready';
  } catch (err) {
    // Refused by the rules: nothing landed, so the record goes (the item is offered again).
    if (code(err) === 'permission-denied') removeRecord(ctx.uid, key);
    return failed(key, title, reasonFor(err));
  }
}

/** Steps 1-4 for one candidate, inside the lock. */
async function moveLocked(ctx: Ctx, c: Candidate): Promise<MoveOutcome> {
  if (sessionGeneration() !== ctx.gen) return failed(c.key, c.title, 'unreachable');
  const rec = getRecord(ctx.uid, c.key);
  const fpNow = c.kind === 'browser' ? fingerprint(c.id) : '';
  if (rec?.state === 'moved' && rec.fp === fpNow) return { status: 'moved', key: c.key, accountId: rec.accountId };
  if (rec?.state === 'kept' && rec.fp === fpNow) return { status: 'skipped', key: c.key };
  let accountId: string;
  let fp: string;
  if (rec?.state === 'pending') {
    accountId = rec.accountId;
    fp = rec.fp;
  } else {
    if (!(await sourceNow(ctx, c.key))) return failed(c.key, c.title, 'unreadable');
    accountId = mintAccountId();
    fp = fpNow;
    putRecord(ctx.uid, c.key, { accountId, at: Date.now(), fp, state: 'pending' });
  }
  const created = await ensureCreated(ctx, c.key, c.title, accountId, fp);
  if (created !== 'ready') return created;
  putRecord(ctx.uid, c.key, { accountId, at: getRecord(ctx.uid, c.key)?.at ?? Date.now(), fp, state: 'moved' });
  return { status: 'moved', key: c.key, accountId };
}

function context(uid: string, cloud: FirestoreAdapter, localUserId: string): Ctx {
  return { uid, cloud, localUserId, gen: sessionGeneration(), end: currentSessionEnd() };
}

/**
 * Move one candidate into the account (§7.4), under the account's lock. `localUserId` is this browser's session id
 * (the local author). A second call for the same item, from a double click or another tab, waits for the lock and then
 * finds the first call's record, so it never mints a second account item (I7, K3).
 */
export function moveOne(uid: string, cloud: FirestoreAdapter, c: Candidate, localUserId: string): Promise<MoveOutcome> {
  const ctx = context(uid, cloud, localUserId);
  return withAccountLock(uid, () => moveLocked(ctx, c));
}

/**
 * The result screen's Close (§7.4), under the lock. A `moved` browser item leaves this browser ONLY if it still matches
 * its record's fingerprint (R1); one edited since (in another tab during the move) stays, a candidate again. "Keep a
 * copy" keeps it as a `kept` copy with the fingerprint of what the move SENT (§7.4; v0.23.2, blind PR review -07), so
 * a copy edited during the move differs from it and is a candidate again; nothing is written back. Held changes always go (they are
 * never edited). Adds the browser removals to the moved line (P3). Returns how many browser items left.
 */
export function finishMoves(uid: string, keys: readonly string[], keepCopies: boolean): Promise<number> {
  return withAccountLock(uid, async () => {
    const local = new LocalStorageAdapter();
    let removed = 0;
    for (const key of keys) {
      const rec = getRecord(uid, key);
      if (!rec || rec.state !== 'moved') continue;
      if (key.startsWith('held:')) {
        removeHeld(uid, key.slice(5));
        removeRecord(uid, key);
        continue;
      }
      const fp = fingerprint(key);
      if (keepCopies && fp !== '') {
        putRecord(uid, key, { accountId: rec.accountId, at: rec.at, fp: rec.fp, state: 'kept' });
        continue;
      }
      removeRecord(uid, key);
      if (fp === '' || fp !== rec.fp) continue; // gone, or edited since its move (R1): it stays
      await local.deleteModel(key);
      removed++;
    }
    addMovedLine(removed);
    return removed;
  });
}

/**
 * The per-account phase's record work, under the lock, with NO network wait (§7.1; Story Map `perAccount.ts`):
 *  - a `moved` record found at load (a page closed before Close) removes its browser item only on a fingerprint match
 *    (K1, R1), else it goes and the item is a candidate again;
 *  - a `moved` or `kept` record whose browser item is gone goes (P5);
 *  - `pending` records are returned, for `retryPendingMoves`, which takes the lock per item.
 * Returns the browser removals (already added to the moved line) and the pending keys.
 */
async function resolveLocked(uid: string): Promise<string[]> {
  const pending: string[] = [];
  let removed = 0;
  for (const { browserId: key, rec } of listRecords(uid)) {
    if (rec.state === 'pending') pending.push(key);
    else if (key.startsWith('held:')) resolveHeldRecord(uid, key, rec);
    else if (await resolveBrowserRecord(uid, key, rec)) removed++;
  }
  addMovedLine(removed);
  return pending;
}

/** A held change's `moved` or `kept` record at load: a moved one's hold goes; a record whose hold is gone goes. */
function resolveHeldRecord(uid: string, key: string, rec: UploadRecord): void {
  if (rec.state === 'moved') removeHeld(uid, key.slice(5));
  if (rec.state === 'moved' || !getHeld(uid, key.slice(5))) removeRecord(uid, key);
}

/** A browser item's `moved` or `kept` record at load (K1, R1, P5). True when the item left this browser. */
async function resolveBrowserRecord(uid: string, key: string, rec: UploadRecord): Promise<boolean> {
  const fp = fingerprint(key);
  const leaves = rec.state === 'moved' && fp !== '' && fp === rec.fp;
  if (leaves) await new LocalStorageAdapter().deleteModel(key);
  if (rec.state === 'moved' || fp === '') removeRecord(uid, key);
  return leaves;
}

/**
 * A move resumed at sign-in (§7.1 Interruptions, D21), each item under the lock, outside the phase's own: the retry
 * completes the move as `moveOne` would, then its browser item leaves only on a fingerprint match (no result screen,
 * no copy kept). A record whose item is gone goes: nothing here is left to protect. Returns how many moved.
 */
async function retryPendingMoves(uid: string, cloud: FirestoreAdapter, localUserId: string, keys: readonly string[]): Promise<number> {
  const ctx = context(uid, cloud, localUserId);
  const local = new LocalStorageAdapter();
  let moved = 0;
  for (const key of keys) {
    const done = await withAccountLock(uid, async (): Promise<boolean> => {
      const rec = getRecord(uid, key);
      if (rec?.state !== 'pending') return false;
      const isHeld = key.startsWith('held:');
      if (isHeld ? !getHeld(uid, key.slice(5)) : fingerprint(key) === '') {
        removeRecord(uid, key);
        return false;
      }
      if (sessionGeneration() !== ctx.gen) return false;
      const out = await ensureCreated(ctx, key, key, rec.accountId, rec.fp);
      if (out !== 'ready') return false;
      removeRecord(uid, key);
      if (isHeld) removeHeld(uid, key.slice(5));
      else if (fingerprint(key) === rec.fp) {
        await local.deleteModel(key);
        addMovedLine(1);
      }
      return true;
    });
    if (done) moved++;
  }
  return moved;
}

/**
 * The per-account phase's record work at a settle signed in: the locked part, then the resumed moves. Returns how many
 * resumed moves created or completed an account item (the caller re-reads the list then: design review -05).
 */
export async function resolveRecords(uid: string, cloud: FirestoreAdapter, localUserId = ''): Promise<{ resumed: number }> {
  const pending = await withAccountLock(uid, () => resolveLocked(uid));
  return { resumed: await retryPendingMoves(uid, cloud, localUserId, pending) };
}

/**
 * §9.3, a load that settles signed out: `kept` records whose browser copy is gone are dropped, for every account (P5;
 * Story Map `session.ts` `dropOrphanKeptRecords`).
 */
export function dropOrphanKeptRecords(): void {
  for (const r of listAllRecords()) {
    if (r.rec.state !== 'kept') continue;
    const gone = r.browserId.startsWith('held:') ? !getHeld(r.uid, r.browserId.slice(5)) : fingerprint(r.browserId) === '';
    if (gone) removeRecord(r.uid, r.browserId);
  }
}

/**
 * The recogniser (§3.4, model (a)): a browser item whose id is an account item this person is a member of is an
 * earlier upload (v0.22.0 kept the id and the browser copy). It becomes a kept copy for this account, so it is not
 * offered, and shows the copy marker signed out. Only this uid's records are written. Runs under the lock.
 */
export function recognise(uid: string, accountIds: ReadonlySet<string>): Promise<void> {
  return withAccountLock(uid, async () => {
    const local = await new LocalStorageAdapter().listModels();
    for (const m of local) {
      if (!accountIds.has(m.modelId) || getRecord(uid, m.modelId)) continue;
      putRecord(uid, m.modelId, { accountId: m.modelId, at: Date.now(), fp: fingerprint(m.modelId), state: 'kept' });
    }
  });
}

/**
 * Every upload candidate for this account (§7.1), from both sources alike (K4): no `pending` record of ANY account, no
 * `moved` record of this one, no unchanged `kept` record of this one. A browser item that cannot be read whole is never
 * listed (P6). `counted` is what is certain: not dismissed, and not "may already be in your account".
 */
export async function computeCandidates(uid: string, account: readonly ModelIndexEntry[]): Promise<Candidate[]> {
  const dismissed = getDismissed(uid);
  const origins = new Set(account.map((e) => `${e.originRef ?? ''}\u0000${e.createdAt}`));
  const out: Candidate[] = [];
  for (const m of await new LocalStorageAdapter().listModels()) {
    const c = await browserCandidate(uid, m, dismissed, origins);
    if (c) out.push(c);
  }
  for (const h of listHeld(uid)) {
    const key = `held:${h.heldId}`;
    if (excluded(uid, key, '')) continue;
    const isDismissed = dismissed.has(key);
    out.push({ kind: 'held', key, heldId: h.heldId, title: h.title, shared: h.shared, heldAt: h.heldAt, dismissed: isDismissed, counted: !isDismissed });
  }
  return out;
}

/** K4: the same exclusions for every source: a `pending` record of any account; this account's `moved`; an unchanged `kept`. */
function excluded(uid: string, key: string, fpNow: string): boolean {
  if (pendingForAnyUid(key)) return true;
  const rec = getRecord(uid, key);
  return rec !== null && (rec.state === 'moved' || (rec.state === 'kept' && rec.fp === fpNow));
}

/** One browser decision as a candidate, or null: excluded, or unreadable (P6: never listed, counted or offered). */
async function browserCandidate(
  uid: string,
  m: ModelIndexEntry,
  dismissed: ReadonlySet<string>,
  origins: ReadonlySet<string>,
): Promise<Candidate | null> {
  if (excluded(uid, m.modelId, fingerprint(m.modelId))) return null;
  const bundle = await readBrowserBundle(m.modelId);
  if (!bundle) return null;
  const origin = bundle.meta._originRef ?? '';
  const mayAlready = origin !== '' && origins.has(`${origin}\u0000${m.createdAt}`);
  const isDismissed = dismissed.has(m.modelId);
  return {
    kind: 'browser',
    key: m.modelId,
    id: m.modelId,
    title: m.title,
    createdAt: m.createdAt,
    mayAlready,
    dismissed: isDismissed,
    counted: !mayAlready && !isDismissed,
  };
}

/** Counted: what is certain (§7.1): not dismissed, and not "may already be in your account". */
export function countable(cs: readonly Candidate[]): Candidate[] {
  return cs.filter((c) => c.counted);
}

export type { HeldItem };
