// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { LocalStorageAdapter } from '../storage/LocalStorageAdapter';
import type { FirestoreAdapter } from '../storage/FirestoreAdapter';
import { generateModelId } from '../storage/importModel';
import type { AHPExportBundle, CollaboratorDoc, ModelIndexEntry, ResponseDoc } from '../types/ahp';
import {
  fingerprint,
  getDismissed,
  getHeld,
  getRecord,
  listHeld,
  listRecords,
  putRecord,
  removeHeld,
  removeRecord,
  type HeldItem,
} from './records';

/**
 * The upload (ACCOUNT-CONTRACT §7, D6, D9, I5-I7), the recogniser (§3.4) and the candidates (§7.1).
 *
 * Moving one item:
 *  1. a `pending` record (uid, browser id) with a freshly minted account id and the exact bundle to create;
 *  2. `get` that id. This account minted it, so `permission-denied` means absent (the rules refuse a get of a missing
 *     project exactly as another account's, firestore.rules:1188-1189): create it. Success means it exists: nothing to
 *     do (AHP's item is ONE document, so it is complete). Any other error leaves `pending`;
 *  3. `moved` once the create resolves. The browser copy goes only at the result screen's Close (or at the next load),
 *     so it leaves only after its account copy is written (I6), and "Keep a copy" can keep it.
 * A second call for the same item while one runs returns the same promise (a double click, I7).
 */

export type MoveReason = 'unreachable' | 'unreadable' | 'failed';

export type MoveOutcome =
  | { status: 'moved'; key: string; accountId: string }
  | { status: 'failed'; key: string; title: string; reason: MoveReason };

export type Candidate =
  | { kind: 'browser'; key: string; id: string; title: string; createdAt: number; mayAlready: boolean; dismissed: boolean }
  | { kind: 'held'; key: string; heldId: string; title: string; shared: boolean; heldAt: number; dismissed: boolean };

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

/** A browser item as a bundle, or null when it cannot be read. */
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

/** Steps 2-3 for a record that is `pending`. Returns the outcome; the record is left `pending` on any doubt. */
async function complete(uid: string, key: string, cloud: FirestoreAdapter, title: string): Promise<MoveOutcome> {
  const rec = getRecord(uid, key);
  if (!rec) return { status: 'failed', key, title, reason: 'failed' };
  if (rec.state !== 'pending') return { status: 'moved', key, accountId: rec.accountId };
  let exists: boolean;
  try {
    exists = (await cloud.getModel(rec.accountId)) !== null;
  } catch (err) {
    if (code(err) !== 'permission-denied') return { status: 'failed', key, title, reason: reasonFor(err) };
    exists = false;
  }
  if (!exists) {
    if (!rec.bundle) return { status: 'failed', key, title, reason: 'failed' };
    try {
      await cloud.createModelFromBundle(rec.accountId, rec.bundle);
    } catch (err) {
      return { status: 'failed', key, title, reason: reasonFor(err) };
    }
  }
  putRecord(uid, key, { accountId: rec.accountId, at: rec.at, fp: rec.fp, state: 'moved' });
  return { status: 'moved', key, accountId: rec.accountId };
}

const running = new Map<string, Promise<MoveOutcome>>();

/** Move one candidate into the account (§7.4). `localUserId` is this browser's session id (the local author). */
export function moveOne(uid: string, cloud: FirestoreAdapter, c: Candidate, localUserId: string): Promise<MoveOutcome> {
  const runKey = `${uid}\u0000${c.key}`;
  const existing = running.get(runKey);
  if (existing) return existing;
  const p = (async (): Promise<MoveOutcome> => {
    const rec = getRecord(uid, c.key);
    if (!rec || rec.state === 'kept') {
      let source: AHPExportBundle | null;
      let selfIds: string[];
      let fp: string;
      if (c.kind === 'browser') {
        source = await readBrowserBundle(c.id);
        selfIds = [localUserId];
        fp = fingerprint(c.id);
      } else {
        source = getHeld(uid, c.heldId)?.bundle ?? null;
        selfIds = [uid];
        fp = '';
      }
      if (!source) return { status: 'failed', key: c.key, title: c.title, reason: 'unreadable' };
      putRecord(uid, c.key, {
        accountId: generateModelId(),
        at: Date.now(),
        fp,
        state: 'pending',
        bundle: bundleForUpload(source, selfIds, uid),
      });
    }
    return complete(uid, c.key, cloud, c.title);
  })();
  running.set(runKey, p);
  void p.finally(() => running.delete(runKey));
  return p;
}

/** The result screen's Close (§7.4): moved items leave the browser, or stay as kept copies. */
export async function finishMoves(uid: string, keys: readonly string[], keepCopies: boolean): Promise<number> {
  const local = new LocalStorageAdapter();
  let removed = 0;
  for (const key of keys) {
    const rec = getRecord(uid, key);
    if (!rec || rec.state !== 'moved') continue;
    if (key.startsWith('held:')) {
      removeHeld(uid, key.slice(5));
      removeRecord(uid, key);
    } else if (keepCopies) {
      putRecord(uid, key, { accountId: rec.accountId, at: rec.at, fp: fingerprint(key), state: 'kept' });
    } else {
      await local.deleteModel(key);
      removeRecord(uid, key);
      removed++;
    }
  }
  return removed;
}

/**
 * The per-account phase's record work (§7.1), at every settle signed in:
 *  - `moved` found at load: the removal is completed (I6 already holds), then the record goes;
 *  - `pending`: retried. If the browser item was edited meanwhile, the account item is completed as recorded and the
 *    browser item stays as a candidate. On any doubt (offline) it stays `pending`.
 */
export async function resolveRecords(uid: string, cloud: FirestoreAdapter): Promise<void> {
  const local = new LocalStorageAdapter();
  for (const { browserId: key, rec } of listRecords(uid)) {
    if (rec.state === 'kept') continue;
    if (rec.state === 'pending') {
      const out = await complete(uid, key, cloud, key);
      if (out.status !== 'moved') continue;
    }
    const isHeld = key.startsWith('held:');
    if (isHeld) {
      removeHeld(uid, key.slice(5));
    } else if (rec.state === 'pending' && fingerprint(key) !== rec.fp) {
      // edited after the attempt began: the browser item stays, a candidate again
    } else {
      await local.deleteModel(key);
    }
    removeRecord(uid, key);
  }
}

/**
 * The recogniser (§3.4, model (a)): a browser item whose id is an account item this person is a member of is an
 * earlier upload (v0.22.0 kept the id and the browser copy). It becomes a kept copy for this account, so it is not
 * offered, and shows the copy marker signed out. Only this uid's records are written.
 */
export async function recognise(uid: string, accountIds: ReadonlySet<string>): Promise<void> {
  const local = await new LocalStorageAdapter().listModels();
  for (const m of local) {
    if (!accountIds.has(m.modelId) || getRecord(uid, m.modelId)) continue;
    putRecord(uid, m.modelId, { accountId: m.modelId, at: Date.now(), fp: fingerprint(m.modelId), state: 'kept' });
  }
}

/** Every upload candidate for this account (§7.1), with `dismissed` and `mayAlready` marked. */
export async function computeCandidates(uid: string, account: readonly ModelIndexEntry[]): Promise<Candidate[]> {
  const local = new LocalStorageAdapter();
  const dismissed = getDismissed(uid);
  const origins = new Set(account.map((e) => `${e.originRef ?? ''}\u0000${e.createdAt}`));
  const out: Candidate[] = [];
  for (const m of await local.listModels()) {
    const rec = getRecord(uid, m.modelId);
    if (rec && (rec.state === 'pending' || rec.state === 'moved')) continue;
    if (rec && rec.state === 'kept' && rec.fp === fingerprint(m.modelId)) continue;
    let origin: string;
    try {
      origin = (await local.getModel(m.modelId))?.meta._originRef ?? '';
    } catch {
      origin = '';
    }
    out.push({
      kind: 'browser',
      key: m.modelId,
      id: m.modelId,
      title: m.title,
      createdAt: m.createdAt,
      mayAlready: origin !== '' && origins.has(`${origin}\u0000${m.createdAt}`),
      dismissed: dismissed.has(m.modelId),
    });
  }
  for (const h of listHeld(uid)) {
    const key = `held:${h.heldId}`;
    const rec = getRecord(uid, key);
    if (rec && (rec.state === 'pending' || rec.state === 'moved')) continue;
    out.push({ kind: 'held', key, heldId: h.heldId, title: h.title, shared: h.shared, heldAt: h.heldAt, dismissed: dismissed.has(key) });
  }
  return out;
}

/** Counted: what is certain (§7.1): not dismissed, and not "may already be in your account". */
export function countable(cs: readonly Candidate[]): Candidate[] {
  return cs.filter((c) => !c.dismissed && !(c.kind === 'browser' && c.mayAlready));
}

export type { HeldItem };
